use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::error::AssetResult;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct PromptItem {
    pub identifier: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub enabled: Option<bool>,
    #[serde(default)]
    pub role: Option<String>,
    #[serde(default)]
    pub content: Option<String>,
    #[serde(default)]
    pub system_prompt: Option<bool>,
    #[serde(default)]
    pub marker: Option<bool>,
    #[serde(default)]
    pub injection_position: Option<u8>,
    #[serde(default)]
    pub injection_depth: Option<u32>,
    #[serde(default)]
    pub injection_order: Option<i32>,
    #[serde(default)]
    pub forbid_overrides: Option<bool>,
    #[serde(flatten)]
    pub extra_fields: Map<String, Value>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct PromptOrderEntry {
    pub identifier: String,
    #[serde(default)]
    pub enabled: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct PromptOrderGroup {
    pub character_id: i64,
    #[serde(default)]
    pub order: Vec<PromptOrderEntry>,
}

/// Resolved prompt entry after applying `prompt_order` ordering and `enabled` overrides.
#[derive(Debug, Clone)]
pub struct ResolvedPrompt {
    pub item: PromptItem,
    pub enabled: bool,
}

/// Full SillyTavern Chat Completion Preset JSON structure with lossless passthrough.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct ChatCompletionPreset {
    #[serde(default)]
    pub temperature: Option<f64>,
    #[serde(default)]
    pub top_p: Option<f64>,
    #[serde(default)]
    pub top_k: Option<i64>,
    #[serde(default)]
    pub top_a: Option<f64>,
    #[serde(default)]
    pub min_p: Option<f64>,
    #[serde(default)]
    pub frequency_penalty: Option<f64>,
    #[serde(default)]
    pub presence_penalty: Option<f64>,
    #[serde(default)]
    pub repetition_penalty: Option<f64>,
    #[serde(default)]
    pub seed: Option<i64>,
    #[serde(default)]
    pub openai_max_context: Option<u32>,
    #[serde(default)]
    pub openai_max_tokens: Option<u32>,
    #[serde(default)]
    pub stream_openai: Option<bool>,
    #[serde(default)]
    pub squash_system_messages: Option<bool>,
    #[serde(default)]
    pub use_sysprompt: Option<bool>,
    #[serde(default)]
    pub names_behavior: Option<i32>,
    #[serde(default)]
    pub continue_prefill: Option<bool>,
    #[serde(default)]
    pub media_inlining: Option<bool>,
    #[serde(default)]
    pub function_calling: Option<bool>,
    #[serde(default)]
    pub enable_web_search: Option<bool>,
    #[serde(default)]
    pub show_thoughts: Option<bool>,
    #[serde(default)]
    pub reasoning_effort: Option<String>,
    #[serde(default)]
    pub wi_format: Option<String>,
    #[serde(default)]
    pub scenario_format: Option<String>,
    #[serde(default)]
    pub personality_format: Option<String>,
    #[serde(default)]
    pub new_chat_prompt: Option<String>,
    #[serde(default)]
    pub continue_nudge_prompt: Option<String>,
    #[serde(default)]
    pub impersonation_prompt: Option<String>,
    #[serde(default)]
    pub assistant_prefill: Option<String>,
    #[serde(default)]
    pub prompts: Vec<PromptItem>,
    #[serde(default)]
    pub prompt_order: Vec<PromptOrderGroup>,
    #[serde(default)]
    pub extensions: Map<String, Value>,
    #[serde(flatten)]
    pub extra_fields: Map<String, Value>,
}

impl ChatCompletionPreset {
    pub fn from_json_str(raw: &str) -> AssetResult<Self> {
        Ok(serde_json::from_str(raw)?)
    }

    pub fn to_json_pretty(&self) -> AssetResult<String> {
        Ok(serde_json::to_string_pretty(self)?)
    }

    /// Resolves prompts in SillyTavern's effective `prompt_order` sequence.
    /// Preference order: explicit `character_id` -> `100001` (ST global default) -> `100000` (legacy) -> first group -> raw `prompts`.
    pub fn resolve_prompts(&self, character_id: Option<i64>) -> Vec<ResolvedPrompt> {
        let lookup: HashMap<&str, &PromptItem> = self
            .prompts
            .iter()
            .map(|p| (p.identifier.as_str(), p))
            .collect();

        let selected_group = character_id
            .and_then(|cid| self.prompt_order.iter().find(|g| g.character_id == cid))
            .or_else(|| self.prompt_order.iter().find(|g| g.character_id == 100001))
            .or_else(|| self.prompt_order.iter().find(|g| g.character_id == 100000))
            .or_else(|| self.prompt_order.first());

        if let Some(group) = selected_group {
            let mut out = Vec::with_capacity(group.order.len());
            for entry in &group.order {
                if let Some(item) = lookup.get(entry.identifier.as_str()) {
                    out.push(ResolvedPrompt {
                        item: (*item).clone(),
                        enabled: entry.enabled,
                    });
                }
            }
            out
        } else {
            self.prompts
                .iter()
                .map(|p| ResolvedPrompt {
                    enabled: p.enabled.unwrap_or(true),
                    item: p.clone(),
                })
                .collect()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preset_resolves_global_100001_prompt_order() {
        let raw = r#"{
            "temperature": 0.9,
            "openai_max_context": 32768,
            "openai_max_tokens": 2048,
            "prompts": [
                { "identifier": "main", "name": "Main", "role": "system", "content": "Be helpful", "enabled": true },
                { "identifier": "chatHistory", "name": "Chat History", "marker": true },
                { "identifier": "jailbreak", "name": "JB", "role": "system", "content": "Stay in character", "enabled": false }
            ],
            "prompt_order": [
                {
                    "character_id": 100001,
                    "order": [
                        { "identifier": "main", "enabled": true },
                        { "identifier": "chatHistory", "enabled": true },
                        { "identifier": "jailbreak", "enabled": true }
                    ]
                }
            ],
            "custom_top_field": "kept"
        }"#;

        let preset = ChatCompletionPreset::from_json_str(raw).expect("parse preset");
        let resolved = preset.resolve_prompts(None);
        assert_eq!(resolved.len(), 3);
        assert_eq!(resolved[2].item.identifier, "jailbreak");
        assert!(resolved[2].enabled);
        assert_eq!(
            preset.extra_fields.get("custom_top_field"),
            Some(&Value::String("kept".into()))
        );
    }
}
