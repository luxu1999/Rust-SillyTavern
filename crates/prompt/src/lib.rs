//! Prompt Manager, World Info / Lorebook trigger engine, macro expansion, regex, and tokenizers.
#![forbid(unsafe_code)]

use serde::{Deserialize, Serialize};

/// Canonical chat message role in the prompt pipeline.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PromptRole {
    System,
    User,
    Assistant,
}
