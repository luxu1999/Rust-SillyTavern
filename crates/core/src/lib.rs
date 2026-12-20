//! Core domain types, cross-platform paths, and shared errors for Rust-SillyTavern.
#![forbid(unsafe_code)]

pub mod error;
pub mod paths;

pub use error::{CoreError, CoreResult};
pub use paths::AppPaths;
