use std::collections::BTreeMap;

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value};

use crate::error::AssetResult;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum WorldbookPosition {
    #[default]
    BeforeChar = 0,
    AfterChar = 1,
    BeforeAuthorNote = 2,
    AfterAuthorNote = 3,
    AtDepth = 4,
    BeforeExamples = 5,
    AfterExamples = 6,
    Outlet = 7,
}

impl WorldbookPosition {
    pub fn from_u8(val: u8) -> Self {
        match val {
            0 => Self::BeforeChar,
            1 => Self::AfterChar,
            2 => Self::BeforeAuthorNote,
            3 => Self::AfterAuthorNote,
            4 => Self::AtDepth,
            5 => Self::BeforeExamples,
            6 => Self::AfterExamples,
            7 => Self::Outlet,
            _ => Self::BeforeChar,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum SelectiveLogic {
    #[default]
    AndAny = 0,
    NotAll = 1,
    NotAny = 2,
    AndAll = 3,
}

impl SelectiveLogic {
    pub fn from_u8(val: u8) -> Self {
        match val {
            0 => Self::AndAny,
            1 => Self::NotAll,
            2 => Self::NotAny,
            3 => Self::AndAll,
            _ => Self::AndAny,
        }
    }
}

fn default_true() -> bool {
    true
}

fn default_order() -> i32 {
    100
}

fn default_depth() -> u32 {
    4
}

fn default_probability() -> u32 {
    100
}

fn default_group_weight() -> u32 {
    100
}

/// A single SillyTavern World Info / Lorebook entry with lossless passthrough fields.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct WorldbookEntry {
    #[serde(default)]
    pub uid: i64,
    #[serde(default)]
    pub key: Vec<String>,
    #[serde(default)]
    pub keysecondary: Vec<String>,
    #[serde(default)]
    pub comment: String,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub constant: bool,
    #[serde(default)]
    pub vectorized: bool,
    #[serde(default = "default_true")]
    pub selective: bool,
    #[serde(default, rename = "selectiveLogic")]
    pub selective_logic: u8,
    #[serde(default = "default_order")]
    pub order: i32,
    #[serde(default)]
    pub position: u8,
    #[serde(default)]
    pub disable: bool,
    #[serde(default, rename = "ignoreBudget")]
    pub ignore_budget: bool,
    #[serde(default, rename = "excludeRecursion")]
    pub exclude_recursion: bool,
    #[serde(default, rename = "preventRecursion")]
    pub prevent_recursion: bool,
    #[serde(default = "default_probability")]
    pub probability: u32,
    #[serde(default = "default_true", rename = "useProbability")]
    pub use_probability: bool,
    #[serde(default = "default_depth")]
    pub depth: u32,
    #[serde(default)]
    pub role: Option<u8>,
    #[serde(default, rename = "scanDepth")]
    pub scan_depth: Option<u32>,
    #[serde(default, rename = "caseSensitive")]
    pub case_sensitive: Option<bool>,
    #[serde(default, rename = "matchWholeWords")]
    pub match_whole_words: Option<bool>,
    #[serde(default)]
    pub group: String,
    #[serde(default = "default_group_weight", rename = "groupWeight")]
    pub group_weight: u32,
    #[serde(default)]
    pub sticky: Option<u32>,
    #[serde(default)]
    pub cooldown: Option<u32>,
    #[serde(default)]
    pub delay: Option<u32>,
    #[serde(default, rename = "displayIndex")]
    pub display_index: Option<i64>,
    #[serde(flatten)]
    pub extra_fields: Map<String, Value>,
}

impl WorldbookEntry {
    pub fn position_enum(&self) -> WorldbookPosition {
        WorldbookPosition::from_u8(self.position)
    }

    pub fn selective_logic_enum(&self) -> SelectiveLogic {
        SelectiveLogic::from_u8(self.selective_logic)
    }
}

/// Accepts BOTH SillyTavern JSON object map `{"0": {...}}` and CharacterBook array `[{...}]`.
fn deserialize_entries<'de, D>(
    deserializer: D,
) -> Result<BTreeMap<String, WorldbookEntry>, D::Error>
where
    D: Deserializer<'de>,
{
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum EntriesRepr {
        Map(BTreeMap<String, WorldbookEntry>),
        Array(Vec<WorldbookEntry>),
    }

    match EntriesRepr::deserialize(deserializer)? {
        EntriesRepr::Map(map) => Ok(map),
        EntriesRepr::Array(vec) => {
            let mut map = BTreeMap::new();
            for (idx, mut entry) in vec.into_iter().enumerate() {
                if entry.uid == 0 && idx > 0 {
                    entry.uid = idx as i64;
                }
                map.insert(entry.uid.to_string(), entry);
            }
            Ok(map)
        }
    }
}

/// Full SillyTavern World Info JSON document.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Worldbook {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub scan_depth: Option<u32>,
    #[serde(default)]
    pub token_budget: Option<u32>,
    #[serde(default)]
    pub recursive_scanning: Option<bool>,
    #[serde(default)]
    pub extensions: Map<String, Value>,
    #[serde(default, deserialize_with = "deserialize_entries")]
    pub entries: BTreeMap<String, WorldbookEntry>,
    #[serde(flatten)]
    pub extra_fields: Map<String, Value>,
}

impl Worldbook {
    pub fn from_json_str(raw: &str) -> AssetResult<Self> {
        Ok(serde_json::from_str(raw)?)
    }

    pub fn to_json_pretty(&self) -> AssetResult<String> {
        Ok(serde_json::to_string_pretty(self)?)
    }

    /// Returns entries sorted deterministically by `(order, uid)`.
    pub fn sorted_entries(&self) -> Vec<&WorldbookEntry> {
        let mut list: Vec<&WorldbookEntry> = self.entries.values().collect();
        list.sort_by_key(|e| (e.order, e.uid));
        list
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn worldbook_accepts_both_map_and_array_and_preserves_extra() {
        let map_json = r#"{
            "name": "Test Lore",
            "entries": {
                "0": {
                    "uid": 0,
                    "key": ["Mondstadt"],
                    "content": "City of Freedom",
                    "constant": true,
                    "order": 50,
                    "customFlag": "keep-me"
                }
            },
            "topLevelExtra": 123
        }"#;

        let wb = Worldbook::from_json_str(map_json).expect("parse map wb");
        assert_eq!(wb.entries.len(), 1);
        assert_eq!(
            wb.entries.get("0").unwrap().extra_fields.get("customFlag"),
            Some(&Value::String("keep-me".into()))
        );
        assert_eq!(
            wb.extra_fields.get("topLevelExtra"),
            Some(&serde_json::json!(123))
        );

        let array_json = r#"{ "entries": [{ "uid": 7, "key": ["A"], "content": "B" }] }"#;
        let wb2 = Worldbook::from_json_str(array_json).expect("parse array wb");
        assert!(wb2.entries.contains_key("7"));
    }
}
