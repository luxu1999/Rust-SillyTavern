use thiserror::Error;

#[derive(Debug, Error)]
pub enum LlmError {
    #[error("HTTP request error: {0}")]
    Http(#[from] reqwest::Error),

    #[error("JSON parse error: {0}")]
    Json(#[from] serde_json::Error),

    #[error("provider returned HTTP {status}: {body}")]
    ApiStatus { status: u16, body: String },

    #[error("invalid LLM configuration: {0}")]
    InvalidConfig(String),
}

pub type LlmResult<T> = Result<T, LlmError>;
