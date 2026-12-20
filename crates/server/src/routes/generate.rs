use std::convert::Infallible;

use axum::Json;
use axum::extract::State;
use axum::response::sse::{Event, KeepAlive, Sse};
use futures_util::Stream;
use http::StatusCode;
use serde::Deserialize;
use serde_json::json;
use tokio::sync::{mpsc, watch};
use tokio_stream::wrappers::ReceiverStream;

use rst_assets::{
    ChatCompletionPreset, RegexScript, Worldbook, extract_character_regex_scripts,
    extract_preset_regex_scripts,
};
use rst_llm::{
    ConnectionTestResult, LlmChunk, LlmRequestConfig, ModelInfo, ProviderKind,
    list_models as llm_list_models, stream_chat_completion, test_connection as llm_test_connection,
};
use rst_prompt::{
    AssembledPrompt, AuthorNoteConfig, ChatTurnInput, MacroContext, PromptAssemblyInput,
    PromptMessage, PromptRole, TokenizerKind, assemble_chat_prompt,
};
use rst_storage::flatten_vars_to_strings;

use crate::AppState;
use crate::routes::{ApiResult, api_err, internal_err};

#[derive(Debug, Clone, Deserialize)]
pub struct PromptRequestParams {
    pub chat_id: String,
    #[serde(default)]
    pub preset_id: Option<String>,
    #[serde(default)]
    pub character_id: Option<String>,
    #[serde(default)]
    pub persona_id: Option<String>,
    #[serde(default)]
    pub worldbook_ids: Vec<String>,
    #[serde(default)]
    pub author_note: Option<AuthorNoteConfig>,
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
    pub max_tokens: Option<u32>,
    #[serde(default)]
    pub presence_penalty: Option<f64>,
    #[serde(default)]
    pub frequency_penalty: Option<f64>,
}

#[derive(Debug, Deserialize)]
pub struct GeneratePayload {
    #[serde(flatten)]
    pub prompt: PromptRequestParams,
    pub llm: LlmConnectionInput,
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
        max_tokens: input.max_tokens.or(preset.openai_max_tokens).or(Some(1024)),
        presence_penalty: input.presence_penalty.or(preset.presence_penalty),
        frequency_penalty: input.frequency_penalty.or(preset.frequency_penalty),
        stop_sequences: Vec::new(),
        stream: preset.stream_openai.unwrap_or(true),
    }
}

struct PreparedPromptBundle {
    assembled: AssembledPrompt,
    preset: ChatCompletionPreset,
    char_name: String,
    user_name: String,
    last_assistant_id: Option<i64>,
    last_assistant_content: String,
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

    let char_id = params.character_id.clone().or(chat.character_id.clone());
    let character = match char_id {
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

    let mut owned_wbs: Vec<(String, Worldbook)> = Vec::new();
    for wb_id in &params.worldbook_ids {
        if let Some(wb) = state
            .storage
            .get_worldbook(wb_id)
            .map_err(|e| e.to_string())?
        {
            owned_wbs.push((wb.name, wb.worldbook));
        }
    }
    // Also attach embedded `character_book` from the character card automatically if present.
    if let Some(ref card) = character
        && let Some(ref raw_book) = card.data.character_book
        && let Ok(embedded_wb) = serde_json::from_value::<Worldbook>(raw_book.clone())
    {
        let label = if embedded_wb.name.is_empty() {
            format!("{} (Card Lorebook)", card.data.name)
        } else {
            embedded_wb.name.clone()
        };
        owned_wbs.push((label, embedded_wb));
    }

    let last_assistant = chat
        .messages
        .iter()
        .rev()
        .find(|m| m.role == "assistant")
        .cloned();

    // For `regenerate`, exclude the last assistant turn from prompt history so the model writes a fresh swipe.
    let mut history_turns: Vec<ChatTurnInput> = chat
        .messages
        .iter()
        .filter(|m| {
            if params.mode == "regenerate"
                && let Some(ref last_a) = last_assistant
            {
                return m.id != last_a.id;
            }
            true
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

    if params.mode == "continue" {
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
    } else if params.mode == "impersonate" {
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

    let assembled = assemble_chat_prompt(PromptAssemblyInput {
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
            ..Default::default()
        },
    });

    Ok(PreparedPromptBundle {
        assembled,
        preset,
        char_name,
        user_name,
        last_assistant_id: last_assistant.as_ref().map(|m| m.id),
        last_assistant_content: last_assistant.map(|m| m.content).unwrap_or_default(),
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

        // Persist completed (or partial aborted) assistant output unless in `impersonate` mode.
        let mut persisted_msg = None;
        if mode != "impersonate" && (!text_acc.is_empty() || !reasoning_acc.is_empty()) {
            let reasoning_opt = if reasoning_acc.is_empty() {
                None
            } else {
                Some(reasoning_acc.clone())
            };
            let chat_id_save = chat_id.clone();
            let char_name_save = bundle.char_name.clone();
            let text_save = text_acc.clone();
            let mode_save = mode.clone();
            let last_id = bundle.last_assistant_id;
            let last_content = bundle.last_assistant_content.clone();

            let res = tokio::task::spawn_blocking(move || match (mode_save.as_str(), last_id) {
                ("regenerate", Some(msg_id)) => storage.update_message(
                    msg_id,
                    None,
                    Some(reasoning_opt),
                    None,
                    None,
                    Some(text_save),
                ),
                ("continue", Some(msg_id)) => {
                    let merged = format!("{last_content}{text_save}");
                    storage.update_message(
                        msg_id,
                        Some(merged),
                        Some(reasoning_opt),
                        None,
                        None,
                        None,
                    )
                }
                _ => storage
                    .append_message(
                        &chat_id_save,
                        "assistant",
                        &char_name_save,
                        &text_save,
                        reasoning_opt,
                    )
                    .map(Some),
            })
            .await;

            if let Ok(Ok(Some(saved))) = res {
                persisted_msg = Some(saved);
            }
        }

        let done_payload = json!({
            "aborted": aborted,
            "mode": mode,
            "text": text_acc,
            "reasoning": reasoning_acc,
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

fn cleanup_active(active: &crate::ActiveGenerations, chat_id: &str) {
    if let Ok(mut map) = active.lock() {
        map.remove(chat_id);
    }
}
