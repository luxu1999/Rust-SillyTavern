//! Lossless SillyTavern asset parsers & exporters (character cards v1/v2/v3, PNG chunks & thumbnails,
//! worldbooks, Chat Completion presets, regex scripts, themes, JSONL chat logs, personas).
#![forbid(unsafe_code)]

pub mod character;
pub mod charx;
pub mod chat_jsonl;
pub mod error;
pub mod persona;
pub mod png_chunks;
pub mod preset;
pub mod regex_script;
pub mod theme;
pub mod worldbook;

pub use character::{CharacterCard, CharacterData, CharacterSpec};
pub use charx::{CharxAssetFile, ParsedCharx, export_charx_bytes, is_zip_bytes, parse_charx_bytes};
pub use chat_jsonl::{
    ChatHeader, ChatMessageLine, ParsedChat, export_chat_jsonl, parse_chat_jsonl,
};
pub use error::{AssetError, AssetResult};
pub use persona::PersonaRecord;
pub use preset::{
    ChatCompletionPreset, PromptItem, PromptOrderEntry, PromptOrderGroup, ResolvedPrompt,
};
pub use regex_script::{
    RegexScript, extract_character_regex_scripts, extract_preset_regex_scripts,
    placement as regex_placement, substitute_mode as regex_substitute_mode,
};
pub use theme::ThemePreset;
pub use worldbook::{SelectiveLogic, Worldbook, WorldbookEntry, WorldbookPosition};
