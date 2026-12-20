use futures_util::StreamExt as _;
use serde_json::{Value, json};
use tokio::sync::mpsc;

use rst_prompt::{PromptMessage, PromptRole};

use crate::error::{LlmError, LlmResult};
use crate::providers::sse::SseDecoder;
use crate::think_tag::{SplitEvent, ThinkTagSplitter};
use crate::types::{LlmChunk, LlmRequestConfig, ModelInfo, TokenUsage};

fn normalize_openai_base(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        "https://api.openai.com/v1".to_string()
    } else if trimmed.ends_with("/chat/completions") {
        trimmed.trim_end_matches("/chat/completions").to_string()
    } else {
        trimmed.to_string()
    }
}

pub async fn stream_openai(
    client: &reqwest::Client,
    config: &LlmRequestConfig,
    messages: &[PromptMessage],
    tx: &mpsc::Sender<LlmResult<LlmChunk>>,
) -> LlmResult<()> {
    if config.model.trim().is_empty() {
        return Err(LlmError::InvalidConfig("model must not be empty".into()));
    }

    let base = normalize_openai_base(&config.base_url);
    let url = format!("{base}/chat/completions");

    let wire_msgs: Vec<Value> = messages
        .iter()
        .map(|m| {
            let role = match m.role {
                PromptRole::System => "system",
                PromptRole::User => "user",
                PromptRole::Assistant => "assistant",
            };
            if m.images.is_empty() {
                json!({ "role": role, "content": m.content })
            } else {
                let mut parts = vec![json!({ "type": "text", "text": m.content })];
                for img in &m.images {
                    parts.push(json!({
                        "type": "image_url",
                        "image_url": {
                            "url": format!("data:{};base64,{}", img.mime_type, img.base64_data)
                        }
                    }));
                }
                json!({ "role": role, "content": parts })
            }
        })
        .collect();

    let mut body = json!({
        "model": config.model,
        "messages": wire_msgs,
        "stream": config.stream,
    });
    if let Some(obj) = body.as_object_mut() {
        if let Some(t) = config.temperature {
            obj.insert("temperature".into(), json!(t));
        }
        if let Some(tp) = config.top_p {
            obj.insert("top_p".into(), json!(tp));
        }
        if let Some(mt) = config.max_tokens {
            obj.insert("max_tokens".into(), json!(mt));
        }
        if let Some(pp) = config.presence_penalty {
            obj.insert("presence_penalty".into(), json!(pp));
        }
        if let Some(fp) = config.frequency_penalty {
            obj.insert("frequency_penalty".into(), json!(fp));
        }
        if !config.stop_sequences.is_empty() {
            obj.insert("stop".into(), json!(config.stop_sequences));
        }
    }

    let mut req = client.post(&url).json(&body);
    if !config.api_key.trim().is_empty() {
        req = req.bearer_auth(config.api_key.trim());
    }

    let resp = req.send().await?;
    let status = resp.status();
    if !status.is_success() {
        let err_body = resp.text().await.unwrap_or_default();
        return Err(LlmError::ApiStatus {
            status: status.as_u16(),
            body: err_body,
        });
    }

    if !config.stream {
        let payload: Value = resp.json().await?;
        let msg = &payload["choices"][0]["message"];
        if let Some(r) = msg
            .get("reasoning_content")
            .or_else(|| msg.get("reasoning"))
            .and_then(Value::as_str)
            && !r.is_empty()
        {
            let _ = tx.send(Ok(LlmChunk::ReasoningDelta(r.to_string()))).await;
        }
        if let Some(c) = msg.get("content").and_then(Value::as_str) {
            let mut splitter = ThinkTagSplitter::default();
            for ev in splitter.push(c).into_iter().chain(splitter.finish()) {
                let chunk = match ev {
                    SplitEvent::Text(s) => LlmChunk::TextDelta(s),
                    SplitEvent::Reasoning(r) => LlmChunk::ReasoningDelta(r),
                };
                if tx.send(Ok(chunk)).await.is_err() {
                    return Ok(());
                }
            }
        }
        let _ = tx
            .send(Ok(LlmChunk::Done {
                finish_reason: payload["choices"][0]["finish_reason"]
                    .as_str()
                    .map(ToString::to_string),
                usage: parse_usage(&payload["usage"]),
            }))
            .await;
        return Ok(());
    }

    let mut decoder = SseDecoder::default();
    let mut splitter = ThinkTagSplitter::default();
    let mut finish_reason: Option<String> = None;
    let mut usage: Option<TokenUsage> = None;

    let mut byte_stream = resp.bytes_stream();
    while let Some(chunk_res) = byte_stream.next().await {
        let bytes = chunk_res?;
        for ev in decoder.push_bytes(&bytes) {
            if ev.data.trim() == "[DONE]" {
                break;
            }
            if let Ok(json_val) = serde_json::from_str::<Value>(&ev.data) {
                if let Some(u) = parse_usage(&json_val["usage"]) {
                    usage = Some(u);
                }
                let choice = &json_val["choices"][0];
                if let Some(fr) = choice["finish_reason"].as_str() {
                    finish_reason = Some(fr.to_string());
                }
                let delta = &choice["delta"];
                if let Some(reasoning) = delta
                    .get("reasoning_content")
                    .or_else(|| delta.get("reasoning"))
                    .and_then(Value::as_str)
                    && !reasoning.is_empty()
                    && tx
                        .send(Ok(LlmChunk::ReasoningDelta(reasoning.to_string())))
                        .await
                        .is_err()
                {
                    return Ok(());
                }
                if let Some(content) = delta.get("content").and_then(Value::as_str)
                    && !content.is_empty()
                {
                    for split_ev in splitter.push(content) {
                        let out = match split_ev {
                            SplitEvent::Text(s) => LlmChunk::TextDelta(s),
                            SplitEvent::Reasoning(r) => LlmChunk::ReasoningDelta(r),
                        };
                        if tx.send(Ok(out)).await.is_err() {
                            return Ok(());
                        }
                    }
                }
            }
        }
    }

    for tail in splitter.finish() {
        let out = match tail {
            SplitEvent::Text(s) => LlmChunk::TextDelta(s),
            SplitEvent::Reasoning(r) => LlmChunk::ReasoningDelta(r),
        };
        let _ = tx.send(Ok(out)).await;
    }

    let _ = tx
        .send(Ok(LlmChunk::Done {
            finish_reason,
            usage,
        }))
        .await;
    Ok(())
}

pub async fn list_openai_models(
    client: &reqwest::Client,
    config: &LlmRequestConfig,
) -> LlmResult<Vec<ModelInfo>> {
    let base = normalize_openai_base(&config.base_url);
    let url = format!("{base}/models");
    let mut req = client.get(&url);
    if !config.api_key.trim().is_empty() {
        req = req.bearer_auth(config.api_key.trim());
    }
    let resp = req.send().await?;
    let status = resp.status();
    if !status.is_success() {
        let err_body = resp.text().await.unwrap_or_default();
        return Err(LlmError::ApiStatus {
            status: status.as_u16(),
            body: err_body,
        });
    }
    let payload: Value = resp.json().await?;
    let mut models: Vec<ModelInfo> = payload["data"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|m| m.get("id").and_then(Value::as_str))
                .map(|id| ModelInfo {
                    id: id.to_string(),
                    name: id.to_string(),
                })
                .collect()
        })
        .unwrap_or_default();
    models.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(models)
}

fn parse_usage(val: &Value) -> Option<TokenUsage> {
    if !val.is_object() {
        return None;
    }
    Some(TokenUsage {
        prompt_tokens: val["prompt_tokens"].as_u64().map(|v| v as u32),
        completion_tokens: val["completion_tokens"].as_u64().map(|v| v as u32),
        total_tokens: val["total_tokens"].as_u64().map(|v| v as u32),
    })
}
