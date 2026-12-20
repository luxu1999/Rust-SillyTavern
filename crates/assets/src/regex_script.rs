use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::character::CharacterCard;
use crate::preset::ChatCompletionPreset;

/// SillyTavern Regex placement constants (mirrors `public/scripts/extensions/regex/engine.js`).
pub mod placement {
    pub const USER_INPUT: u8 = 1;
    pub const AI_OUTPUT: u8 = 2;
    pub const SLASH_COMMAND: u8 = 3;
    pub const WORLD_INFO: u8 = 5;
    pub const REASONING: u8 = 6;
}

/// Macro substitution mode for `findRegex`.
pub mod substitute_mode {
    pub const NONE: u8 = 0;
    pub const RAW: u8 = 1;
    pub const ESCAPED: u8 = 2;
}

/// SillyTavern-compatible Regex Script with lossless passthrough fields.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct RegexScript {
    #[serde(default)]
    pub id: String,
    #[serde(default, rename = "scriptName")]
    pub script_name: String,
    #[serde(default, rename = "findRegex")]
    pub find_regex: String,
    #[serde(default, rename = "replaceString")]
    pub replace_string: String,
    #[serde(default, rename = "trimStrings")]
    pub trim_strings: Vec<String>,
    #[serde(default)]
    pub placement: Vec<u8>,
    #[serde(default)]
    pub disabled: bool,
    #[serde(default, rename = "markdownOnly")]
    pub markdown_only: bool,
    #[serde(default, rename = "promptOnly")]
    pub prompt_only: bool,
    #[serde(default, rename = "runOnEdit")]
    pub run_on_edit: bool,
    #[serde(default, rename = "substituteRegex")]
    pub substitute_regex: u8,
    #[serde(default, rename = "minDepth")]
    pub min_depth: Option<u32>,
    #[serde(default, rename = "maxDepth")]
    pub max_depth: Option<u32>,
    #[serde(flatten)]
    pub extra_fields: Map<String, Value>,
}

impl RegexScript {
    /// Whether this script should execute on the Prompt channel (before sending to LLM).
    pub fn applies_to_prompt(&self) -> bool {
        if self.disabled || self.find_regex.trim().is_empty() {
            return false;
        }
        self.prompt_only || !self.markdown_only
    }

    /// Whether this script should execute on the Display channel (UI rendering).
    pub fn applies_to_display(&self) -> bool {
        if self.disabled || self.find_regex.trim().is_empty() {
            return false;
        }
        self.markdown_only || !self.prompt_only
    }
}

/// Extracts `extensions.regex_scripts` embedded inside a Chat Completion Preset (if any).
pub fn extract_preset_regex_scripts(preset: &ChatCompletionPreset) -> Vec<RegexScript> {
    preset
        .extensions
        .get("regex_scripts")
        .and_then(|v| serde_json::from_value::<Vec<RegexScript>>(v.clone()).ok())
        .unwrap_or_default()
}

/// Extracts `data.extensions.regex_scripts` embedded inside a Character Card (if any).
pub fn extract_character_regex_scripts(card: &CharacterCard) -> Vec<RegexScript> {
    card.data
        .extensions
        .get("regex_scripts")
        .and_then(|v| serde_json::from_value::<Vec<RegexScript>>(v.clone()).ok())
        .unwrap_or_default()
}
