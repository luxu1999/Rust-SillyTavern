//! Unified LLM provider gateway (OpenAI-compatible, Anthropic Claude, Google Gemini)
//! with SSE streaming, cancellation, connection test, model discovery, and `<think>` reasoning parsing.
#![forbid(unsafe_code)]

pub mod error;
pub mod providers;
pub mod think_tag;
pub mod types;

use tokio::sync::mpsc;

pub use error::{LlmError, LlmResult};
pub use think_tag::ThinkTagSplitter;
pub use types::{
    ConnectionTestResult, LlmChunk, LlmRequestConfig, ModelInfo, ProviderKind, TokenLogprob,
    TokenUsage, ToolCallEvent, TopLogprobAlt,
};

use std::time::Duration;

use rst_prompt::PromptMessage;

/// Builds a `reqwest::Client` that respects both standard `HTTP_PROXY`/`HTTPS_PROXY` env vars
/// and Windows Registry System Proxy settings (e.g. Clash / Mihomo / v2rayN) while always
/// bypassing local loopback addresses (`127.0.0.1`, `localhost`, `::1`).
pub fn build_http_client(
    timeout: Option<Duration>,
    user_agent: Option<&str>,
) -> Result<reqwest::Client, reqwest::Error> {
    let mut builder = reqwest::Client::builder();
    if let Some(t) = timeout {
        builder = builder.timeout(t);
    }
    if let Some(ua) = user_agent {
        builder = builder.user_agent(ua);
    }
    if let Some(sys_proxy) = rst_core::detect_system_proxy() {
        builder = builder.proxy(reqwest::Proxy::custom(move |url| {
            let host = url.host_str().unwrap_or("");
            sys_proxy
                .proxy_for(url.scheme(), host)
                .map(ToString::to_string)
        }));
    }
    builder.build()
}

/// Streams a chat completion from the selected provider into an `mpsc::Receiver<LlmResult<LlmChunk>>`.
/// Dropping the returned receiver immediately terminates the underlying HTTP stream.
pub async fn stream_chat_completion(
    config: LlmRequestConfig,
    messages: Vec<PromptMessage>,
) -> LlmResult<mpsc::Receiver<LlmResult<LlmChunk>>> {
    let client = build_http_client(None, None)?;
    let (tx, rx) = mpsc::channel(64);

    tokio::spawn(async move {
        let result = match config.provider {
            ProviderKind::OpenAiCompatible => {
                providers::openai::stream_openai(&client, &config, &messages, &tx).await
            }
            ProviderKind::Anthropic => {
                providers::anthropic::stream_anthropic(&client, &config, &messages, &tx).await
            }
            ProviderKind::GoogleGemini => {
                providers::gemini::stream_gemini(&client, &config, &messages, &tx).await
            }
            ProviderKind::TextCompletion => {
                providers::text_completion::stream_text_completion(&client, &config, &messages, &tx)
                    .await
            }
            ProviderKind::NovelAi => {
                providers::longtail::stream_novelai(&client, &config, &messages, &tx).await
            }
            ProviderKind::AiHorde => {
                providers::longtail::stream_aihorde(&client, &config, &messages, &tx).await
            }
        };
        if let Err(err) = result {
            let _ = tx.send(Err(err)).await;
        }
    });

    Ok(rx)
}

/// Fetches available model IDs from the configured provider (or returns curated defaults if unsupported).
pub async fn list_models(config: &LlmRequestConfig) -> LlmResult<Vec<ModelInfo>> {
    let client = build_http_client(Some(Duration::from_secs(30)), None)?;
    match config.provider {
        ProviderKind::OpenAiCompatible => {
            providers::openai::list_openai_models(&client, config).await
        }
        ProviderKind::Anthropic => {
            providers::anthropic::list_anthropic_models(&client, config).await
        }
        ProviderKind::GoogleGemini => providers::gemini::list_gemini_models(&client, config).await,
        ProviderKind::TextCompletion => {
            providers::text_completion::list_text_completion_models(&client, config).await
        }
        ProviderKind::NovelAi => Ok(providers::longtail::list_novelai_models()),
        ProviderKind::AiHorde => providers::longtail::list_aihorde_models(&client, config).await,
    }
}

/// Computes an embedding vector using an OpenAI-compatible `/embeddings` endpoint.
pub async fn fetch_embedding(
    base_url: &str,
    api_key: &str,
    model: &str,
    input: &str,
) -> LlmResult<Vec<f32>> {
    let client = build_http_client(Some(Duration::from_secs(30)), None)?;
    providers::openai::fetch_openai_embedding(&client, base_url, api_key, model, input).await
}

/// Performs a tiny 1-turn test request to verify endpoint, API key, and model connectivity.
pub async fn test_connection(mut config: LlmRequestConfig) -> ConnectionTestResult {
    let start = std::time::Instant::now();
    config.max_tokens = Some(16);
    config.stream = true;
    let probe = vec![PromptMessage {
        role: rst_prompt::PromptRole::User,
        content: "Reply with OK.".to_string(),
        name: None,
        images: Vec::new(),
    }];

    match stream_chat_completion(config, probe).await {
        Ok(mut rx) => {
            let mut reply = String::new();
            while let Some(item) = rx.recv().await {
                match item {
                    Ok(LlmChunk::TextDelta(t)) => reply.push_str(&t),
                    Ok(LlmChunk::ReasoningDelta(_))
                    | Ok(LlmChunk::ToolCall(_))
                    | Ok(LlmChunk::Logprobs(_)) => {}
                    Ok(LlmChunk::Done { .. }) => break,
                    Err(err) => {
                        return ConnectionTestResult {
                            ok: false,
                            latency_ms: start.elapsed().as_millis() as u64,
                            reply_preview: String::new(),
                            error: Some(err.to_string()),
                        };
                    }
                }
            }
            ConnectionTestResult {
                ok: true,
                latency_ms: start.elapsed().as_millis() as u64,
                reply_preview: reply.chars().take(120).collect(),
                error: None,
            }
        }
        Err(err) => ConnectionTestResult {
            ok: false,
            latency_ms: start.elapsed().as_millis() as u64,
            reply_preview: String::new(),
            error: Some(err.to_string()),
        },
    }
}
