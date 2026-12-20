use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct PersonaRecord {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub avatar_file: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub is_default: bool,
    #[serde(default)]
    pub position: u8,
    #[serde(default)]
    pub depth: u32,
    #[serde(default)]
    pub role: u8,
    #[serde(default)]
    pub lorebook_id: Option<String>,
    #[serde(flatten)]
    pub extra_fields: Map<String, Value>,
}
