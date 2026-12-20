//! SillyTavern-compatible Prompt Manager, World Info / Lorebook trigger engine,
//! macro expansion, multi-engine token counting, and Itemized Prompt Inspector traces.
#![forbid(unsafe_code)]

pub mod assembler;
pub mod macros;
pub mod tokenizer;
pub mod worldinfo;

pub use assembler::{
    AssembledPrompt, AuthorNoteConfig, ChatTurnInput, PromptAssemblyInput, PromptMessage,
    PromptRole, PromptSectionTrace, assemble_chat_prompt,
};
pub use macros::{MacroContext, expand_macros};
pub use tokenizer::{TokenizerKind, count_tokens};
pub use worldinfo::{
    DepthInjection, TriggeredEntryTrace, WorldInfoConfig, WorldInfoEvaluation, evaluate_worldbooks,
};
