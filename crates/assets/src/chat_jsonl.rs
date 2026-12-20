use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::error::{AssetError, AssetResult};

/// First line (line 0) of a SillyTavern `.jsonl` chat file.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct ChatHeader {
    #[serde(default)]
    pub user_name: String,
    #[serde(default)]
    pub character_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub create_date: Option<String>,
    #[serde(default)]
    pub chat_metadata: Map<String, Value>,
    #[serde(flatten)]
    pub extra_fields: Map<String, Value>,
}

/// Message line (lines 1..N) of a SillyTavern `.jsonl` chat file.
/// Preserves `extra`, `swipes`, `swipe_info`, AND arbitrary extension root fields
/// (such as `variables`, `hash_sheets`, `tableEditMatches`, `is_ejs_processed`).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct ChatMessageLine {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub is_user: bool,
    #[serde(default)]
    pub is_system: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub send_date: Option<Value>,
    #[serde(default)]
    pub mes: String,
    #[serde(default)]
    pub extra: Map<String, Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub swipes: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub swipe_id: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub swipe_info: Option<Vec<Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub force_avatar: Option<String>,
    #[serde(flatten)]
    pub extra_fields: Map<String, Value>,
}

impl ChatMessageLine {
    pub fn role_str(&self) -> &'static str {
        if self.is_system {
            "system"
        } else if self.is_user {
            "user"
        } else {
            "assistant"
        }
    }

    pub fn reasoning_text(&self) -> Option<String> {
        self.extra
            .get("reasoning")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
    }
}

/// Parsed SillyTavern `.jsonl` chat log.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ParsedChat {
    pub header: ChatHeader,
    pub messages: Vec<ChatMessageLine>,
}

/// Parses a SillyTavern `.jsonl` chat file into a lossless header + message list.
pub fn parse_chat_jsonl(raw: &str) -> AssetResult<ParsedChat> {
    let mut lines = raw.lines().map(str::trim).filter(|line| !line.is_empty());

    let Some(first_line) = lines.next() else {
        return Err(AssetError::InvalidFormat("empty chat JSONL file".into()));
    };

    let first_val: Value = serde_json::from_str(first_line)?;
    let mut messages = Vec::new();

    // SillyTavern line 0 is normally header (`chat_metadata`/`user_name`/`character_name` without `mes`).
    let header = if first_val.get("mes").is_none() {
        serde_json::from_value::<ChatHeader>(first_val)?
    } else {
        messages.push(serde_json::from_value::<ChatMessageLine>(first_val)?);
        ChatHeader::default()
    };

    for line in lines {
        let msg: ChatMessageLine = serde_json::from_str(line)?;
        messages.push(msg);
    }

    Ok(ParsedChat { header, messages })
}

/// Exports a `ParsedChat` back to standard SillyTavern `.jsonl` format.
pub fn export_chat_jsonl(chat: &ParsedChat) -> AssetResult<String> {
    let mut out = String::new();
    out.push_str(&serde_json::to_string(&chat.header)?);
    out.push('\n');
    for msg in &chat.messages {
        out.push_str(&serde_json::to_string(msg)?);
        out.push('\n');
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn chat_jsonl_roundtrip_preserves_extension_fields() {
        let raw = r#"{"user_name":"Player","character_name":"Alice","chat_metadata":{"sheets":[{"uid":"s1"}]}}
{"name":"Alice","is_user":false,"is_system":false,"mes":"Hello!","extra":{"reasoning":"thinking..."},"swipes":["Hello!","Hi there!"],"swipe_id":0,"variables":[{"hp":100}],"hash_sheets":[["a"]]}
{"name":"Player","is_user":true,"is_system":false,"mes":"Hey!","extra":{},"is_ejs_processed":[true]}"#;

        let parsed = parse_chat_jsonl(raw).expect("parse jsonl");
        assert_eq!(parsed.header.character_name, "Alice");
        assert_eq!(parsed.messages.len(), 2);
        assert_eq!(
            parsed.messages[0].extra_fields.get("variables"),
            Some(&json!([{"hp": 100}]))
        );
        assert_eq!(
            parsed.messages[0].reasoning_text().as_deref(),
            Some("thinking...")
        );

        let exported = export_chat_jsonl(&parsed).expect("export jsonl");
        let reparsed = parse_chat_jsonl(&exported).expect("reparse jsonl");
        assert_eq!(parsed, reparsed);
    }
}
