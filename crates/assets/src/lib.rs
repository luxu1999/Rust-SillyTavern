//! Lossless SillyTavern asset parsers & exporters (character cards v1/v2/v3, PNG chunks & thumbnails,
//! worldbooks, Chat Completion presets, JSONL chat logs, personas).
#![forbid(unsafe_code)]

pub mod character;
pub mod chat_jsonl;
pub mod error;
pub mod persona;
pub mod png_chunks;
pub mod preset;
pub mod worldbook;

pub use character::{CharacterCard, CharacterData, CharacterSpec};
pub use chat_jsonl::{
    ChatHeader, ChatMessageLine, ParsedChat, export_chat_jsonl, parse_chat_jsonl,
};
pub use error::{AssetError, AssetResult};
pub use persona::PersonaRecord;
pub use preset::{
    ChatCompletionPreset, PromptItem, PromptOrderEntry, PromptOrderGroup, ResolvedPrompt,
};
pub use worldbook::{SelectiveLogic, Worldbook, WorldbookEntry, WorldbookPosition};
