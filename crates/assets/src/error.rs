use thiserror::Error;

#[derive(Debug, Error)]
pub enum AssetError {
    #[error("JSON parse/serialize error: {0}")]
    Json(#[from] serde_json::Error),

    #[error("invalid PNG signature or corrupted chunk structure: {0}")]
    InvalidPng(String),

    #[error("PNG does not contain a SillyTavern character chunk (chara / ccv3)")]
    MissingCharacterChunk,

    #[error("Base64 decode error in character chunk: {0}")]
    Base64(#[from] base64::DecodeError),

    #[error("UTF-8 decode error: {0}")]
    Utf8(#[from] std::string::FromUtf8Error),

    #[error("image processing error: {0}")]
    Image(#[from] image::ImageError),

    #[error("invalid asset format: {0}")]
    InvalidFormat(String),
}

pub type AssetResult<T> = Result<T, AssetError>;
