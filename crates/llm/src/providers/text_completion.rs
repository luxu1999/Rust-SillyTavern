use futures_util::StreamExt as _;
use serde_json::{Value, json};
use tokio::sync::mpsc;

use rst_prompt::{PromptMessage, PromptRole};

use crate::error::{LlmError, LlmResult};
use crate::providers::sse::SseDecoder;
use crate::think_tag::{SplitEvent, ThinkTagSplitter};
use crate::types::{LlmChunk, LlmRequestConfig, ModelInfo};

/// Formats `PromptMessage` list into a standard ChatML text prompt for local Text Completion servers
/// (llama.cpp `/completion`, KoboldCpp `/api/extra/generate/stream`, Ollama `/v1/completions`).
fn format_chatml_prompt(messages: &[PromptMessage]) -> String {
    let mut out = String::new();
    for m in messages {
        let role = match m.role {
            PromptRole::System => "system",
            PromptRole::User => "user",
            PromptRole::Assistant => "assistant",
        };
        out.push_str(&format!("<|im_start|>{role}\n{}<|im_end|>\n", m.content));
    }
    out.push_str("<|im_start|>assistant\n");
    out
}

pub async fn stream_text_completion(
    client: &reqwest::Client,
    config: &LlmRequestConfig,
    messages: &[PromptMessage],
    tx: &mpsc::Sender<LlmResult<LlmChunk>>,
) -> LlmResult<()> {
    let base = config.base_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err(LlmError::InvalidConfig(
            "Text Completion base_url must not be empty (e.g. http://127.0.0.1:11434/v1 or http://127.0.0.1:8080)".into(),
        ));
    }
    let prompt = format_chatml_prompt(messages);

    // Auto-detect OpenAI-compatible `/v1/completions` (Ollama/vLLM/TabbyAPI) vs llama.cpp `/completion` vs KoboldCpp
    let url = if base.ends_with("/completions") || base.ends_with("/completion") {
        base.to_string()
    } else if base.ends_with("/v1") {
        format!("{base}/completions")
    } else if base.contains("5001") {
        format!("{base}/api/extra/generate/stream")
    } else {
        format!("{base}/completion")
    };

    let mut stops = config.stop_sequences.clone();
    stops.push("<|im_end|>".to_string());

    let body = if url.ends_with("/completions") {
        json!({
            "model": config.model,
            "prompt": prompt,
            "stream": true,
            "temperature": config.temperature.unwrap_or(0.8),
            "top_p": config.top_p.unwrap_or(0.95),
            "max_tokens": config.max_tokens.unwrap_or(1024),
            "stop": stops,
        })
    } else if url.contains("/api/extra/generate/stream") {
        json!({
            "prompt": prompt,
            "max_length": config.max_tokens.unwrap_or(1024),
            "temperature": config.temperature.unwrap_or(0.8),
            "top_p": config.top_p.unwrap_or(0.95),
            "stop_sequence": stops,
        })
    } else {
        // llama.cpp native `/completion`
        json!({
            "prompt": prompt,
            "n_predict": config.max_tokens.unwrap_or(1024),
            "temperature": config.temperature.unwrap_or(0.8),
            "top_p": config.top_p.unwrap_or(0.95),
            "stop": stops,
            "stream": true,
        })
    };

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

    let mut decoder = SseDecoder::default();
    let mut splitter = ThinkTagSplitter::default();
    let mut byte_stream = resp.bytes_stream();

    while let Some(chunk_res) = byte_stream.next().await {
        let bytes = chunk_res?;
        for ev in decoder.push_bytes(&bytes) {
            if ev.data.trim() == "[DONE]" {
                break;
            }
            if let Ok(val) = serde_json::from_str::<Value>(&ev.data) {
                let piece = val["choices"][0]["text"]
                    .as_str()
                    .or_else(|| val["content"].as_str())
                    .or_else(|| val["token"].as_str());
                if let Some(text) = piece
                    && !text.is_empty()
                {
                    for split_ev in splitter.push(text) {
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
            finish_reason: Some("stop".to_string()),
            usage: None,
        }))
        .await;
    Ok(())
}

pub async fn list_text_completion_models(
    client: &reqwest::Client,
    config: &LlmRequestConfig,
) -> LlmResult<Vec<ModelInfo>> {
    let base = config.base_url.trim().trim_end_matches('/');
    if base.ends_with("/v1") {
        return crate::providers::openai::list_openai_models(client, config).await;
    }
    Ok(vec![ModelInfo {
        id: if config.model.is_empty() {
            "local-model".to_string()
        } else {
            config.model.clone()
        },
        name: "Local Text Completion Model".to_string(),
    }])
}
