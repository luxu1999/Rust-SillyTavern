use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use crate::error::{AssetError, AssetResult};
use crate::png_chunks::{find_text_chunk, read_png_chunks, rewrite_png_text_chunks};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CharacterSpec {
    V1,
    V2,
    V3,
}

impl CharacterSpec {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::V1 => "v1",
            Self::V2 => "v2",
            Self::V3 => "v3",
        }
    }
}

/// Core SillyTavern character card payload (`data` block in v2/v3, or root fields in v1).
/// Preserves all unknown fields via `#[serde(flatten)]` (ADR-02).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct CharacterData {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub personality: String,
    #[serde(default)]
    pub scenario: String,
    #[serde(default)]
    pub first_mes: String,
    #[serde(default)]
    pub mes_example: String,
    #[serde(default)]
    pub creator_notes: String,
    #[serde(default)]
    pub system_prompt: String,
    #[serde(default)]
    pub post_history_instructions: String,
    #[serde(default)]
    pub alternate_greetings: Vec<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub creator: String,
    #[serde(default)]
    pub character_version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub character_book: Option<Value>,
    #[serde(default)]
    pub extensions: Map<String, Value>,
    #[serde(flatten)]
    pub extra_fields: Map<String, Value>,
}

/// Full SillyTavern Character Card envelope supporting v1, v2, and v3 losslessly.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CharacterCard {
    #[serde(default = "default_spec")]
    pub spec: String,
    #[serde(default = "default_spec_version")]
    pub spec_version: String,
    pub data: CharacterData,
    #[serde(flatten)]
    pub extra_root_fields: Map<String, Value>,
}

fn default_spec() -> String {
    "chara_card_v2".to_string()
}

fn default_spec_version() -> String {
    "2.0".to_string()
}

impl CharacterCard {
    pub fn new_v2(name: impl Into<String>) -> Self {
        Self {
            spec: "chara_card_v2".to_string(),
            spec_version: "2.0".to_string(),
            data: CharacterData {
                name: name.into(),
                ..Default::default()
            },
            extra_root_fields: Map::new(),
        }
    }

    pub fn detected_spec(&self) -> CharacterSpec {
        if self.spec.eq_ignore_ascii_case("chara_card_v3") || self.spec_version.starts_with('3') {
            CharacterSpec::V3
        } else if self.spec.eq_ignore_ascii_case("chara_card_v2")
            || self.spec_version.starts_with('2')
        {
            CharacterSpec::V2
        } else {
            CharacterSpec::V1
        }
    }

    /// Parses a SillyTavern character card from JSON bytes (supports v1 flat, v2, and v3).
    pub fn from_json_bytes(bytes: &[u8]) -> AssetResult<Self> {
        let value: Value = serde_json::from_slice(bytes)?;
        Self::from_json_value(value)
    }

    pub fn from_json_value(value: Value) -> AssetResult<Self> {
        let obj = value.as_object().ok_or_else(|| {
            AssetError::InvalidFormat("character card root must be JSON object".into())
        })?;

        // v2 or v3 envelope has a `data` object
        if obj.get("data").and_then(Value::as_object).is_some() {
            let mut card: CharacterCard = serde_json::from_value(value)?;
            if card.spec.is_empty() {
                card.spec = "chara_card_v2".to_string();
                card.spec_version = "2.0".to_string();
            }
            return Ok(card);
        }

        // Legacy v1 flat format: upgrade cleanly into v2 envelope while keeping all fields
        let data: CharacterData = serde_json::from_value(value)?;
        Ok(Self {
            spec: "chara_card_v2".to_string(),
            spec_version: "2.0".to_string(),
            data,
            extra_root_fields: Map::new(),
        })
    }

    /// Parses a SillyTavern character card embedded inside PNG `ccv3` or `chara` chunks.
    pub fn from_png_bytes(png_bytes: &[u8]) -> AssetResult<Self> {
        let chunks = read_png_chunks(png_bytes)?;
        let encoded = find_text_chunk(&chunks, "ccv3")
            .or_else(|| find_text_chunk(&chunks, "chara"))
            .ok_or(AssetError::MissingCharacterChunk)?;

        let cleaned: String = encoded.chars().filter(|c| !c.is_whitespace()).collect();
        let decoded = decode_base64_lenient(&cleaned)?;
        Self::from_json_bytes(&decoded)
    }

    /// Serializes the card to canonical JSON string (with v1 mirror fields on root for maximum ST compatibility).
    pub fn to_json_value_compat(&self) -> AssetResult<Value> {
        let mut val = serde_json::to_value(self)?;
        if let Some(root) = val.as_object_mut() {
            // SillyTavern mirrors top-level v1 fields alongside `data` so older tools still read the card.
            root.entry("name").or_insert_with(|| json!(self.data.name));
            root.entry("description")
                .or_insert_with(|| json!(self.data.description));
            root.entry("personality")
                .or_insert_with(|| json!(self.data.personality));
            root.entry("scenario")
                .or_insert_with(|| json!(self.data.scenario));
            root.entry("first_mes")
                .or_insert_with(|| json!(self.data.first_mes));
            root.entry("mes_example")
                .or_insert_with(|| json!(self.data.mes_example));
        }
        Ok(val)
    }

    /// Embeds this character card into `base_png_bytes` (`chara` chunk + `ccv3` chunk if v3).
    pub fn to_png_bytes(&self, base_png_bytes: &[u8]) -> AssetResult<Vec<u8>> {
        let json_str = serde_json::to_string(&self.to_json_value_compat()?)?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(json_str.as_bytes());
        let is_v3 = self.detected_spec() == CharacterSpec::V3;

        if is_v3 {
            rewrite_png_text_chunks(
                base_png_bytes,
                &["chara", "ccv3"],
                &[("chara", &b64), ("ccv3", &b64)],
            )
        } else {
            rewrite_png_text_chunks(base_png_bytes, &["chara", "ccv3"], &[("chara", &b64)])
        }
    }
}

fn decode_base64_lenient(input: &str) -> AssetResult<Vec<u8>> {
    if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(input) {
        return Ok(bytes);
    }
    Ok(base64::engine::general_purpose::STANDARD_NO_PAD.decode(input.trim_end_matches('='))?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::png_chunks::generate_placeholder_png;

    #[test]
    fn png_roundtrip_preserves_unknown_extension_fields() {
        let mut card = CharacterCard::new_v2("Seraphina");
        card.data.description = "A wandering mage".into();
        card.data.first_mes = "Hello traveler!".into();
        card.data.tags = vec!["fantasy".into(), "mage".into()];
        card.data.extensions.insert(
            "regex_scripts".into(),
            json!([{ "id": "rx1", "findRegex": "/foo/g" }]),
        );
        card.data.extensions.insert(
            "tavern_helper".into(),
            json!({ "scripts": [{ "name": "status_bar" }] }),
        );
        card.data
            .extra_fields
            .insert("custom_vendor_flag".into(), json!(42));

        let base_png = generate_placeholder_png(64).expect("placeholder png");
        let embedded = card.to_png_bytes(&base_png).expect("embed card in png");
        let parsed = CharacterCard::from_png_bytes(&embedded).expect("parse card from png");

        assert_eq!(parsed.data.name, "Seraphina");
        assert_eq!(parsed.data.tags, vec!["fantasy", "mage"]);
        assert_eq!(
            parsed.data.extensions.get("regex_scripts"),
            card.data.extensions.get("regex_scripts")
        );
        assert_eq!(
            parsed.data.extensions.get("tavern_helper"),
            card.data.extensions.get("tavern_helper")
        );
        assert_eq!(
            parsed.data.extra_fields.get("custom_vendor_flag"),
            Some(&json!(42))
        );
    }
}
