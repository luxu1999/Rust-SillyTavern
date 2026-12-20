//! Unified LLM provider gateway (OpenAI-compatible, Anthropic, Google, local backends) and SSE streaming.
#![forbid(unsafe_code)]

use serde::{Deserialize, Serialize};

/// Supported LLM provider kinds (incrementally implemented starting with OpenAI-compatible in M1).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProviderKind {
    OpenAiCompatible,
    Anthropic,
    GoogleGemini,
}
