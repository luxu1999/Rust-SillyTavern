use serde_json::{Value, json};
use tokio::sync::mpsc;

use rst_prompt::{PromptMessage, PromptRole};

use crate::error::{LlmError, LlmResult};
use crate::types::{LlmChunk, LlmRequestConfig, ModelInfo};

fn flatten_prompt(messages: &[PromptMessage]) -> String {
    let mut out = String::new();
    for m in messages {
        match m.role {
            PromptRole::System => {
                out.push_str(m.content.trim());
                out.push_str("\n\n");
            }
            PromptRole::User => {
                let speaker = m.name.as_deref().unwrap_or("User");
                out.push_str(&format!("{speaker}: {}\n", m.content.trim()));
            }
            PromptRole::Assistant => {
                let speaker = m.name.as_deref().unwrap_or("Assistant");
                out.push_str(&format!("{speaker}: {}\n", m.content.trim()));
            }
        }
    }
    out
}

/// NovelAI Text Generation adapter (`https://text.novelai.net/ai/generate`).
pub async fn stream_novelai(
    client: &reqwest::Client,
    config: &LlmRequestConfig,
    messages: &[PromptMessage],
    tx: &mpsc::Sender<LlmResult<LlmChunk>>,
) -> LlmResult<()> {
    let base = if config.base_url.trim().is_empty() {
        "https://text.novelai.net"
    } else {
        config.base_url.trim().trim_end_matches('/')
    };
    let url = if base.ends_with("/ai/generate") {
        base.to_string()
    } else {
        format!("{base}/ai/generate")
    };
    let model = if config.model.trim().is_empty() {
        "kayra-v1"
    } else {
        config.model.trim()
    };

    let prompt = flatten_prompt(messages);
    let body = json!({
        "input": prompt,
        "model": model,
        "parameters": {
            "use_string": true,
            "temperature": config.temperature.unwrap_or(1.0),
            "top_p": config.top_p.unwrap_or(0.95),
            "top_k": config.top_k.unwrap_or(40),
            "min_length": 1,
            "max_length": config.max_tokens.unwrap_or(200).min(150),
            "repetition_penalty": config.repetition_penalty.unwrap_or(1.1),
            "cfg_scale": config.cfg_scale.unwrap_or(1.0),
        }
    });

    let mut req = client.post(&url).json(&body);
    if !config.api_key.trim().is_empty() {
        req = req.bearer_auth(config.api_key.trim());
    }
    let resp = req.send().await?;
    let status = resp.status();
    if !status.is_success() {
        return Err(LlmError::ApiStatus {
            status: status.as_u16(),
            body: resp.text().await.unwrap_or_default(),
        });
    }
    let val: Value = resp.json().await?;
    let text = val["output"].as_str().unwrap_or_default().to_string();
    if !text.is_empty() {
        let _ = tx.send(Ok(LlmChunk::TextDelta(text))).await;
    }
    let _ = tx
        .send(Ok(LlmChunk::Done {
            finish_reason: Some("stop".to_string()),
            usage: None,
        }))
        .await;
    Ok(())
}

pub fn list_novelai_models() -> Vec<ModelInfo> {
    vec![
        ModelInfo {
            id: "kayra-v1".into(),
            name: "NovelAI Kayra v1".into(),
        },
        ModelInfo {
            id: "clio-v1".into(),
            name: "NovelAI Clio v1".into(),
        },
        ModelInfo {
            id: "erato-v1".into(),
            name: "NovelAI Erato v1".into(),
        },
    ]
}

/// AI Horde (KoboldAI Horde) distributed text generation adapter.
pub async fn stream_aihorde(
    client: &reqwest::Client,
    config: &LlmRequestConfig,
    messages: &[PromptMessage],
    tx: &mpsc::Sender<LlmResult<LlmChunk>>,
) -> LlmResult<()> {
    let base = if config.base_url.trim().is_empty() {
        "https://aihorde.net/api/v2"
    } else {
        config.base_url.trim().trim_end_matches('/')
    };
    let api_key = if config.api_key.trim().is_empty() {
        "0000000000"
    } else {
        config.api_key.trim()
    };
    let prompt = flatten_prompt(messages);

    let mut submit_body = json!({
        "prompt": prompt,
        "params": {
            "temperature": config.temperature.unwrap_or(0.85),
            "top_p": config.top_p.unwrap_or(0.92),
            "max_length": config.max_tokens.unwrap_or(256).min(512),
            "rep_pen": config.repetition_penalty.unwrap_or(1.08),
        }
    });
    if !config.model.trim().is_empty() && config.model != "auto" {
        submit_body["models"] = json!([config.model.trim()]);
    }

    let submit_resp = client
        .post(format!("{base}/generate/text/async"))
        .header("apikey", api_key)
        .header("Client-Agent", "Rust-SillyTavern:0.1:local")
        .json(&submit_body)
        .send()
        .await?;
    let status = submit_resp.status();
    if !status.is_success() {
        return Err(LlmError::ApiStatus {
            status: status.as_u16(),
            body: submit_resp.text().await.unwrap_or_default(),
        });
    }
    let submit_val: Value = submit_resp.json().await?;
    let job_id = submit_val["id"]
        .as_str()
        .ok_or_else(|| LlmError::InvalidConfig("AI Horde response missing job id".into()))?;

    for _ in 0..90 {
        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        let poll_resp = client
            .get(format!("{base}/generate/text/status/{job_id}"))
            .header("Client-Agent", "Rust-SillyTavern:0.1:local")
            .send()
            .await?;
        if !poll_resp.status().is_success() {
            continue;
        }
        let poll_val: Value = poll_resp.json().await?;
        if poll_val["done"].as_bool().unwrap_or(false) {
            let text = poll_val["generations"][0]["text"]
                .as_str()
                .unwrap_or_default()
                .to_string();
            if !text.is_empty() {
                let _ = tx.send(Ok(LlmChunk::TextDelta(text))).await;
            }
            let _ = tx
                .send(Ok(LlmChunk::Done {
                    finish_reason: Some("stop".to_string()),
                    usage: None,
                }))
                .await;
            return Ok(());
        }
        if poll_val["faulted"].as_bool().unwrap_or(false) {
            return Err(LlmError::InvalidConfig("AI Horde job faulted".into()));
        }
    }

    Err(LlmError::InvalidConfig(
        "AI Horde generation timed out".into(),
    ))
}

pub async fn list_aihorde_models(
    client: &reqwest::Client,
    config: &LlmRequestConfig,
) -> LlmResult<Vec<ModelInfo>> {
    let base = if config.base_url.trim().is_empty() {
        "https://aihorde.net/api/v2"
    } else {
        config.base_url.trim().trim_end_matches('/')
    };
    let resp = client
        .get(format!("{base}/status/models?type=text"))
        .header("Client-Agent", "Rust-SillyTavern:0.1:local")
        .send()
        .await?;
    if !resp.status().is_success() {
        return Ok(vec![ModelInfo {
            id: "auto".into(),
            name: "AI Horde Auto".into(),
        }]);
    }
    let list: Value = resp.json().await?;
    let mut out = vec![ModelInfo {
        id: "auto".into(),
        name: "AI Horde Auto (Fastest Available)".into(),
    }];
    if let Some(arr) = list.as_array() {
        for item in arr.iter().take(40) {
            if let Some(name) = item["name"].as_str() {
                let count = item["count"].as_u64().unwrap_or(0);
                out.push(ModelInfo {
                    id: name.to_string(),
                    name: format!("{name} ({count} workers)"),
                });
            }
        }
    }
    Ok(out)
}
