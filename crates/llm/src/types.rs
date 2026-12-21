use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProviderKind {
    #[default]
    OpenAiCompatible,
    Anthropic,
    GoogleGemini,
    TextCompletion,
    NovelAi,
    AiHorde,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LlmRequestConfig {
    pub provider: ProviderKind,
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub temperature: Option<f64>,
    pub top_p: Option<f64>,
    #[serde(default)]
    pub top_k: Option<i64>,
    #[serde(default)]
    pub top_a: Option<f64>,
    #[serde(default)]
    pub min_p: Option<f64>,
    #[serde(default)]
    pub repetition_penalty: Option<f64>,
    pub max_tokens: Option<u32>,
    pub presence_penalty: Option<f64>,
    pub frequency_penalty: Option<f64>,
    #[serde(default)]
    pub seed: Option<i64>,
    #[serde(default)]
    pub cfg_scale: Option<f64>,
    #[serde(default)]
    pub logit_bias: HashMap<String, f64>,
    #[serde(default)]
    pub logprobs: bool,
    #[serde(default)]
    pub top_logprobs: Option<u8>,
    #[serde(default)]
    pub tools: Vec<Value>,
    #[serde(default)]
    pub custom_headers: HashMap<String, String>,
    #[serde(default)]
    pub prompt_caching: bool,
    #[serde(default)]
    pub stop_sequences: Vec<String>,
    #[serde(default = "default_true")]
    pub stream: bool,
    #[serde(default = "default_true")]
    pub show_thoughts: bool,
    #[serde(default)]
    pub reasoning_effort: Option<String>,
    #[serde(default = "default_true")]
    pub auto_parse_think_tags: bool,
}

impl Default for LlmRequestConfig {
    fn default() -> Self {
        Self {
            provider: ProviderKind::OpenAiCompatible,
            base_url: String::new(),
            api_key: String::new(),
            model: String::new(),
            temperature: None,
            top_p: None,
            top_k: None,
            top_a: None,
            min_p: None,
            repetition_penalty: None,
            max_tokens: Some(1024),
            presence_penalty: None,
            frequency_penalty: None,
            seed: None,
            cfg_scale: None,
            logit_bias: HashMap::new(),
            logprobs: false,
            top_logprobs: None,
            tools: Vec::new(),
            custom_headers: HashMap::new(),
            prompt_caching: false,
            stop_sequences: Vec::new(),
            stream: true,
            show_thoughts: true,
            reasoning_effort: None,
            auto_parse_think_tags: true,
        }
    }
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct TokenUsage {
    pub prompt_tokens: Option<u32>,
    pub completion_tokens: Option<u32>,
    pub total_tokens: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TopLogprobAlt {
    pub token: String,
    pub logprob: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TokenLogprob {
    pub token: String,
    pub logprob: f64,
    #[serde(default)]
    pub top_logprobs: Vec<TopLogprobAlt>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolCallEvent {
    pub id: String,
    pub name: String,
    pub arguments: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", content = "data", rename_all = "snake_case")]
pub enum LlmChunk {
    TextDelta(String),
    ReasoningDelta(String),
    ToolCall(ToolCallEvent),
    Logprobs(Vec<TokenLogprob>),
    Done {
        finish_reason: Option<String>,
        usage: Option<TokenUsage>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelInfo {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectionTestResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub reply_preview: String,
    pub error: Option<String>,
}
