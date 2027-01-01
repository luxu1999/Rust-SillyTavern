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
    AssembledPrompt, AuthorNoteConfig, ChatTurnInput, ContextBreakdown, ImageAttachment,
    MacroContext, PromptAssemblyInput, PromptMessage, PromptRole, PromptSectionTrace,
    TokenizerKind, assemble_chat_prompt, count_tokens,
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
    /// Optional quick word-count override from the chat composer bar (takes strict precedence over preset).
    #[serde(default)]
    pub min_word_count: Option<u32>,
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
    /// Continuation written into a brand-new assistant floor directly below the tail floor (`#N` -> `#N+1`).
    ContinueNewFloor,
    /// User ghostwriting streamed straight into the composer input box (never persisted to chat).
    Impersonate,
}

impl ResolvedGenerationAction {
    fn as_wire_str(&self) -> &'static str {
        match self {
            Self::AppendNew | Self::ContinueNewFloor => "append",
            Self::RegenerateSwipe { .. } => "regenerate_swipe",
            Self::Impersonate => "impersonate",
        }
    }

    fn target_message_id(&self) -> Option<i64> {
        match self {
            Self::RegenerateSwipe { target_id, .. } => Some(*target_id),
            Self::AppendNew | Self::ContinueNewFloor | Self::Impersonate => None,
        }
    }

    fn target_message_index(&self) -> Option<usize> {
        match self {
            Self::RegenerateSwipe { target_index, .. } => Some(*target_index),
            Self::AppendNew | Self::ContinueNewFloor | Self::Impersonate => None,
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
            // Tail is an assistant message `#N`: continue seamlessly inside a brand-new floor `#N+1`!
            Ok(ResolvedGenerationAction::ContinueNewFloor)
        }
        _ => Ok(ResolvedGenerationAction::AppendNew),
    }
}

/// Strips non-narrative markup (`<think>`, `<summary>`, `<action>`, `<scene_time>`, HTML/CSS fences)
/// so Impersonate reads clean story dialogue & events without picking up narrator formatting tags.
fn strip_markup_for_impersonate(raw: &str) -> String {
    let mut s = raw.to_string();
    for pat in [
        r"(?is)<(thinking|think|dice_calculation|review)\b[^>]*>[\s\S]*?</\1\s*>",
        r"(?is)<summary\b[^>]*>[\s\S]*?</summary\s*>",
        r"(?is)<action\b[^>]*>[\s\S]*?</action\s*>",
        r"(?is)<scene_time\b[^>]*>[\s\S]*?</scene_time\s*>",
        r"(?is)<style\b[^>]*>[\s\S]*?</style\s*>",
        r"(?is)<script\b[^>]*>[\s\S]*?</script\s*>",
        r"(?is)```[a-zA-Z0-9_-]*[\s\S]*?```",
        r"(?is)<!--[\s\S]*?-->",
        r"(?is)</?(now_plot|thought|audit_check)\b[^>]*>",
    ] {
        if let Ok(re) = regex::Regex::new(pat) {
            s = re.replace_all(&s, "").into_owned();
        }
    }
    s.trim().to_string()
}

/// Cleans accidental narrator tags or speaker-prefix boilerplate from a completed Impersonate draft.
fn sanitize_impersonate_output(raw: &str, user_name: &str) -> String {
    let mut cleaned = strip_markup_for_impersonate(raw);
    let prefix_cn = format!("{user_name}：");
    let prefix_en = format!("{user_name}:");
    if let Some(rest) = cleaned.strip_prefix(&prefix_cn) {
        cleaned = rest.trim().to_string();
    } else if let Some(rest) = cleaned.strip_prefix(&prefix_en) {
        cleaned = rest.trim().to_string();
    }
    cleaned.trim().to_string()
}

/// Builds a structured segment-quota `@D0` system directive that markedly improves single-pass
/// compliance on long word-count targets (e.g. 2000+ / 4000+ chars) with zero extra LLM calls.
fn build_word_count_d0_directive(min_words: u32) -> String {
    let (segments, beats): (u32, String) = if min_words < 1200 {
        let per = min_words.div_ceil(2);
        (
            2,
            format!(
                "  1) 承接场景与情绪细节（≥ {per} 字）：自然承接上一幕状态、环境氛围与人物微表情。\n\
                   2) 核心对话与动作推进（≥ {per} 字）：完整展开角色反应、对话往来与收尾过渡。"
            ),
        )
    } else if min_words < 2600 {
        let per = min_words.div_ceil(3);
        (
            3,
            format!(
                "  1) 场景承接与氛围铺陈（≥ {per} 字）：紧接前文时空状态，刻画光影、空间与在场人物的初始反应。\n\
                   2) 核心互动与心理交锋（≥ {per} 字）：逐句展开角色间的对话、试探、动作神态与内心权衡，禁止概括跳过。\n\
                   3) 局势演进与自然留钩（≥ {per} 字）：呈现事件结果、人物心态/态度微妙变化与下一幕引子。"
            ),
        )
    } else if min_words < 5500 {
        let per = min_words.div_ceil(4);
        (
            4,
            format!(
                "  1) 开篇承接与环境细描（≥ {per} 字）：无缝衔接前文时间与地点，细致铺开感官氛围与现场细节。\n\
                   2) 多方反应与微动作心理（≥ {per} 字）：逐一刻画在场不同角色的神态、肢体语言、隐藏情绪与立场分歧。\n\
                   3) 核心冲突/对话深度展开（≥ {per} 字）：用完整的多轮实时对话与连续动作推进关键事件，严禁一笔带过或总结式跳时间。\n\
                   4) 余波细节与状态收束（≥ {per} 字）：落笔事件余韵、角色关系或心态的细微转变，自然引出后续发展。"
            ),
        )
    } else {
        let segs = min_words.div_ceil(1200).clamp(5, 8);
        let per = min_words.div_ceil(segs);
        (
            segs,
            format!(
                "  - 请将本章自然拆分为 {segs} 个连贯推进的叙事小节，每小节不少于 {per} 字，逐节写透场景、实时对话、动作神态与心理细节，绝不跳时间或概括收尾。"
            ),
        )
    };

    format!(
        "[篇幅字数硬性覆盖指令（@D0 最高优先级，完全覆盖前文与预设中一切旧字数限制）]\n\
         本次回复的**纯正文总字数**必须严格达到 **{min_words} 字以上**（若当前预设使用 `<now_plot>` 标签，则仅统计 `<now_plot>` 内的纯叙事正文；`<thinking>` 思考过程、`<scene_time>`、`<summary>`、HTML/CSS 渲染代码均不计入正文字数）。\n\
         为确保一次生成稳定达标且绝不注水，请严格按「分段篇幅配额法」写作：\n\
         - 请先在构思阶段把 {min_words} 字拆分为 {segments} 个连贯叙事小节：\n\
         {beats}\n\
         - **写作铁律**：全程采用「实时镜头描写（Show, don't tell）」，通过具体感官、细腻对话、微表情、内心独白与节奏停顿自然撑足篇幅；禁止用“过了一会儿/双方交谈一番”等总结句跳过过程，也禁止堆砌空洞套话凑字数。\n\
         - **收尾前自检**：在结束正文或输出 `</now_plot>` / `END` 之前，务必自检当前正文字数是否已真正写满 {min_words} 字；若仍显偏短，请自然延展当前场景的后续细节或补充一轮具体互动，写足篇幅后再收束。"
    )
}

/// Computes a reasoning-aware minimum `max_tokens` floor so high quick word-count targets
/// never get truncated by small API defaults (while never lowering a larger user `max_tokens`).
fn compute_word_count_max_tokens_floor(min_words: u32, show_thoughts: bool) -> u32 {
    let narrative_budget = ((min_words as f64 * 1.75) as u32).saturating_add(1800);
    let thinking_headroom = if show_thoughts { 4000 } else { 0 };
    narrative_budget
        .saturating_add(thinking_headroom)
        .min(24_576)
}

/// Overrides any preset-level word-count module in-memory for THIS generation only (never mutates DB),
/// ensuring the chat composer's Quick Word-Count selection strictly takes precedence over the preset.
fn apply_word_count_override_to_preset(preset: &mut ChatCompletionPreset, min_words: u32) -> usize {
    let mut overridden = 0usize;
    let setvar_re =
        regex::Regex::new(r"(?is)\{\{\s*(setvar|setglobalvar)\s*::\s*([^:}]+?)\s*::[\s\S]*?\}\}")
            .ok();

    for p in &mut preset.prompts {
        if p.marker.unwrap_or(false) {
            continue;
        }
        let name_lower = p.name.to_ascii_lowercase();
        let raw_body = p.content.as_deref().unwrap_or("");
        let body_lower = raw_body.to_ascii_lowercase();
        let name_is_word_count = name_lower.contains("字数")
            || name_lower.contains("篇幅")
            || name_lower.contains("word count")
            || name_lower.contains("wordcount")
            || name_lower.contains("response length");
        let body_is_zishu_var = body_lower.contains("setvar::zishuyaoqiu")
            || body_lower.contains("setglobalvar::zishuyaoqiu")
            || (body_lower.contains("setvar::")
                && (body_lower.contains("字数") || body_lower.contains("now_plot")));

        if body_is_zishu_var
            && let Some(ref re) = setvar_re
        {
            let replaced = re.replace_all(raw_body, |caps: &regex::Captures| {
                let macro_kind = caps.get(1).map(|m| m.as_str()).unwrap_or("setvar");
                let var_name = caps.get(2).map(|m| m.as_str().trim()).unwrap_or("zishuyaoqiu");
                format!(
                    "{{{{{macro_kind}::{var_name}:: \n- **每次回复的正文字数(只算now_plot内的)**: 不小于 {min_words}字 }}}}"
                )
            });
            if replaced.as_ref() != raw_body {
                p.content = Some(replaced.into_owned());
                overridden += 1;
                continue;
            }
        }

        if name_is_word_count
            && !p.system_prompt.unwrap_or(false)
            && raw_body.chars().count() <= 800
        {
            p.content = Some(format!(
                "- **每次回复的正文字数（若使用 <now_plot> 则仅计算 <now_plot> 内正文）**：不小于 {min_words} 字。"
            ));
            overridden += 1;
        }
    }
    overridden
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    let mut out = String::new();
    for (idx, ch) in s.chars().enumerate() {
        if idx >= max_chars {
            out.push('…');
            break;
        }
        out.push(ch);
    }
    out
}

/// Builds a full-context, user-perspective Impersonate prompt that reads the active conversation
/// history within the preset's real context budget and adapts dynamically to the current scene's
/// atmosphere and player tone — while staying strictly concise (<=100 chars) and bypassing
/// 3000-word narrator presets, formatting tags, extension prompts, and quick word-count buttons.
#[allow(clippy::too_many_arguments)]
fn build_impersonate_assembled_prompt(
    chat_messages: &[StoredMessage],
    character: Option<&rst_assets::CharacterCard>,
    persona_desc: Option<&str>,
    chat_summary: Option<&str>,
    author_note: Option<&str>,
    char_name: &str,
    user_name: &str,
    max_context_hint: usize,
    tokenizer: TokenizerKind,
) -> AssembledPrompt {
    // Honor the user's real preset context window (capped sensibly at 128k tokens for fast Impersonate
    // latency while still reading dozens/hundreds of full floors on large-context cloud models).
    let max_context = max_context_hint.clamp(4_096, 128_000);
    let reply_reserve: usize = 600;

    let user_samples: Vec<String> = chat_messages
        .iter()
        .filter(|m| !m.is_hidden && m.role == "user")
        .map(|m| strip_markup_for_impersonate(&m.content))
        .filter(|s| !s.is_empty())
        .rev()
        .take(10)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .map(|s| format!("- {}", truncate_chars(&s.replace('\n', " "), 160)))
        .collect();

    let mut sys_parts = vec![format!(
        "你是玩家「{user_name}」的发言代写助手。请通读下方完整上下文剧情，完全站在玩家「{user_name}」的视角，贴合**当前这一幕的实时语境、氛围与玩家最近几轮的说话口吻**，代写一条可以直接放进输入框发送的简短回复。\n\
         必须严格遵守以下四条铁律：\n\
         1. **字数严格控制在 100 字以内**（建议 20~95 字），简明自然，绝不要写成几百上千字的长篇小说。\n\
         2. **跟随当前上下文语境与口吻**：根据当前场景气氛（紧张对峙、日常闲聊、试探交易、情绪波动等）以及玩家近期的句式长短、人称、用词习惯灵活调整口吻，自然承接上一楼刚发生的事。\n\
         3. **只写「{user_name}」本人的言行或指令**：绝不要替其他角色（如 {char_name} 或任何 NPC）说话、做反应或替旁白继续往下推剧情。\n\
         4. **纯净文本直出**：严禁输出 `<scene_time>`、`<now_plot>`、`<summary>`、`<action>`、`<think>`、引号包裹整段、角色名前缀（如「{user_name}：」）或任何解释性元话语。"
    )];

    if let Some(p_desc) = persona_desc.map(str::trim).filter(|s| !s.is_empty()) {
        sys_parts.push(format!(
            "【玩家「{user_name}」人设简介】\n{}",
            truncate_chars(p_desc, 600)
        ));
    }

    if let Some(card) = character {
        let brief = if !card.data.scenario.trim().is_empty() {
            card.data.scenario.trim()
        } else {
            card.data.description.trim()
        };
        if !brief.is_empty() {
            sys_parts.push(format!(
                "【当前故事背景概要（{char_name}）】\n{}",
                truncate_chars(brief, 500)
            ));
        }
    }

    if let Some(summary_text) = chat_summary.map(str::trim).filter(|s| !s.is_empty()) {
        sys_parts.push(format!(
            "【前情剧情摘要】\n{}",
            truncate_chars(summary_text, 1200)
        ));
    }

    if let Some(note_text) = author_note.map(str::trim).filter(|s| !s.is_empty()) {
        sys_parts.push(format!(
            "【当前作者注 / 场景基调】\n{}",
            truncate_chars(note_text, 400)
        ));
    }

    if !user_samples.is_empty() {
        sys_parts.push(format!(
            "【玩家「{user_name}」近期真实发言风格参考（越靠后越代表当前实时口吻）】\n{}",
            user_samples.join("\n")
        ));
    }

    let head_sys = PromptMessage {
        role: PromptRole::System,
        content: sys_parts.join("\n\n"),
        name: None,
        images: Vec::new(),
    };
    let tail_sys = PromptMessage {
        role: PromptRole::System,
        content: format!(
            "请结合以上完整上下文与当前这一幕的实时语境，站在玩家「{user_name}」的角度，直接输出下一句最符合其当前口吻的回复（严格 100 字以内，纯文本直出，不要写后续剧情或替他人反应）："
        ),
        name: None,
        images: Vec::new(),
    };

    let fixed_tokens = count_tokens(&head_sys.content, tokenizer)
        + count_tokens(&tail_sys.content, tokenizer)
        + 16;
    let history_budget = max_context.saturating_sub(reply_reserve + fixed_tokens);

    // Collect visible cleaned turns from newest to oldest until the real context budget fills up
    let visible_turns: Vec<(PromptRole, String, String)> = chat_messages
        .iter()
        .filter(|m| !m.is_hidden)
        .filter_map(|m| {
            let clean = strip_markup_for_impersonate(&m.content);
            if clean.is_empty() {
                return None;
            }
            let role = match m.role.as_str() {
                "user" => PromptRole::User,
                "system" => PromptRole::System,
                _ => PromptRole::Assistant,
            };
            Some((role, m.name.clone(), clean))
        })
        .collect();

    let mut chosen_rev: Vec<PromptMessage> = Vec::new();
    let mut used_history_tokens: usize = 0;
    let mut trimmed_messages: usize = 0;

    for (idx_from_end, (role, name, clean)) in visible_turns.into_iter().rev().enumerate() {
        let msg_tokens = count_tokens(&clean, tokenizer) + 6;
        // Always include at least the latest 2 turns (even on tiny context windows), then fill up to budget
        if idx_from_end >= 2 && used_history_tokens + msg_tokens > history_budget {
            trimmed_messages += 1;
            continue;
        }
        used_history_tokens += msg_tokens;
        chosen_rev.push(PromptMessage {
            role,
            content: clean,
            name: Some(name),
            images: Vec::new(),
        });
    }
    chosen_rev.reverse();

    let mut messages = Vec::with_capacity(chosen_rev.len() + 2);
    messages.push(head_sys);
    messages.extend(chosen_rev);
    messages.push(tail_sys);

    AssembledPrompt {
        messages,
        sections: Vec::new(),
        triggered_worldinfo: Vec::new(),
        worldinfo_tokens: 0,
        worldinfo_budget: 0,
        worldinfo_skipped_by_budget: 0,
        breakdown: ContextBreakdown {
            preset: fixed_tokens,
            chat_history: used_history_tokens,
            ..ContextBreakdown::default()
        },
        total_tokens: fixed_tokens + used_history_tokens,
        max_context: max_context as u32,
        max_tokens: 480,
        trimmed_messages,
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

    let mut preset = if let Some(ref pid) = params.preset_id {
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

    // Dedicated full-context Impersonate pipeline: reads current chat history within preset's real
    // context budget and adapts to current-scene tone <= 100 chars, while bypassing 3000-word narrator
    // presets, formatting tags, extension prompts, and quick word-count buttons.
    if matches!(action, ResolvedGenerationAction::Impersonate) {
        let active_summary = state
            .storage
            .get_chat_summary(&params.chat_id)
            .ok()
            .filter(|s| s.enabled && !s.text.trim().is_empty())
            .map(|s| s.text);
        let active_note = params
            .author_note
            .as_ref()
            .filter(|n| !n.content.trim().is_empty())
            .map(|n| n.content.as_str());
        let max_ctx_hint = preset.openai_max_context.unwrap_or(32_768) as usize;
        let assembled = build_impersonate_assembled_prompt(
            &chat.messages,
            character.as_ref(),
            persona.as_ref().map(|p| p.description.as_str()),
            active_summary.as_deref(),
            active_note,
            &char_name,
            &user_name,
            max_ctx_hint,
            params.tokenizer,
        );
        return Ok(PreparedPromptBundle {
            assembled,
            preset,
            char_name,
            user_name,
            action,
        });
    }

    // Layer 1 Quick Word-Count Override: rewrite preset word-count modules in-memory (strict priority over preset!)
    let effective_min_words = params.min_word_count.filter(|&n| n >= 100);
    if let Some(min_words) = effective_min_words {
        apply_word_count_override_to_preset(&mut preset, min_words);
    }

    // For in-place `RegenerateSwipe`, exclude ONLY the physical tail assistant floor from prompt history
    // so the model writes a fresh swipe for that exact floor. When `regenerate` fell back to `AppendNew`
    // (because the tail is a user turn) or during `ContinueNewFloor`, keep ALL messages intact.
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

    if matches!(action, ResolvedGenerationAction::ContinueNewFloor) {
        let custom_nudge = preset
            .continue_nudge_prompt
            .clone()
            .filter(|s| !s.trim().is_empty());
        let nudge = match custom_nudge {
            Some(c) => format!(
                "[续写模式 · 新增下一楼层]\n{c}\n请紧接上一条回复的结尾自然推进后续剧情，不要重复上一条已写内容，并完整遵守当前预设的正文排版标签（如 <scene_time>、<now_plot>、<summary>）与篇幅要求。"
            ),
            None => "[续写模式 · 新增下一楼层] 请紧接上一条回复的结尾自然续写并继续推进后续剧情，不要重复上一条已经写过的段落或对话；同时完整遵守当前预设的正文排版标签（如 <scene_time>、<now_plot>、<summary>）与字数要求。".to_string(),
        };
        history_turns.push(ChatTurnInput {
            role: PromptRole::System,
            name: "System".to_string(),
            content: nudge,
            is_hidden: false,
        });
    }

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
        let ext_tokens = count_tokens(&ext_p.value, params.tokenizer);
        assembled.breakdown.extensions += ext_tokens + 4;
        assembled.total_tokens += ext_tokens + 4;
        let preview: String = ext_p.value.chars().take(140).collect();
        assembled.sections.push(PromptSectionTrace {
            identifier: format!("ext:{}", ext_p.key),
            name: format!("Extension ({})", ext_p.key),
            role,
            tokens: ext_tokens,
            char_len: ext_p.value.chars().count(),
            preview,
        });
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
        let doc_tokens = count_tokens(&docs, params.tokenizer);
        assembled.breakdown.extensions += doc_tokens + 4;
        assembled.total_tokens += doc_tokens + 4;
        assembled.sections.push(PromptSectionTrace {
            identifier: "text_attachments".to_string(),
            name: "Text Attachments".to_string(),
            role: PromptRole::System,
            tokens: doc_tokens,
            char_len: docs.chars().count(),
            preview: docs.chars().take(140).collect(),
        });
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
                let rag_content = format!("[Recalled Memory (RAG)]\n{recalled}");
                let rag_tokens = count_tokens(&rag_content, params.tokenizer);
                assembled.breakdown.extensions += rag_tokens + 4;
                assembled.total_tokens += rag_tokens + 4;
                assembled.sections.push(PromptSectionTrace {
                    identifier: "rag_memory".to_string(),
                    name: "Vector RAG Recall".to_string(),
                    role: PromptRole::System,
                    tokens: rag_tokens,
                    char_len: rag_content.chars().count(),
                    preview: rag_content.chars().take(140).collect(),
                });
                let idx = assembled.messages.len().saturating_sub(rag.depth as usize);
                assembled.messages.insert(
                    idx,
                    PromptMessage {
                        role: PromptRole::System,
                        content: rag_content,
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

    // Layer 2 Quick Word-Count Override: highest-priority `@D0` segment-quota directive covering ALL presets
    if let Some(min_words) = effective_min_words {
        let wc_content = build_word_count_d0_directive(min_words);
        let wc_tokens = count_tokens(&wc_content, params.tokenizer);
        assembled.breakdown.preset += wc_tokens + 4;
        assembled.total_tokens += wc_tokens + 4;
        assembled.sections.push(PromptSectionTrace {
            identifier: "word_count_d0".to_string(),
            name: "Word Count Directive (@D0)".to_string(),
            role: PromptRole::System,
            tokens: wc_tokens,
            char_len: wc_content.chars().count(),
            preview: wc_content.chars().take(140).collect(),
        });
        let directive = PromptMessage {
            role: PromptRole::System,
            content: wc_content,
            name: None,
            images: Vec::new(),
        };
        // Insert just before a trailing assistant prefill if one exists, else at the very end
        let insert_pos = if assembled
            .messages
            .last()
            .is_some_and(|m| m.role == PromptRole::Assistant)
        {
            assembled.messages.len().saturating_sub(1)
        } else {
            assembled.messages.len()
        };
        assembled.messages.insert(insert_pos, directive);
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

    let mut llm_cfg = resolve_llm_config(&state, &payload.llm, &bundle.preset);
    // Apply action-specific token caps / floors:
    // - Impersonate: keep output crisp & concise (allow headroom for reasoning models while instructing <=100 chars)
    // - Quick Word-Count Override: raise `max_tokens` floor so high targets (e.g. 4000+) never truncate early
    if matches!(bundle.action, ResolvedGenerationAction::Impersonate) {
        llm_cfg.max_tokens = Some(llm_cfg.max_tokens.unwrap_or(600).min(600));
    } else if let Some(min_words) = payload.prompt.min_word_count.filter(|&n| n >= 100) {
        let safe_floor = compute_word_count_max_tokens_floor(min_words, llm_cfg.show_thoughts);
        if llm_cfg.max_tokens.unwrap_or(0) < safe_floor {
            llm_cfg.max_tokens = Some(safe_floor);
        }
    }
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
                ResolvedGenerationAction::AppendNew
                | ResolvedGenerationAction::ContinueNewFloor => storage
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

        let final_text = if matches!(bundle.action, ResolvedGenerationAction::Impersonate) {
            sanitize_impersonate_output(&text_acc, &bundle.user_name)
        } else {
            text_acc
        };

        let done_payload = json!({
            "aborted": aborted,
            "mode": mode,
            "action": bundle.action.as_wire_str(),
            "target_message_id": bundle.action.target_message_id(),
            "text": final_text,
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
    fn continue_on_tail_assistant_creates_new_floor_below() {
        let msgs = vec![
            mk_msg(10, 0, "assistant", "开场白", None),
            mk_msg(11, 1, "user", "魔王降临", None),
            mk_msg(12, 2, "assistant", "前半段正文", Some("原思考")),
        ];
        let action = resolve_generation_action("continue", &msgs).expect("should resolve");
        assert_eq!(action, ResolvedGenerationAction::ContinueNewFloor);
        assert_eq!(action.as_wire_str(), "append");
        assert_eq!(action.target_message_id(), None);
    }

    #[test]
    fn word_count_override_rewrites_setvar_zishuyaoqiu_and_standalone_modules() {
        let mut preset = ChatCompletionPreset::from_json_str(
            r#"{
                "prompts": [
                    {
                        "identifier": "zishu",
                        "name": "⚙️字数",
                        "role": "system",
                        "content": "{{setvar::zishuyaoqiu:: \n- **每次回复的正文字数(只算now_plot内的)**: 不小于 3000字 }}\n"
                    },
                    {
                        "identifier": "plain_wc",
                        "name": "字数要求",
                        "role": "system",
                        "content": "每次回复不少于 1500 字"
                    }
                ]
            }"#,
        )
        .expect("preset");

        let count = apply_word_count_override_to_preset(&mut preset, 4000);
        assert_eq!(count, 2);
        let p0 = preset.prompts[0].content.as_deref().unwrap_or("");
        let p1 = preset.prompts[1].content.as_deref().unwrap_or("");
        assert!(p0.contains("setvar::zishuyaoqiu"));
        assert!(p0.contains("4000字"));
        assert!(!p0.contains("3000字"));
        assert!(p1.contains("4000"));
    }

    #[test]
    fn d0_word_count_directive_uses_segment_quotas_and_reasoning_token_floor() {
        let d4000 = build_word_count_d0_directive(4000);
        assert!(d4000.contains("4000 字以上"));
        assert!(d4000.contains("4 个连贯叙事小节"));
        assert!(d4000.contains("≥ 1000 字"));
        assert!(d4000.contains("<now_plot>"));

        let d2000 = build_word_count_d0_directive(2000);
        assert!(d2000.contains("3 个连贯叙事小节"));

        let d1000 = build_word_count_d0_directive(1000);
        assert!(d1000.contains("2 个连贯叙事小节"));

        let d8000 = build_word_count_d0_directive(8000);
        assert!(d8000.contains("7 个连贯叙事小节"));

        assert_eq!(compute_word_count_max_tokens_floor(4000, true), 12_800);
        assert_eq!(compute_word_count_max_tokens_floor(4000, false), 8_800);
        assert_eq!(compute_word_count_max_tokens_floor(20_000, true), 24_576);
    }

    #[test]
    fn impersonate_prompt_reads_full_context_within_budget_and_strips_narrator_tags() {
        let mut msgs = Vec::new();
        for i in 0..16 {
            let role = if i % 2 == 0 { "assistant" } else { "user" };
            let text = if role == "assistant" {
                format!("<scene_time>2026-09-17T14:{i:02}|星期四|昼|晴</scene_time><now_plot>第{i}楼剧情推进。</now_plot><summary>摘要{i}</summary>")
            } else {
                format!("第{i}楼玩家发言：把剑放下，我给你三个选择。")
            };
            msgs.push(mk_msg(i as i64 + 1, i as i64, role, &text, None));
        }
        let prompt = build_impersonate_assembled_prompt(
            &msgs,
            None,
            Some("冷酷旅人"),
            Some("前情摘要：双方曾在城门立下赌约。"),
            None,
            "世界之魂",
            "旅人",
            65_536,
            TokenizerKind::default(),
        );
        assert!(prompt.messages[0].content.contains("100 字以内"));
        assert!(prompt.messages[0].content.contains("当前这一幕的实时语境"));
        assert!(prompt.messages[0].content.contains("前情摘要：双方曾在城门立下赌约。"));
        assert!(prompt.messages[0].content.contains("第15楼玩家发言"));
        // All 16 turns fit comfortably inside 65,536 context (NOT capped at 10!)
        assert_eq!(prompt.messages.len(), 16 + 2);
        assert_eq!(prompt.trimmed_messages, 0);
        assert!(!prompt.messages[1].content.contains("<scene_time>"));
        assert!(!prompt.messages[1].content.contains("<summary>"));
        assert_eq!(
            sanitize_impersonate_output("<now_plot>旅人：我没耐心等了。</now_plot>", "旅人"),
            "我没耐心等了。"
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
