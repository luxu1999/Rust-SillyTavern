//! Core domain types, cross-platform paths, isolated secrets, and shared errors for Rust-SillyTavern.
#![forbid(unsafe_code)]

pub mod error;
pub mod paths;
pub mod secrets;

pub use error::{CoreError, CoreResult};
pub use paths::AppPaths;
pub use secrets::{SecretMask, SecretsStore};
