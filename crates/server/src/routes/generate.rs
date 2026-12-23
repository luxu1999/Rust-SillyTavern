use std::collections::HashMap;
use std::convert::Infallible;

use axum::Json;
use axum::extract::State;
use axum::response::sse::{Event, KeepAlive, Sse};
use futures_util::Stream;
use http::StatusCode;
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::sync::{mpsc, watch};
use tokio_stream::wrappers::ReceiverStream;

use rst_assets::{
    ChatCompletionPreset, RegexScript, Worldbook, extract_character_regex_scripts,
    extract_preset_regex_scripts,
};
use rst_llm::{
    ConnectionTestResult, LlmChunk, LlmRequestConfig, ModelInfo, ProviderKind, TokenLogprob,
    ToolCallEvent, list_models as llm_list_models, stream_chat_completion,
    test_connection as llm_test_connection,
};
use rst_prompt::{
    AssembledPrompt, AuthorNoteConfig, ChatTurnInput, ImageAttachment, MacroContext,
    PromptAssemblyInput, PromptMessage, PromptRole, TokenizerKind, assemble_chat_prompt,
};
use rst_storage::{StoredMessage, embed_text_local, flatten_vars_to_strings};

use crate::AppState;
use crate::routes::{ApiResult, api_err, internal_err};

#[derive(Debug, Clone, Deserialize)]
pub struct ExtensionPromptInjection {
    pub key: String,
    pub value: String,
    /// Official SillyTavern `extension_prompt_types`:
    /// `-1` = NONE, `0` = IN_PROMPT (after initial system prompts), `1` = IN_CHAT (at depth), `2` = BEFORE_PROMPT (top).
    #[serde(default)]
    pub position: Option<i32>,
    #[serde(default)]
    pub depth: u32,
    #[serde(default)]
    pub role: Option<u8>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TextAttachmentInput {
    pub name: String,
    pub content: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RagQueryConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub collections: Vec<String>,
    #[serde(default = "default_rag_top_k")]
    pub top_k: usize,
    #[serde(default = "default_rag_min_score")]
    pub min_score: f32,
    #[serde(default = "default_rag_depth")]
    pub depth: u32,
}

fn default_rag_top_k() -> usize {
    4
}
fn default_rag_min_score() -> f32 {
    0.15
}
fn default_rag_depth() -> u32 {
    2
}

#[derive(Debug, Clone, Deserialize)]
pub struct PromptRequestParams {
    pub chat_id: String,
    #[serde(default)]
    pub preset_id: Option<String>,
    #[serde(default)]
    pub character_id: Option<String>,
    #[serde(default)]
    pub group_id: Option<String>,
    #[serde(default)]
    pub speaker_character_id: Option<String>,
    #[serde(default)]
    pub persona_id: Option<String>,
    #[serde(default)]
    pub worldbook_ids: Vec<String>,
    #[serde(default)]
    pub author_note: Option<AuthorNoteConfig>,
    #[serde(default)]
    pub extension_prompts: Vec<ExtensionPromptInjection>,
    #[serde(default)]
    pub extra_macros: HashMap<String, String>,
    #[serde(default)]
    pub image_attachments: Vec<ImageAttachment>,
    #[serde(default)]
    pub text_attachments: Vec<TextAttachmentInput>,
    #[serde(default)]
    pub rag: Option<RagQueryConfig>,
    #[serde(default)]
    pub tokenizer: TokenizerKind,
    /// Generation mode: `normal` | `regenerate` | `continue` | `impersonate`
    #[serde(default = "default_mode")]
    pub mode: String,
}

fn default_mode() -> String {
    "normal".to_string()
}

#[derive(Debug, Clone, Deserialize)]
pub struct LlmConnectionInput {
    pub provider: ProviderKind,
    #[serde(default)]
    pub base_url: String,
    /// Secret key ID inside `SecretsStore` (e.g. `openai_api_key`, `anthropic_api_key`, `gemini_api_key`)
    #[serde(default)]
    pub secret_id: Option<String>,
    /// Optional inline override for quick test before saving
    #[serde(default)]
    pub api_key_override: Option<String>,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub temperature: Option<f64>,
    #[serde(default)]
    pub top_p: Option<f64>,
    #[serde(default)]
    pub top_k: Option<i64>,
    #[serde(default)]
    pub min_p: Option<f64>,
    #[serde(default)]
    pub repetition_penalty: Option<f64>,
    #[serde(default)]
    pub max_tokens: Option<u32>,
    #[serde(default)]
    pub presence_penalty: Option<f64>,
    #[serde(default)]
    pub frequency_penalty: Option<f64>,
    #[serde(default)]
    pub seed: Option<i64>,
    #[serde(default)]
    pub cfg_scale: Option<f64>,
    #[serde(default)]
    pub logit_bias: HashMap<String, f64>,
    #[serde(default)]
    pub logprobs: bool,
    #[serde(default)]
    pub top_logprobs: Option<u8>,
    #[serde(default)]
    pub tools: Vec<Value>,
    #[serde(default)]
    pub custom_headers: HashMap<String, String>,
    #[serde(default)]
    pub prompt_caching: bool,
    #[serde(default)]
    pub stop_sequences: Vec<String>,
    #[serde(default)]
    pub stream: Option<bool>,
    #[serde(default)]
    pub show_thoughts: Option<bool>,
    #[serde(default)]
    pub reasoning_effort: Option<String>,
    #[serde(default = "default_true")]
    pub auto_parse_think_tags: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize)]
pub struct GeneratePayload {
    #[serde(flatten)]
    pub prompt: PromptRequestParams,
    pub llm: LlmConnectionInput,
}

pub fn resolve_llm_config_public(state: &AppState, input: &LlmConnectionInput) -> LlmRequestConfig {
    resolve_llm_config(state, input, &ChatCompletionPreset::default())
}

fn resolve_llm_config(
    state: &AppState,
    input: &LlmConnectionInput,
    preset: &ChatCompletionPreset,
) -> LlmRequestConfig {
    let default_secret_id = match input.provider {
        ProviderKind::OpenAiCompatible | ProviderKind::TextCompletion => "openai_api_key",
        ProviderKind::Anthropic => "anthropic_api_key",
        ProviderKind::GoogleGemini => "gemini_api_key",
        ProviderKind::NovelAi => "novelai_api_key",
        ProviderKind::AiHorde => "horde_api_key",
    };
    let secret_id = input.secret_id.as_deref().unwrap_or(default_secret_id);
    let api_key = input
        .api_key_override
        .clone()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| state.secrets.get(secret_id))
        .unwrap_or_default();

    LlmRequestConfig {
        provider: input.provider,
        base_url: input.base_url.clone(),
        api_key,
        model: input.model.clone(),
        temperature: input.temperature.or(preset.temperature),
        top_p: input.top_p.or(preset.top_p),
        top_k: input.top_k.or(preset.top_k),
        top_a: preset.top_a,
        min_p: input.min_p.or(preset.min_p),
        repetition_penalty: input.repetition_penalty.or(preset.repetition_penalty),
        max_tokens: input.max_tokens.or(preset.openai_max_tokens).or(Some(1024)),
        presence_penalty: input.presence_penalty.or(preset.presence_penalty),
        frequency_penalty: input.frequency_penalty.or(preset.frequency_penalty),
        seed: input.seed.or(preset.seed.filter(|s| *s >= 0)),
        cfg_scale: input.cfg_scale,
        logit_bias: input.logit_bias.clone(),
        logprobs: input.logprobs,
        top_logprobs: input.top_logprobs,
        tools: input.tools.clone(),
        custom_headers: input.custom_headers.clone(),
        prompt_caching: input.prompt_caching,
        stop_sequences: input.stop_sequences.clone(),
        stream: input.stream.or(preset.stream_openai).unwrap_or(true),
        show_thoughts: input.show_thoughts.or(preset.show_thoughts).unwrap_or(true),
        reasoning_effort: input
            .reasoning_effort
            .clone()
            .or_else(|| preset.reasoning_effort.clone()),
        auto_parse_think_tags: input.auto_parse_think_tags,
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum ResolvedGenerationAction {
    /// Append a brand-new assistant floor at the end of chat.
    AppendNew,
    /// In-place swipe (regenerate) on the physical tail assistant floor (`target_id`).
    RegenerateSwipe {
        target_id: i64,
        target_index: usize,
        existing_swipes: usize,
    },
    /// In-place continuation appended to the physical tail assistant floor (`target_id`).
    ContinueAppend {
        target_id: i64,
        target_index: usize,
        existing_content: String,
        existing_reasoning: Option<String>,
    },
    /// User ghostwriting streamed straight into the composer input box (never persisted to chat).
    Impersonate,
}

impl ResolvedGenerationAction {
    fn as_wire_str(&self) -> &'static str {
        match self {
            Self::AppendNew => "append",
            Self::RegenerateSwipe { .. } => "regenerate_swipe",
            Self::ContinueAppend { .. } => "continue_append",
            Self::Impersonate => "impersonate",
        }
    }

    fn target_message_id(&self) -> Option<i64> {
        match self {
            Self::RegenerateSwipe { target_id, .. } | Self::ContinueAppend { target_id, .. } => {
                Some(*target_id)
            }
            Self::AppendNew | Self::Impersonate => None,
        }
    }

    fn target_message_index(&self) -> Option<usize> {
        match self {
            Self::RegenerateSwipe { target_index, .. }
            | Self::ContinueAppend { target_index, .. } => Some(*target_index),
            Self::AppendNew | Self::Impersonate => None,
        }
    }

    fn target_swipe_index(&self) -> Option<usize> {
        match self {
            Self::RegenerateSwipe {
                existing_swipes, ..
            } => Some(*existing_swipes),
            _ => None,
        }
    }
}

/// Strictly resolves generation behavior from the physical tail message (`messages.last()`)
/// so we never jump across a user turn to overwrite an earlier assistant message or greeting `#0`.
fn resolve_generation_action(
    mode: &str,
    messages: &[StoredMessage],
) -> Result<ResolvedGenerationAction, String> {
    match mode {
        "impersonate" => Ok(ResolvedGenerationAction::Impersonate),
        "regenerate" => {
            let Some(tail) = messages.last() else {
                return Ok(ResolvedGenerationAction::AppendNew);
            };
            if tail.role != "assistant" {
                // Tail is a user (or system) message — e.g. right after deleting the last AI floor:
                // generate a brand-new assistant floor below it instead of mutating an earlier floor.
                return Ok(ResolvedGenerationAction::AppendNew);
            }
            if messages.len() == 1 {
                // Pristine greeting-only chat (`#0`): forbid overwriting opening greeting.
                return Err(
                    "当前仅包含开场白 (#0)，已禁止覆盖开场白；如有多条备选开场白请点击 < / > 切换，或先发送消息后再重新生成。"
                        .to_string(),
                );
            }
            Ok(ResolvedGenerationAction::RegenerateSwipe {
                target_id: tail.id,
                target_index: messages.len() - 1,
                existing_swipes: tail.swipes.len().max(1),
            })
        }
        "continue" => {
            let Some(tail) = messages.last() else {
                return Ok(ResolvedGenerationAction::AppendNew);
            };
            if tail.role != "assistant" {
                // Tail is a user (or system) message (e.g. user deleted an unsatisfactory AI reply
                // and clicked Continue): generate a brand-new assistant reply floor cleanly.
                return Ok(ResolvedGenerationAction::AppendNew);
            }
            Ok(ResolvedGenerationAction::ContinueAppend {
                target_id: tail.id,
                target_index: messages.len() - 1,
                existing_content: tail.content.clone(),
                existing_reasoning: tail.reasoning.clone(),
            })
        }
        _ => Ok(ResolvedGenerationAction::AppendNew),
    }
}

struct PreparedPromptBundle {
    assembled: AssembledPrompt,
    preset: ChatCompletionPreset,
    char_name: String,
    user_name: String,
    action: ResolvedGenerationAction,
}

fn build_prompt_bundle(
    state: &AppState,
    params: &PromptRequestParams,
) -> Result<PreparedPromptBundle, String> {
    let chat = state
        .storage
        .get_chat(&params.chat_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("chat {} not found", params.chat_id))?;

    let preset = if let Some(ref pid) = params.preset_id {
        state
            .storage
            .get_preset(pid)
            .map_err(|e| e.to_string())?
            .map(|p| p.preset)
            .unwrap_or_else(default_chat_preset)
    } else {
        default_chat_preset()
    };

    // Resolve active character — supports Group Chat speaker selection (Manual / Natural Mention / Round-Robin)
    let mut effective_char_id = params.character_id.clone().or(chat.character_id.clone());
    let mut group_context_note: Option<String> = None;

    let resolved_group_id = params.group_id.clone().or_else(|| {
        chat.header
            .chat_metadata
            .get("group_id")
            .and_then(serde_json::Value::as_str)
            .map(ToString::to_string)
    });

    if let Some(ref gid) = resolved_group_id
        && let Ok(Some(group)) = state.storage.get_group(gid)
    {
        let active_members: Vec<rst_storage::StoredCharacter> = group
            .members
            .iter()
            .filter(|mid| !group.muted.contains(mid))
            .filter_map(|mid| state.storage.get_character(mid).ok().flatten())
            .collect();

        if !active_members.is_empty() {
            let last_msg_text = chat
                .messages
                .last()
                .map(|m| m.content.to_lowercase())
                .unwrap_or_default();
            let last_speaker_name = chat
                .messages
                .iter()
                .rev()
                .find(|m| m.role == "assistant")
                .map(|m| m.name.as_str())
                .unwrap_or("");

            let chosen = params
                .speaker_character_id
                .as_ref()
                .and_then(|sid| active_members.iter().find(|m| &m.id == sid))
                .or_else(|| {
                    // Strategy 0: Natural Order — prefer character mentioned in latest message
                    if group.activation_strategy == 0 {
                        active_members
                            .iter()
                            .find(|m| last_msg_text.contains(&m.name.to_lowercase()))
                    } else {
                        None
                    }
                })
                .or_else(|| {
                    // Round-robin fallback avoiding immediate self-response unless allowed
                    if let Some(pos) = active_members
                        .iter()
                        .position(|m| m.name == last_speaker_name)
                    {
                        if group.allow_self_responses {
                            Some(&active_members[pos])
                        } else {
                            Some(&active_members[(pos + 1) % active_members.len()])
                        }
                    } else {
                        active_members.first()
                    }
                })
                .unwrap_or(&active_members[0]);

            effective_char_id = Some(chosen.id.clone());

            let roster = active_members
                .iter()
                .map(|m| format!("- {}: {}", m.name, m.card.data.personality))
                .collect::<Vec<_>>()
                .join("\n");
            group_context_note = Some(format!(
                "[Group Chat: {}]\nActive participants:\n{}\nReply strictly as {}.",
                group.name, roster, chosen.name
            ));
        }
    }

    let character = match effective_char_id {
        Some(ref cid) => state
            .storage
            .get_character(cid)
            .map_err(|e| e.to_string())?
            .map(|c| c.card),
        None => None,
    };

    let personas = state.storage.list_personas().map_err(|e| e.to_string())?;
    let persona = params
        .persona_id
        .as_ref()
        .and_then(|pid| personas.iter().find(|p| &p.id == pid))
        .or_else(|| personas.iter().find(|p| p.is_default))
        .cloned();

    // Resolve active worldbooks in official SillyTavern precedence with strict deduplication:
    // 1. Global active worldbooks
    // 2. Character primary bound worldbook (`extensions.world`) & auxiliary (`extensions.extra_worlds`)
    // 3. Chat-specific bound worldbook (`chat_metadata.world_info`)
    // 4. Persona bound worldbook (`persona.lorebook_id`)
    // 5. Embedded `character_book` (skipped if disabled or already loaded by name from external library)
    let mut owned_wbs: Vec<(String, Worldbook)> = Vec::new();
    let mut seen_wb_ids: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut seen_wb_names: std::collections::HashSet<String> = std::collections::HashSet::new();

    let push_stored_wb = |wb: rst_storage::StoredWorldbook,
                          owned: &mut Vec<(String, Worldbook)>,
                          ids: &mut std::collections::HashSet<String>,
                          names: &mut std::collections::HashSet<String>| {
        if ids.insert(wb.id.clone()) {
            let norm = wb.name.trim().to_ascii_lowercase();
            if !norm.is_empty() {
                names.insert(norm);
            }
            let inner_norm = wb.worldbook.name.trim().to_ascii_lowercase();
            if !inner_norm.is_empty() {
                names.insert(inner_norm);
            }
            owned.push((wb.name, wb.worldbook));
        }
    };

    let resolve_wb_ref = |wb_ref: &str,
                          owned: &mut Vec<(String, Worldbook)>,
                          ids: &mut std::collections::HashSet<String>,
                          names: &mut std::collections::HashSet<String>|
     -> Result<(), String> {
        let trimmed = wb_ref.trim();
        if trimmed.is_empty() {
            return Ok(());
        }
        if let Some(wb) = state
            .storage
            .get_worldbook(trimmed)
            .map_err(|e| e.to_string())?
        {
            push_stored_wb(wb, owned, ids, names);
            return Ok(());
        }
        if let Some(wb) = state
            .storage
            .get_worldbook_by_name(trimmed)
            .map_err(|e| e.to_string())?
        {
            push_stored_wb(wb, owned, ids, names);
        }
        Ok(())
    };

    for wb_id in &params.worldbook_ids {
        resolve_wb_ref(wb_id, &mut owned_wbs, &mut seen_wb_ids, &mut seen_wb_names)?;
    }

    if let Some(ref card) = character {
        if let Some(primary) = card
            .data
            .extensions
            .get("world")
            .and_then(serde_json::Value::as_str)
        {
            resolve_wb_ref(
                primary,
                &mut owned_wbs,
                &mut seen_wb_ids,
                &mut seen_wb_names,
            )?;
        }
        if let Some(extras) = card
            .data
            .extensions
            .get("extra_worlds")
            .and_then(serde_json::Value::as_array)
        {
            for item in extras {
                if let Some(name) = item.as_str() {
                    resolve_wb_ref(name, &mut owned_wbs, &mut seen_wb_ids, &mut seen_wb_names)?;
                }
            }
        }
    }

    if let Some(chat_wb) = chat
        .header
        .chat_metadata
        .get("world_info")
        .and_then(serde_json::Value::as_str)
    {
        resolve_wb_ref(
            chat_wb,
            &mut owned_wbs,
            &mut seen_wb_ids,
            &mut seen_wb_names,
        )?;
    }

    if let Some(ref p) = persona
        && let Some(ref p_wb) = p.lorebook_id
    {
        resolve_wb_ref(p_wb, &mut owned_wbs, &mut seen_wb_ids, &mut seen_wb_names)?;
    }

    // Attach embedded `character_book` automatically unless explicitly suppressed or already loaded externally
    if let Some(ref card) = character
        && card
            .data
            .extensions
            .get("rst_disable_embedded_book")
            .and_then(serde_json::Value::as_bool)
            != Some(true)
        && let Some(ref raw_book) = card.data.character_book
        && let Ok(embedded_wb) = serde_json::from_value::<Worldbook>(raw_book.clone())
    {
        let label = if embedded_wb.name.trim().is_empty() {
            format!("{} (Card Lorebook)", card.data.name)
        } else {
            embedded_wb.name.trim().to_string()
        };
        let norm_label = label.to_ascii_lowercase();
        if !seen_wb_names.contains(&norm_label) {
            seen_wb_names.insert(norm_label);
            owned_wbs.push((label, embedded_wb));
        }
    }

    let action = resolve_generation_action(&params.mode, &chat.messages)?;

    // For in-place `RegenerateSwipe`, exclude ONLY the physical tail assistant floor from prompt history
    // so the model writes a fresh swipe for that exact floor. When `regenerate` fell back to `AppendNew`
    // (because the tail is a user turn), keep ALL messages (including `#0` greeting) intact.
    let mut history_turns: Vec<ChatTurnInput> = chat
        .messages
        .iter()
        .filter(|m| match action {
            ResolvedGenerationAction::RegenerateSwipe { target_id, .. } => m.id != target_id,
            _ => true,
        })
        .map(|m| ChatTurnInput {
            role: match m.role.as_str() {
                "user" => PromptRole::User,
                "system" => PromptRole::System,
                _ => PromptRole::Assistant,
            },
            name: m.name.clone(),
            content: m.content.clone(),
            is_hidden: m.is_hidden,
        })
        .collect();

    if matches!(action, ResolvedGenerationAction::ContinueAppend { .. }) {
        let nudge = preset
            .continue_nudge_prompt
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "[Continue your last message without repeating it.]".to_string());
        history_turns.push(ChatTurnInput {
            role: PromptRole::System,
            name: "System".to_string(),
            content: nudge,
            is_hidden: false,
        });
    } else if matches!(action, ResolvedGenerationAction::Impersonate) {
        let imp = preset
            .impersonation_prompt
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| {
                "[Write the next reply from the perspective of {{user}}.]".to_string()
            });
        history_turns.push(ChatTurnInput {
            role: PromptRole::System,
            name: "System".to_string(),
            content: imp,
            is_hidden: false,
        });
    }

    let char_name = character
        .as_ref()
        .map(|c| c.data.name.clone())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            if chat.header.character_name.is_empty() {
                "Assistant".to_string()
            } else {
                chat.header.character_name.clone()
            }
        });
    let user_name = persona
        .as_ref()
        .map(|p| p.name.clone())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            if chat.header.user_name.is_empty() {
                "User".to_string()
            } else {
                chat.header.user_name.clone()
            }
        });

    let wb_refs: Vec<(&str, &Worldbook)> = owned_wbs
        .iter()
        .map(|(name, wb)| (name.as_str(), wb))
        .collect();

    // Collect active Regex Scripts in ST priority order: Global -> Preset -> Character Scoped.
    let mut active_regex: Vec<RegexScript> = state
        .storage
        .list_regex_scripts()
        .unwrap_or_default()
        .into_iter()
        .map(|s| s.script)
        .collect();
    active_regex.extend(extract_preset_regex_scripts(&preset));
    if let Some(ref card) = character {
        active_regex.extend(extract_character_regex_scripts(card));
    }

    // Load local chat variables & global variables into MacroContext.
    let local_vars_map = state
        .storage
        .get_chat_variables(&params.chat_id)
        .unwrap_or_default();
    let global_vars_map = state.storage.get_global_variables().unwrap_or_default();

    let mut assembled = assemble_chat_prompt(PromptAssemblyInput {
        preset: &preset,
        character: character.as_ref(),
        persona: persona.as_ref(),
        worldbooks: wb_refs,
        chat_history: &history_turns,
        author_note: params.author_note.as_ref(),
        regex_scripts: &active_regex,
        tokenizer: params.tokenizer,
        macro_ctx: MacroContext {
            char_name: char_name.clone(),
            user_name: user_name.clone(),
            variables: flatten_vars_to_strings(&local_vars_map),
            global_variables: flatten_vars_to_strings(&global_vars_map),
            extra_macros: params.extra_macros.clone(),
            ..Default::default()
        },
    });

    // Inject active chat Summary (M3-5 Memory/Summarize)
    if let Ok(summary) = state.storage.get_chat_summary(&params.chat_id)
        && summary.enabled
        && !summary.text.trim().is_empty()
    {
        let idx = assembled
            .messages
            .len()
            .saturating_sub(summary.depth as usize);
        assembled.messages.insert(
            idx,
            PromptMessage {
                role: PromptRole::System,
                content: format!("[Story Summary]\n{}", summary.text.trim()),
                name: None,
                images: Vec::new(),
            },
        );
    }

    // Inject Group Chat roster framing if in a group
    if let Some(group_note) = group_context_note {
        assembled.messages.insert(
            0,
            PromptMessage {
                role: PromptRole::System,
                content: group_note,
                name: None,
                images: Vec::new(),
            },
        );
    }

    // Inject ST-Compat `setExtensionPrompt` entries (honors official `position`: BEFORE_PROMPT / IN_PROMPT / IN_CHAT)
    for ext_p in &params.extension_prompts {
        if ext_p.value.trim().is_empty() || ext_p.position == Some(-1) {
            continue;
        }
        let role = match ext_p.role {
            Some(1) => PromptRole::User,
            Some(2) => PromptRole::Assistant,
            _ => PromptRole::System,
        };
        let msg = PromptMessage {
            role,
            content: ext_p.value.clone(),
            name: None,
            images: Vec::new(),
        };
        match ext_p.position {
            // BEFORE_PROMPT (2): prepend at the very top before the main system prompt
            Some(2) => {
                assembled.messages.insert(0, msg);
            }
            // IN_PROMPT (0): place right after the leading system-prompt preamble (before chat history)
            Some(0) => {
                let insert_idx = assembled
                    .messages
                    .iter()
                    .position(|m| m.role != PromptRole::System)
                    .unwrap_or(assembled.messages.len());
                assembled.messages.insert(insert_idx, msg);
            }
            // IN_CHAT (1, default): insert at `depth` turns from the end of chat history
            _ => {
                let idx = assembled
                    .messages
                    .len()
                    .saturating_sub(ext_p.depth as usize);
                assembled.messages.insert(idx, msg);
            }
        }
    }

    // Inject Data Bank / Text file attachments (M3-5)
    if !params.text_attachments.is_empty() {
        let docs = params
            .text_attachments
            .iter()
            .map(|d| format!("[Attachment: {}]\n{}", d.name, d.content))
            .collect::<Vec<_>>()
            .join("\n\n");
        let idx = assembled.messages.len().saturating_sub(1);
        assembled.messages.insert(
            idx,
            PromptMessage {
                role: PromptRole::System,
                content: docs,
                name: None,
                images: Vec::new(),
            },
        );
    }

    // Inject Vector RAG recall results if enabled (M4-1)
    if let Some(ref rag) = params.rag
        && rag.enabled
    {
        let query_text = chat
            .messages
            .iter()
            .rev()
            .take(2)
            .map(|m| m.content.as_str())
            .collect::<Vec<_>>()
            .join("\n");
        if !query_text.trim().is_empty() {
            let q_vec = embed_text_local(&query_text);
            if let Ok(hits) =
                state
                    .storage
                    .query_vectors(&rag.collections, &q_vec, rag.top_k, rag.min_score)
                && !hits.is_empty()
            {
                let recalled = hits
                    .iter()
                    .map(|h| format!("- ({:.2}) {}", h.score, h.content))
                    .collect::<Vec<_>>()
                    .join("\n");
                let idx = assembled.messages.len().saturating_sub(rag.depth as usize);
                assembled.messages.insert(
                    idx,
                    PromptMessage {
                        role: PromptRole::System,
                        content: format!("[Recalled Memory (RAG)]\n{recalled}"),
                        name: None,
                        images: Vec::new(),
                    },
                );
            }
        }
    }

    // Attach multimodal Vision images to the last user message (M3-5)
    if !params.image_attachments.is_empty() {
        if let Some(last_user) = assembled
            .messages
            .iter_mut()
            .rev()
            .find(|m| m.role == PromptRole::User)
        {
            last_user.images.extend(params.image_attachments.clone());
        } else {
            assembled.messages.push(PromptMessage {
                role: PromptRole::User,
                content: "Describe or respond to the attached image(s).".to_string(),
                name: None,
                images: params.image_attachments.clone(),
            });
        }
    }

    Ok(PreparedPromptBundle {
        assembled,
        preset,
        char_name,
        user_name,
        action,
    })
}

fn default_chat_preset() -> ChatCompletionPreset {
    ChatCompletionPreset::from_json_str(
        r#"{
            "temperature": 0.85,
            "openai_max_context": 16384,
            "openai_max_tokens": 1024,
            "stream_openai": true,
            "prompts": [
                { "identifier": "main", "name": "Main Prompt", "role": "system", "content": "Write {{char}}'s next reply in a fictional roleplay with {{user}}." },
                { "identifier": "worldInfoBefore", "name": "World Info (Before)", "marker": true },
                { "identifier": "personaDescription", "name": "Persona", "marker": true },
                { "identifier": "charDescription", "name": "Character Description", "marker": true },
                { "identifier": "charPersonality", "name": "Character Personality", "marker": true },
                { "identifier": "scenario", "name": "Scenario", "marker": true },
                { "identifier": "worldInfoAfter", "name": "World Info (After)", "marker": true },
                { "identifier": "dialogueExamples", "name": "Examples", "marker": true },
                { "identifier": "chatHistory", "name": "Chat History", "marker": true }
            ]
        }"#,
    )
    .unwrap_or_default()
}

pub async fn preview_prompt(
    State(state): State<AppState>,
    Json(params): Json<PromptRequestParams>,
) -> ApiResult<Json<AssembledPrompt>> {
    let state_clone = state.clone();
    let bundle = tokio::task::spawn_blocking(move || build_prompt_bundle(&state_clone, &params))
        .await
        .map_err(internal_err)?
        .map_err(|m| api_err(StatusCode::BAD_REQUEST, m))?;
    Ok(Json(bundle.assembled))
}

pub async fn list_models(
    State(state): State<AppState>,
    Json(input): Json<LlmConnectionInput>,
) -> ApiResult<Json<Vec<ModelInfo>>> {
    let cfg = resolve_llm_config(&state, &input, &ChatCompletionPreset::default());
    let models = llm_list_models(&cfg)
        .await
        .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
    Ok(Json(models))
}

pub async fn test_connection(
    State(state): State<AppState>,
    Json(input): Json<LlmConnectionInput>,
) -> ApiResult<Json<ConnectionTestResult>> {
    let cfg = resolve_llm_config(&state, &input, &ChatCompletionPreset::default());
    let res = llm_test_connection(cfg).await;
    Ok(Json(res))
}

#[derive(Debug, Deserialize)]
pub struct AbortPayload {
    pub chat_id: String,
}

pub async fn abort_generation(
    State(state): State<AppState>,
    Json(payload): Json<AbortPayload>,
) -> ApiResult<Json<serde_json::Value>> {
    let aborted = if let Ok(mut map) = state.active_generations.lock()
        && let Some(tx) = map.remove(&payload.chat_id)
    {
        let _ = tx.send(true);
        true
    } else {
        false
    };
    Ok(Json(json!({ "aborted": aborted })))
}

pub async fn stream_generate(
    State(state): State<AppState>,
    Json(payload): Json<GeneratePayload>,
) -> ApiResult<Sse<impl Stream<Item = Result<Event, Infallible>>>> {
    let state_for_build = state.clone();
    let prompt_params = payload.prompt.clone();
    let bundle =
        tokio::task::spawn_blocking(move || build_prompt_bundle(&state_for_build, &prompt_params))
            .await
            .map_err(internal_err)?
            .map_err(|m| api_err(StatusCode::BAD_REQUEST, m))?;

    let llm_cfg = resolve_llm_config(&state, &payload.llm, &bundle.preset);
    let wire_messages: Vec<PromptMessage> = bundle.assembled.messages.clone();
    let chat_id = payload.prompt.chat_id.clone();
    let mode = payload.prompt.mode.clone();

    let (abort_tx, mut abort_rx) = watch::channel(false);
    if let Ok(mut map) = state.active_generations.lock()
        && let Some(prev) = map.insert(chat_id.clone(), abort_tx)
    {
        let _ = prev.send(true);
    }

    let (sse_tx, sse_rx) = mpsc::channel::<Result<Event, Infallible>>(64);
    let active_gens = state.active_generations.clone();
    let storage = state.storage.clone();

    tokio::spawn(async move {
        let meta = json!({
            "total_tokens": bundle.assembled.total_tokens,
            "max_context": bundle.assembled.max_context,
            "trimmed_messages": bundle.assembled.trimmed_messages,
            "triggered_worldinfo": bundle.assembled.triggered_worldinfo.len(),
            "mode": mode,
            "action": bundle.action.as_wire_str(),
            "target_message_id": bundle.action.target_message_id(),
            "target_message_index": bundle.action.target_message_index(),
            "target_swipe_index": bundle.action.target_swipe_index(),
            "char_name": bundle.char_name,
            "user_name": bundle.user_name,
        });
        let _ = sse_tx
            .send(Ok(Event::default().event("meta").data(meta.to_string())))
            .await;

        let mut llm_rx = match stream_chat_completion(llm_cfg, wire_messages).await {
            Ok(rx) => rx,
            Err(err) => {
                let _ = sse_tx
                    .send(Ok(Event::default()
                        .event("error")
                        .data(json!({ "error": err.to_string() }).to_string())))
                    .await;
                cleanup_active(&active_gens, &chat_id);
                return;
            }
        };

        let mut text_acc = String::new();
        let mut reasoning_acc = String::new();
        let mut tool_calls_acc: Vec<ToolCallEvent> = Vec::new();
        let mut logprobs_acc: Vec<TokenLogprob> = Vec::new();
        let mut usage_out = serde_json::Value::Null;
        let mut aborted = false;

        loop {
            tokio::select! {
                _ = abort_rx.changed() => {
                    if *abort_rx.borrow() {
                        aborted = true;
                        break;
                    }
                }
                maybe_chunk = llm_rx.recv() => {
                    let Some(item) = maybe_chunk else { break; };
                    match item {
                        Ok(LlmChunk::TextDelta(delta)) => {
                            text_acc.push_str(&delta);
                            if sse_tx.send(Ok(Event::default().event("token").data(json!({ "delta": delta }).to_string()))).await.is_err() {
                                aborted = true;
                                break;
                            }
                        }
                        Ok(LlmChunk::ReasoningDelta(delta)) => {
                            reasoning_acc.push_str(&delta);
                            if sse_tx.send(Ok(Event::default().event("reasoning").data(json!({ "delta": delta }).to_string()))).await.is_err() {
                                aborted = true;
                                break;
                            }
                        }
                        Ok(LlmChunk::ToolCall(tc)) => {
                            let _ = sse_tx.send(Ok(Event::default().event("tool_call").data(json!(&tc).to_string()))).await;
                            tool_calls_acc.push(tc);
                        }
                        Ok(LlmChunk::Logprobs(lps)) => {
                            let _ = sse_tx.send(Ok(Event::default().event("logprobs").data(json!(&lps).to_string()))).await;
                            logprobs_acc.extend(lps);
                        }
                        Ok(LlmChunk::Done { finish_reason, usage }) => {
                            usage_out = json!({ "finish_reason": finish_reason, "usage": usage });
                            break;
                        }
                        Err(err) => {
                            let _ = sse_tx.send(Ok(Event::default().event("error").data(json!({ "error": err.to_string() }).to_string()))).await;
                            cleanup_active(&active_gens, &chat_id);
                            return;
                        }
                    }
                }
            }
        }
        drop(llm_rx);
        cleanup_active(&active_gens, &chat_id);

        // Persist completed (or partial aborted) assistant output unless in `Impersonate` mode.
        let mut persisted_msg = None;
        if !matches!(bundle.action, ResolvedGenerationAction::Impersonate)
            && (!text_acc.is_empty() || !reasoning_acc.is_empty())
        {
            let reasoning_opt = if reasoning_acc.is_empty() {
                None
            } else {
                Some(reasoning_acc.clone())
            };
            let chat_id_save = chat_id.clone();
            let char_name_save = bundle.char_name.clone();
            let text_save = text_acc.clone();
            let action_save = bundle.action.clone();

            let res = tokio::task::spawn_blocking(move || match action_save {
                ResolvedGenerationAction::RegenerateSwipe { target_id, .. } => storage
                    .update_message(
                        target_id,
                        None,
                        Some(reasoning_opt),
                        None,
                        None,
                        Some(text_save),
                    ),
                ResolvedGenerationAction::ContinueAppend {
                    target_id,
                    existing_content,
                    existing_reasoning,
                    ..
                } => {
                    let merged = format!("{existing_content}{text_save}");
                    let merged_reasoning = match (
                        existing_reasoning.filter(|s| !s.is_empty()),
                        reasoning_opt,
                    ) {
                        (Some(old_r), Some(new_r)) => Some(format!("{old_r}\n\n---\n\n{new_r}")),
                        (Some(old_r), None) => Some(old_r),
                        (None, Some(new_r)) => Some(new_r),
                        (None, None) => None,
                    };
                    storage.update_message(
                        target_id,
                        Some(merged),
                        Some(merged_reasoning),
                        None,
                        None,
                        None,
                    )
                }
                ResolvedGenerationAction::AppendNew => storage
                    .append_message(
                        &chat_id_save,
                        "assistant",
                        &char_name_save,
                        &text_save,
                        reasoning_opt,
                    )
                    .map(Some),
                ResolvedGenerationAction::Impersonate => Ok(None),
            })
            .await;

            if let Ok(Ok(Some(saved))) = res {
                persisted_msg = Some(saved);
            }
        }

        let done_payload = json!({
            "aborted": aborted,
            "mode": mode,
            "action": bundle.action.as_wire_str(),
            "target_message_id": bundle.action.target_message_id(),
            "text": text_acc,
            "reasoning": reasoning_acc,
            "tool_calls": tool_calls_acc,
            "logprobs": logprobs_acc,
            "message": persisted_msg,
            "meta": usage_out,
        });
        let _ = sse_tx
            .send(Ok(Event::default()
                .event("done")
                .data(done_payload.to_string())))
            .await;
    });

    Ok(Sse::new(ReceiverStream::new(sse_rx)).keep_alive(KeepAlive::default()))
}

#[derive(Debug, Deserialize)]
pub struct GenerateRawPayload {
    pub llm: LlmConnectionInput,
    #[serde(default)]
    pub system_prompt: Option<String>,
    pub prompt: String,
    #[serde(default)]
    pub prefill: Option<String>,
    #[serde(default)]
    pub max_tokens: Option<u32>,
}

/// Non-streaming raw LLM completion for SillyTavern extensions (`generateRaw` / `generateQuietPrompt`).
/// Uses the user's configured Rust LLM gateway & isolated `secrets.json` without exposing API keys to JS.
pub async fn generate_raw_completion(
    State(state): State<AppState>,
    Json(payload): Json<GenerateRawPayload>,
) -> ApiResult<Json<Value>> {
    let mut preset = ChatCompletionPreset::default();
    if let Some(max_tok) = payload.max_tokens {
        preset.openai_max_tokens = Some(max_tok);
    }
    let cfg = resolve_llm_config(&state, &payload.llm, &preset);

    let mut messages = Vec::new();
    if let Some(sys) = payload
        .system_prompt
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        messages.push(PromptMessage {
            role: PromptRole::System,
            content: sys.to_string(),
            name: None,
            images: Vec::new(),
        });
    }
    messages.push(PromptMessage {
        role: PromptRole::User,
        content: payload.prompt,
        name: None,
        images: Vec::new(),
    });
    if let Some(pre) = payload.prefill.as_deref().filter(|s| !s.is_empty()) {
        messages.push(PromptMessage {
            role: PromptRole::Assistant,
            content: pre.to_string(),
            name: None,
            images: Vec::new(),
        });
    }

    let mut llm_rx = stream_chat_completion(cfg, messages)
        .await
        .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
    let mut text = String::new();
    let mut reasoning = String::new();

    while let Some(item) = llm_rx.recv().await {
        match item {
            Ok(LlmChunk::TextDelta(d)) => text.push_str(&d),
            Ok(LlmChunk::ReasoningDelta(d)) => reasoning.push_str(&d),
            Ok(LlmChunk::Done { .. }) => break,
            Ok(_) => {}
            Err(err) => return Err(api_err(StatusCode::BAD_GATEWAY, err.to_string())),
        }
    }

    Ok(Json(json!({
        "text": text,
        "reasoning": reasoning,
    })))
}

fn cleanup_active(active: &crate::ActiveGenerations, chat_id: &str) {
    if let Ok(mut map) = active.lock() {
        map.remove(chat_id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_msg(id: i64, mes_index: i64, role: &str, content: &str, reasoning: Option<&str>) -> StoredMessage {
        StoredMessage {
            id,
            chat_id: "c1".to_string(),
            mes_index,
            role: role.to_string(),
            name: if role == "user" { "魔王" } else { "世界之魂" }.to_string(),
            content: content.to_string(),
            reasoning: reasoning.map(ToString::to_string),
            is_hidden: false,
            swipes: vec![content.to_string()],
            swipe_id: 0,
            created_at: 0,
            updated_at: 0,
        }
    }

    #[test]
    fn regenerate_on_tail_assistant_swipes_in_place() {
        let msgs = vec![
            mk_msg(10, 0, "assistant", "开场白", None),
            mk_msg(11, 1, "user", "魔王降临", None),
            mk_msg(12, 2, "assistant", "第一版回复", Some("思考1")),
        ];
        let action = resolve_generation_action("regenerate", &msgs).expect("should resolve");
        assert_eq!(
            action,
            ResolvedGenerationAction::RegenerateSwipe {
                target_id: 12,
                target_index: 2,
                existing_swipes: 1,
            }
        );
    }

    #[test]
    fn regenerate_after_deleting_tail_assistant_appends_new_floor_never_overwriting_greeting() {
        // User deleted #2 -> chat now ends with #1 user turn
        let msgs = vec![
            mk_msg(10, 0, "assistant", "开场白", None),
            mk_msg(11, 1, "user", "魔王降临", None),
        ];
        let action = resolve_generation_action("regenerate", &msgs).expect("should resolve");
        assert_eq!(action, ResolvedGenerationAction::AppendNew);
    }

    #[test]
    fn regenerate_forbids_overwriting_pristine_opening_greeting() {
        let msgs = vec![mk_msg(10, 0, "assistant", "开场白", None)];
        let err = resolve_generation_action("regenerate", &msgs)
            .expect_err("pristine greeting #0 must be protected");
        assert!(err.contains("开场白"));
    }

    #[test]
    fn continue_on_tail_assistant_appends_in_place_and_keeps_reasoning() {
        let msgs = vec![
            mk_msg(10, 0, "assistant", "开场白", None),
            mk_msg(11, 1, "user", "魔王降临", None),
            mk_msg(12, 2, "assistant", "前半段正文", Some("原思考")),
        ];
        let action = resolve_generation_action("continue", &msgs).expect("should resolve");
        assert_eq!(
            action,
            ResolvedGenerationAction::ContinueAppend {
                target_id: 12,
                target_index: 2,
                existing_content: "前半段正文".to_string(),
                existing_reasoning: Some("原思考".to_string()),
            }
        );
    }

    #[test]
    fn continue_after_deleting_tail_assistant_appends_new_floor_never_mutating_greeting() {
        let msgs = vec![
            mk_msg(10, 0, "assistant", "开场白", None),
            mk_msg(11, 1, "user", "魔王降临", None),
        ];
        let action = resolve_generation_action("continue", &msgs).expect("should resolve");
        assert_eq!(action, ResolvedGenerationAction::AppendNew);
    }

    #[test]
    fn impersonate_and_empty_chat_resolve_cleanly() {
        let msgs = vec![mk_msg(10, 0, "assistant", "开场白", None)];
        assert_eq!(
            resolve_generation_action("impersonate", &msgs).unwrap(),
            ResolvedGenerationAction::Impersonate
        );
        assert_eq!(
            resolve_generation_action("regenerate", &[]).unwrap(),
            ResolvedGenerationAction::AppendNew
        );
        assert_eq!(
            resolve_generation_action("continue", &[]).unwrap(),
            ResolvedGenerationAction::AppendNew
        );
    }
}
