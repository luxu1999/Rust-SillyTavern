//! SillyTavern-compatible Prompt Manager, World Info / Lorebook trigger engine,
//! macro expansion, Prompt-channel regex (`fancy-regex`), multi-engine token counting,
//! and Itemized Prompt Inspector traces.
#![forbid(unsafe_code)]

pub mod assembler;
pub mod macros;
pub mod regex_engine;
pub mod tokenizer;
pub mod worldinfo;

pub use assembler::{
    AssembledPrompt, AuthorNoteConfig, ChatTurnInput, ContextBreakdown, ImageAttachment,
    PromptAssemblyInput, PromptMessage, PromptRole, PromptSectionTrace, assemble_chat_prompt,
};
pub use macros::{MacroContext, expand_macros};
pub use regex_engine::{apply_prompt_regex_scripts, run_single_regex};
pub use tokenizer::{TokenBreakdown, TokenizerKind, count_tokens, tokenize_with_slices};
pub use worldinfo::{
    DepthInjection, TriggeredEntryTrace, WorldInfoConfig, WorldInfoEvaluation, evaluate_worldbooks,
};
