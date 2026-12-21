use futures_util::StreamExt as _;
use serde_json::{Value, json};
use tokio::sync::mpsc;

use rst_prompt::{PromptMessage, PromptRole};

use crate::error::{LlmError, LlmResult};
use crate::providers::sse::SseDecoder;
use crate::think_tag::{SplitEvent, ThinkTagSplitter};
use crate::types::{
    LlmChunk, LlmRequestConfig, ModelInfo, TokenLogprob, TokenUsage, ToolCallEvent, TopLogprobAlt,
};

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
        if let Some(tk) = config.top_k
            && tk > 0
        {
            obj.insert("top_k".into(), json!(tk));
        }
        if let Some(ta) = config.top_a
            && ta > 0.0
        {
            obj.insert("top_a".into(), json!(ta));
        }
        if let Some(mp) = config.min_p
            && mp > 0.0
        {
            obj.insert("min_p".into(), json!(mp));
        }
        if let Some(rp) = config.repetition_penalty
            && (rp - 1.0).abs() > f64::EPSILON
        {
            obj.insert("repetition_penalty".into(), json!(rp));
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
        if let Some(seed) = config.seed {
            obj.insert("seed".into(), json!(seed));
        }
        if let Some(cfg) = config.cfg_scale
            && (cfg - 1.0).abs() > f64::EPSILON
        {
            obj.insert("cfg_scale".into(), json!(cfg));
        }
        if !config.logit_bias.is_empty() {
            obj.insert("logit_bias".into(), json!(config.logit_bias));
        }
        if config.logprobs {
            obj.insert("logprobs".into(), json!(true));
            if let Some(top_lp) = config.top_logprobs {
                obj.insert("top_logprobs".into(), json!(top_lp.clamp(1, 20)));
            }
        }
        if !config.tools.is_empty() {
            obj.insert("tools".into(), json!(config.tools));
        }
        if !config.stop_sequences.is_empty() {
            obj.insert("stop".into(), json!(config.stop_sequences));
        }
        if let Some(ref eff) = config.reasoning_effort {
            let trimmed = eff.trim().to_ascii_lowercase();
            if !trimmed.is_empty() && trimmed != "auto" {
                let mapped = match trimmed.as_str() {
                    "min" => "minimal",
                    other => other,
                };
                obj.insert("reasoning_effort".into(), json!(mapped));
            }
        }
    }

    let mut req = client.post(&url).json(&body);
    if !config.api_key.trim().is_empty() {
        req = req.bearer_auth(config.api_key.trim());
    }
    for (k, v) in &config.custom_headers {
        if !k.trim().is_empty() {
            req = req.header(k.trim(), v.trim());
        }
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
        if config.show_thoughts
            && let Some(r) = msg
                .get("reasoning_content")
                .or_else(|| msg.get("reasoning"))
                .and_then(Value::as_str)
            && !r.is_empty()
        {
            let _ = tx.send(Ok(LlmChunk::ReasoningDelta(r.to_string()))).await;
        }
        if let Some(c) = msg.get("content").and_then(Value::as_str) {
            if config.auto_parse_think_tags {
                let mut splitter = ThinkTagSplitter::default();
                for ev in splitter.push(c).into_iter().chain(splitter.finish()) {
                    match ev {
                        SplitEvent::Text(s) => {
                            if tx.send(Ok(LlmChunk::TextDelta(s))).await.is_err() {
                                return Ok(());
                            }
                        }
                        SplitEvent::Reasoning(r) => {
                            if config.show_thoughts
                                && tx.send(Ok(LlmChunk::ReasoningDelta(r))).await.is_err()
                            {
                                return Ok(());
                            }
                        }
                    }
                }
            } else if !c.is_empty()
                && tx
                    .send(Ok(LlmChunk::TextDelta(c.to_string())))
                    .await
                    .is_err()
            {
                return Ok(());
            }
        }
        if let Some(calls) = msg.get("tool_calls").and_then(Value::as_array) {
            for tc in calls {
                let id = tc["id"].as_str().unwrap_or_default().to_string();
                let name = tc["function"]["name"]
                    .as_str()
                    .unwrap_or_default()
                    .to_string();
                let arguments = tc["function"]["arguments"]
                    .as_str()
                    .unwrap_or_default()
                    .to_string();
                if !name.is_empty() {
                    let _ = tx
                        .send(Ok(LlmChunk::ToolCall(ToolCallEvent {
                            id,
                            name,
                            arguments,
                        })))
                        .await;
                }
            }
        }
        let lps = parse_logprobs(&payload["choices"][0]["logprobs"]);
        if !lps.is_empty() {
            let _ = tx.send(Ok(LlmChunk::Logprobs(lps))).await;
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
    let mut tool_acc: std::collections::BTreeMap<usize, (String, String, String)> =
        std::collections::BTreeMap::new();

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
                let lps = parse_logprobs(&choice["logprobs"]);
                if !lps.is_empty() {
                    let _ = tx.send(Ok(LlmChunk::Logprobs(lps))).await;
                }
                if let Some(tc_arr) = delta.get("tool_calls").and_then(Value::as_array) {
                    for tc in tc_arr {
                        let idx = tc["index"].as_u64().unwrap_or(0) as usize;
                        let entry = tool_acc.entry(idx).or_default();
                        if let Some(id) = tc["id"].as_str() {
                            entry.0.push_str(id);
                        }
                        if let Some(name) = tc["function"]["name"].as_str() {
                            entry.1.push_str(name);
                        }
                        if let Some(args) = tc["function"]["arguments"].as_str() {
                            entry.2.push_str(args);
                        }
                    }
                }
                if config.show_thoughts
                    && let Some(reasoning) = delta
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
                    if config.auto_parse_think_tags {
                        for split_ev in splitter.push(content) {
                            match split_ev {
                                SplitEvent::Text(s) => {
                                    if tx.send(Ok(LlmChunk::TextDelta(s))).await.is_err() {
                                        return Ok(());
                                    }
                                }
                                SplitEvent::Reasoning(r) => {
                                    if config.show_thoughts
                                        && tx.send(Ok(LlmChunk::ReasoningDelta(r))).await.is_err()
                                    {
                                        return Ok(());
                                    }
                                }
                            }
                        }
                    } else if tx
                        .send(Ok(LlmChunk::TextDelta(content.to_string())))
                        .await
                        .is_err()
                    {
                        return Ok(());
                    }
                }
            }
        }
    }

    if config.auto_parse_think_tags {
        for tail in splitter.finish() {
            match tail {
                SplitEvent::Text(s) => {
                    let _ = tx.send(Ok(LlmChunk::TextDelta(s))).await;
                }
                SplitEvent::Reasoning(r) => {
                    if config.show_thoughts {
                        let _ = tx.send(Ok(LlmChunk::ReasoningDelta(r))).await;
                    }
                }
            }
        }
    }

    for (_idx, (id, name, arguments)) in tool_acc {
        if !name.is_empty() {
            let _ = tx
                .send(Ok(LlmChunk::ToolCall(ToolCallEvent {
                    id,
                    name,
                    arguments,
                })))
                .await;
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

fn parse_logprobs(val: &Value) -> Vec<TokenLogprob> {
    let Some(arr) = val.get("content").and_then(Value::as_array) else {
        return Vec::new();
    };
    arr.iter()
        .filter_map(|item| {
            let token = item.get("token")?.as_str()?.to_string();
            let logprob = item.get("logprob")?.as_f64()?;
            let top_logprobs = item
                .get("top_logprobs")
                .and_then(Value::as_array)
                .map(|alts| {
                    alts.iter()
                        .filter_map(|a| {
                            Some(TopLogprobAlt {
                                token: a.get("token")?.as_str()?.to_string(),
                                logprob: a.get("logprob")?.as_f64()?,
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            Some(TokenLogprob {
                token,
                logprob,
                top_logprobs,
            })
        })
        .collect()
}

/// Calls an OpenAI-compatible `/embeddings` endpoint to compute a dense vector.
pub async fn fetch_openai_embedding(
    client: &reqwest::Client,
    base_url: &str,
    api_key: &str,
    model: &str,
    input: &str,
) -> LlmResult<Vec<f32>> {
    let base = normalize_openai_base(base_url);
    let url = format!("{base}/embeddings");
    let body = json!({
        "model": if model.trim().is_empty() { "text-embedding-3-small" } else { model.trim() },
        "input": input,
    });
    let mut req = client.post(&url).json(&body);
    if !api_key.trim().is_empty() {
        req = req.bearer_auth(api_key.trim());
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
    let vec: Vec<f32> = val["data"][0]["embedding"]
        .as_array()
        .ok_or_else(|| {
            LlmError::InvalidConfig("embeddings response missing data[0].embedding".into())
        })?
        .iter()
        .filter_map(|x| x.as_f64().map(|f| f as f32))
        .collect();
    Ok(vec)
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
