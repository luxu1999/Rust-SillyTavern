use thiserror::Error;

#[derive(Debug, Error)]
pub enum ServerError {
    #[error("failed to bind loopback HTTP listener: {0}")]
    Bind(#[source] std::io::Error),
}

pub type ServerResult<T> = Result<T, ServerError>;
