use futures_util::StreamExt as _;
use serde_json::{Value, json};
use tokio::sync::mpsc;

use rst_prompt::{PromptMessage, PromptRole};

use crate::error::{LlmError, LlmResult};
use crate::providers::sse::SseDecoder;
use crate::types::{LlmChunk, LlmRequestConfig, ModelInfo, TokenUsage};

fn normalize_gemini_base(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        "https://generativelanguage.googleapis.com/v1beta".to_string()
    } else {
        trimmed.to_string()
    }
}

pub async fn stream_gemini(
    client: &reqwest::Client,
    config: &LlmRequestConfig,
    messages: &[PromptMessage],
    tx: &mpsc::Sender<LlmResult<LlmChunk>>,
) -> LlmResult<()> {
    if config.model.trim().is_empty() {
        return Err(LlmError::InvalidConfig("model must not be empty".into()));
    }
    let base = normalize_gemini_base(&config.base_url);
    let model_id = config.model.trim().trim_start_matches("models/");
    let url = if config.stream {
        format!("{base}/models/{model_id}:streamGenerateContent?alt=sse")
    } else {
        format!("{base}/models/{model_id}:generateContent")
    };

    let mut system_parts = Vec::new();
    let mut contents: Vec<Value> = Vec::new();
    for m in messages {
        match m.role {
            PromptRole::System => system_parts.push(m.content.as_str()),
            PromptRole::User => {
                let mut parts: Vec<Value> = m
                    .images
                    .iter()
                    .map(|img| {
                        json!({
                            "inlineData": {
                                "mimeType": img.mime_type,
                                "data": img.base64_data
                            }
                        })
                    })
                    .collect();
                parts.push(json!({ "text": m.content }));
                contents.push(json!({ "role": "user", "parts": parts }));
            }
            PromptRole::Assistant => contents.push(json!({
                "role": "model",
                "parts": [{ "text": m.content }]
            })),
        }
    }
    if contents.is_empty() {
        contents.push(json!({ "role": "user", "parts": [{ "text": "Continue." }] }));
    }

    let mut gen_cfg = serde_json::Map::new();
    if let Some(t) = config.temperature {
        gen_cfg.insert("temperature".into(), json!(t));
    }
    if let Some(tp) = config.top_p {
        gen_cfg.insert("topP".into(), json!(tp));
    }
    if let Some(mt) = config.max_tokens {
        gen_cfg.insert("maxOutputTokens".into(), json!(mt));
    }
    if !config.stop_sequences.is_empty() {
        gen_cfg.insert("stopSequences".into(), json!(config.stop_sequences));
    }
    if let Some(ref eff) = config.reasoning_effort {
        let trimmed = eff.trim().to_ascii_lowercase();
        let budget = match trimmed.as_str() {
            "min" => Some(0u32),
            "low" => Some(1024u32),
            "medium" => Some(4096u32),
            "high" => Some(16384u32),
            "max" => Some(24576u32),
            _ => None,
        };
        if let Some(b) = budget {
            gen_cfg.insert(
                "thinkingConfig".into(),
                json!({
                    "includeThoughts": config.show_thoughts && b > 0,
                    "thinkingBudget": b,
                }),
            );
        } else if !config.show_thoughts {
            gen_cfg.insert("thinkingConfig".into(), json!({ "includeThoughts": false }));
        }
    } else if !config.show_thoughts {
        gen_cfg.insert("thinkingConfig".into(), json!({ "includeThoughts": false }));
    }

    let mut body = json!({
        "contents": contents,
        "generationConfig": gen_cfg,
    });
    if !system_parts.is_empty()
        && let Some(obj) = body.as_object_mut()
    {
        obj.insert(
            "systemInstruction".into(),
            json!({ "parts": [{ "text": system_parts.join("\n\n") }] }),
        );
    }

    let resp = client
        .post(&url)
        .header("x-goog-api-key", config.api_key.trim())
        .json(&body)
        .send()
        .await?;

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
        let usage = val.get("usageMetadata").map(|meta| TokenUsage {
            prompt_tokens: meta["promptTokenCount"].as_u64().map(|v| v as u32),
            completion_tokens: meta["candidatesTokenCount"].as_u64().map(|v| v as u32),
            total_tokens: meta["totalTokenCount"].as_u64().map(|v| v as u32),
        });
        let cand = &val["candidates"][0];
        let finish_reason = cand["finishReason"].as_str().map(ToString::to_string);
        if let Some(parts) = cand["content"]["parts"].as_array() {
            for part in parts {
                if let Some(text) = part["text"].as_str()
                    && !text.is_empty()
                {
                    let is_thought = part["thought"].as_bool().unwrap_or(false);
                    if is_thought {
                        if config.show_thoughts
                            && tx
                                .send(Ok(LlmChunk::ReasoningDelta(text.to_string())))
                                .await
                                .is_err()
                        {
                            return Ok(());
                        }
                    } else if tx
                        .send(Ok(LlmChunk::TextDelta(text.to_string())))
                        .await
                        .is_err()
                    {
                        return Ok(());
                    }
                }
            }
        }
        let _ = tx
            .send(Ok(LlmChunk::Done {
                finish_reason,
                usage,
            }))
            .await;
        return Ok(());
    }

    let mut decoder = SseDecoder::default();
    let mut finish_reason: Option<String> = None;
    let mut usage: Option<TokenUsage> = None;
    let mut byte_stream = resp.bytes_stream();

    while let Some(chunk_res) = byte_stream.next().await {
        let bytes = chunk_res?;
        for ev in decoder.push_bytes(&bytes) {
            if let Ok(val) = serde_json::from_str::<Value>(&ev.data) {
                if let Some(meta) = val.get("usageMetadata") {
                    usage = Some(TokenUsage {
                        prompt_tokens: meta["promptTokenCount"].as_u64().map(|v| v as u32),
                        completion_tokens: meta["candidatesTokenCount"].as_u64().map(|v| v as u32),
                        total_tokens: meta["totalTokenCount"].as_u64().map(|v| v as u32),
                    });
                }
                let cand = &val["candidates"][0];
                if let Some(fr) = cand["finishReason"].as_str() {
                    finish_reason = Some(fr.to_string());
                }
                if let Some(parts) = cand["content"]["parts"].as_array() {
                    for part in parts {
                        if let Some(text) = part["text"].as_str()
                            && !text.is_empty()
                        {
                            let is_thought = part["thought"].as_bool().unwrap_or(false);
                            if is_thought {
                                if config.show_thoughts
                                    && tx
                                        .send(Ok(LlmChunk::ReasoningDelta(text.to_string())))
                                        .await
                                        .is_err()
                                {
                                    return Ok(());
                                }
                            } else if tx
                                .send(Ok(LlmChunk::TextDelta(text.to_string())))
                                .await
                                .is_err()
                            {
                                return Ok(());
                            }
                        }
                    }
                }
            }
        }
    }

    let _ = tx
        .send(Ok(LlmChunk::Done {
            finish_reason,
            usage,
        }))
        .await;
    Ok(())
}

pub async fn list_gemini_models(
    client: &reqwest::Client,
    config: &LlmRequestConfig,
) -> LlmResult<Vec<ModelInfo>> {
    let base = normalize_gemini_base(&config.base_url);
    let url = format!("{base}/models");
    let resp = client
        .get(&url)
        .header("x-goog-api-key", config.api_key.trim())
        .send()
        .await?;
    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        return Err(LlmError::ApiStatus { status, body });
    }
    let payload: Value = resp.json().await?;
    let models = payload["models"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|m| {
                    let raw_name = m["name"].as_str()?;
                    let id = raw_name.trim_start_matches("models/");
                    let name = m["displayName"].as_str().unwrap_or(id);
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
