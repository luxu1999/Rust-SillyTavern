//! Lossless SillyTavern asset parsers & exporters (character cards, worldbooks, presets, JSONL, themes).
#![forbid(unsafe_code)]

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// Marker container demonstrating the ADR-02 lossless passthrough rule (`#[serde(flatten)]`).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct PassthroughEnvelope {
    #[serde(flatten)]
    pub extra_fields: Map<String, Value>,
}
