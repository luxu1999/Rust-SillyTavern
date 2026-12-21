use futures_util::StreamExt as _;
use serde_json::{Value, json};
use tokio::sync::mpsc;

use rst_prompt::{PromptMessage, PromptRole};

use crate::error::{LlmError, LlmResult};
use crate::providers::sse::SseDecoder;
use crate::types::{LlmChunk, LlmRequestConfig, ModelInfo, TokenUsage};

fn normalize_anthropic_base(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        "https://api.anthropic.com".to_string()
    } else {
        trimmed.trim_end_matches("/v1/messages").to_string()
    }
}

pub async fn stream_anthropic(
    client: &reqwest::Client,
    config: &LlmRequestConfig,
    messages: &[PromptMessage],
    tx: &mpsc::Sender<LlmResult<LlmChunk>>,
) -> LlmResult<()> {
    if config.model.trim().is_empty() {
        return Err(LlmError::InvalidConfig("model must not be empty".into()));
    }
    let base = normalize_anthropic_base(&config.base_url);
    let url = if base.ends_with("/v1") {
        format!("{base}/messages")
    } else {
        format!("{base}/v1/messages")
    };

    let mut system_parts = Vec::new();
    let mut wire_msgs: Vec<Value> = Vec::new();

    for m in messages {
        match m.role {
            PromptRole::System => system_parts.push(m.content.as_str()),
            PromptRole::User => {
                if m.images.is_empty() {
                    wire_msgs.push(json!({ "role": "user", "content": m.content }));
                } else {
                    let mut blocks: Vec<Value> = m
                        .images
                        .iter()
                        .map(|img| {
                            json!({
                                "type": "image",
                                "source": {
                                    "type": "base64",
                                    "media_type": img.mime_type,
                                    "data": img.base64_data
                                }
                            })
                        })
                        .collect();
                    blocks.push(json!({ "type": "text", "text": m.content }));
                    wire_msgs.push(json!({ "role": "user", "content": blocks }));
                }
            }
            PromptRole::Assistant => {
                wire_msgs.push(json!({ "role": "assistant", "content": m.content }))
            }
        }
    }
    if wire_msgs.is_empty() {
        wire_msgs.push(json!({ "role": "user", "content": "Continue." }));
    }

    let mut body = json!({
        "model": config.model,
        "max_tokens": config.max_tokens.unwrap_or(1024),
        "messages": wire_msgs,
        "stream": config.stream,
    });
    if let Some(obj) = body.as_object_mut() {
        if !system_parts.is_empty() {
            let joined = system_parts.join("\n\n");
            if config.prompt_caching {
                obj.insert(
                    "system".into(),
                    json!([{
                        "type": "text",
                        "text": joined,
                        "cache_control": { "type": "ephemeral" }
                    }]),
                );
            } else {
                obj.insert("system".into(), json!(joined));
            }
        }
        if let Some(t) = config.temperature {
            obj.insert("temperature".into(), json!(t));
        }
        if let Some(tp) = config.top_p {
            obj.insert("top_p".into(), json!(tp));
        }
        if let Some(tk) = config.top_k
            && tk > 0
        {
            obj.insert("top_k".into(), json!(tk));
        }
        if !config.stop_sequences.is_empty() {
            obj.insert("stop_sequences".into(), json!(config.stop_sequences));
        }
    }

    let mut req = client
        .post(&url)
        .header("x-api-key", config.api_key.trim())
        .header("anthropic-version", "2023-06-01");
    if config.prompt_caching {
        req = req.header("anthropic-beta", "prompt-caching-2024-07-31");
    }
    for (k, v) in &config.custom_headers {
        if !k.trim().is_empty() {
            req = req.header(k.trim(), v.trim());
        }
    }
    let resp = req.json(&body).send().await?;

    let status = resp.status();
    if !status.is_success() {
        let err_body = resp.text().await.unwrap_or_default();
        return Err(LlmError::ApiStatus {
            status: status.as_u16(),
            body: err_body,
        });
    }

    if !config.stream {
        let val: Value = resp.json().await?;
        if let Some(blocks) = val["content"].as_array() {
            for b in blocks {
                match b["type"].as_str() {
                    Some("thinking") => {
                        if config.show_thoughts
                            && let Some(th) = b["thinking"].as_str()
                            && !th.is_empty()
                        {
                            let _ = tx.send(Ok(LlmChunk::ReasoningDelta(th.to_string()))).await;
                        }
                    }
                    Some("text") => {
                        if let Some(t) = b["text"].as_str()
                            && !t.is_empty()
                        {
                            let _ = tx.send(Ok(LlmChunk::TextDelta(t.to_string()))).await;
                        }
                    }
                    _ => {}
                }
            }
        }
        let usage = TokenUsage {
            prompt_tokens: val["usage"]["input_tokens"].as_u64().map(|v| v as u32),
            completion_tokens: val["usage"]["output_tokens"].as_u64().map(|v| v as u32),
            total_tokens: None,
        };
        let _ = tx
            .send(Ok(LlmChunk::Done {
                finish_reason: val["stop_reason"].as_str().map(ToString::to_string),
                usage: Some(usage),
            }))
            .await;
        return Ok(());
    }

    let mut decoder = SseDecoder::default();
    let mut finish_reason: Option<String> = None;
    let mut usage = TokenUsage::default();
    let mut byte_stream = resp.bytes_stream();

    while let Some(chunk_res) = byte_stream.next().await {
        let bytes = chunk_res?;
        for ev in decoder.push_bytes(&bytes) {
            if let Ok(val) = serde_json::from_str::<Value>(&ev.data) {
                match val["type"].as_str() {
                    Some("content_block_delta") => {
                        let delta = &val["delta"];
                        if let Some(t) = delta["text"].as_str()
                            && tx
                                .send(Ok(LlmChunk::TextDelta(t.to_string())))
                                .await
                                .is_err()
                        {
                            return Ok(());
                        }
                        if config.show_thoughts
                            && let Some(th) = delta["thinking"].as_str()
                            && tx
                                .send(Ok(LlmChunk::ReasoningDelta(th.to_string())))
                                .await
                                .is_err()
                        {
                            return Ok(());
                        }
                    }
                    Some("message_start") => {
                        usage.prompt_tokens = val["message"]["usage"]["input_tokens"]
                            .as_u64()
                            .map(|v| v as u32);
                    }
                    Some("message_delta") => {
                        if let Some(sr) = val["delta"]["stop_reason"].as_str() {
                            finish_reason = Some(sr.to_string());
                        }
                        if let Some(out) = val["usage"]["output_tokens"].as_u64() {
                            usage.completion_tokens = Some(out as u32);
                        }
                    }
                    _ => {}
                }
            }
        }
    }

    let _ = tx
        .send(Ok(LlmChunk::Done {
            finish_reason,
            usage: Some(usage),
        }))
        .await;
    Ok(())
}

pub async fn list_anthropic_models(
    client: &reqwest::Client,
    config: &LlmRequestConfig,
) -> LlmResult<Vec<ModelInfo>> {
    let base = normalize_anthropic_base(&config.base_url);
    let url = if base.ends_with("/v1") {
        format!("{base}/models")
    } else {
        format!("{base}/v1/models")
    };

    let resp = client
        .get(&url)
        .header("x-api-key", config.api_key.trim())
        .header("anthropic-version", "2023-06-01")
        .send()
        .await?;
    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        return Err(LlmError::ApiStatus { status, body });
    }
    let payload: Value = resp.json().await?;
    let models = payload["data"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|m| {
                    let id = m["id"].as_str()?;
                    let name = m["display_name"].as_str().unwrap_or(id);
                    Some(ModelInfo {
                        id: id.to_string(),
                        name: name.to_string(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(models)
}
