use serde::{Deserialize, Serialize};

use rst_assets::{
    CharacterCard, ChatCompletionPreset, PersonaRecord, RegexScript, Worldbook, regex_placement,
};

use crate::macros::{MacroContext, expand_macros};
use crate::regex_engine::apply_prompt_regex_scripts;
use crate::tokenizer::{TokenizerKind, count_tokens};
use crate::worldinfo::{DepthInjection, TriggeredEntryTrace, WorldInfoConfig, evaluate_worldbooks};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PromptRole {
    System,
    User,
    Assistant,
}

impl PromptRole {
    pub fn from_opt_str(raw: Option<&str>) -> Self {
        match raw.map(str::trim).map(str::to_ascii_lowercase).as_deref() {
            Some("user") => Self::User,
            Some("assistant") => Self::Assistant,
            _ => Self::System,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImageAttachment {
    pub mime_type: String,
    pub base64_data: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PromptMessage {
    pub role: PromptRole,
    pub content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub images: Vec<ImageAttachment>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PromptSectionTrace {
    pub identifier: String,
    pub name: String,
    pub role: PromptRole,
    pub tokens: usize,
    pub char_len: usize,
    pub preview: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthorNoteConfig {
    pub content: String,
    pub depth: u32,
    pub role: PromptRole,
}

#[derive(Debug, Clone)]
pub struct ChatTurnInput {
    pub role: PromptRole,
    pub name: String,
    pub content: String,
    pub is_hidden: bool,
}

pub struct PromptAssemblyInput<'a> {
    pub preset: &'a ChatCompletionPreset,
    pub character: Option<&'a CharacterCard>,
    pub persona: Option<&'a PersonaRecord>,
    pub worldbooks: Vec<(&'a str, &'a Worldbook)>,
    pub chat_history: &'a [ChatTurnInput],
    pub author_note: Option<&'a AuthorNoteConfig>,
    pub regex_scripts: &'a [RegexScript],
    pub tokenizer: TokenizerKind,
    pub macro_ctx: MacroContext,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ContextBreakdown {
    pub preset: usize,
    pub character: usize,
    pub worldinfo: usize,
    pub persona: usize,
    pub author_note: usize,
    pub extensions: usize,
    pub chat_history: usize,
    pub other: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssembledPrompt {
    pub messages: Vec<PromptMessage>,
    pub sections: Vec<PromptSectionTrace>,
    pub triggered_worldinfo: Vec<TriggeredEntryTrace>,
    #[serde(default)]
    pub worldinfo_tokens: usize,
    #[serde(default)]
    pub worldinfo_budget: usize,
    #[serde(default)]
    pub worldinfo_skipped_by_budget: usize,
    #[serde(default)]
    pub breakdown: ContextBreakdown,
    pub total_tokens: usize,
    pub max_context: u32,
    pub max_tokens: u32,
    pub trimmed_messages: usize,
}

#[derive(Debug, Clone)]
struct TaggedMessage {
    identifier: String,
    name: String,
    msg: PromptMessage,
}

/// Assembles a Chat Completion message sequence matching SillyTavern's Prompt Manager:
/// - Resolves `prompt_order` (100001 / 100000 / fallback)
/// - Expands standard markers (`worldInfoBefore`, `personaDescription`, `charDescription`,
///   `charPersonality`, `scenario`, `dialogueExamples`, `worldInfoAfter`, `chatHistory`)
/// - Injects in-chat depth prompts (`injection_position == 1`), World Info `@D`, Author's Note
/// - Trims oldest chat history turns when exceeding `max_context - max_tokens`
/// - Optionally squashes adjacent system messages when `squash_system_messages` is enabled
pub fn assemble_chat_prompt(input: PromptAssemblyInput<'_>) -> AssembledPrompt {
    let mut macro_ctx = input.macro_ctx;
    let tokenizer = input.tokenizer;

    let max_context = input.preset.openai_max_context.unwrap_or(16_384).max(512);
    let max_tokens = input
        .preset
        .openai_max_tokens
        .unwrap_or(1024)
        .min(max_context / 2);
    let prompt_budget = (max_context.saturating_sub(max_tokens)) as usize;

    // Populate macro context from character, persona, and visible chat history.
    let visible_turns: Vec<&ChatTurnInput> = input
        .chat_history
        .iter()
        .filter(|m| !m.is_hidden && !m.content.is_empty())
        .collect();

    if let Some(card) = input.character {
        if macro_ctx.char_name.is_empty() {
            macro_ctx.char_name = card.data.name.clone();
        }
        macro_ctx.description = card.data.description.clone();
        macro_ctx.personality = card.data.personality.clone();
        macro_ctx.scenario = card.data.scenario.clone();
    }
    if let Some(persona) = input.persona {
        if macro_ctx.user_name.is_empty() {
            macro_ctx.user_name = persona.name.clone();
        }
        macro_ctx.persona = persona.description.clone();
    }
    if macro_ctx.user_name.is_empty() {
        macro_ctx.user_name = "User".to_string();
    }
    if let Some(last) = visible_turns.last() {
        macro_ctx.last_message = last.content.clone();
    }
    if let Some(last_u) = visible_turns
        .iter()
        .rev()
        .find(|m| m.role == PromptRole::User)
    {
        macro_ctx.last_user_message = last_u.content.clone();
    }
    if let Some(last_a) = visible_turns
        .iter()
        .rev()
        .find(|m| m.role == PromptRole::Assistant)
    {
        macro_ctx.last_char_message = last_a.content.clone();
    }

    // Evaluate active worldbooks against visible chat messages using SillyTavern's
    // context-scaled budget (25% of `max_context`) rather than legacy per-file Chub caps.
    let wi_messages: Vec<String> = visible_turns.iter().map(|m| m.content.clone()).collect();
    let wi_cfg = WorldInfoConfig {
        max_context: max_context as usize,
        budget_percent: 25,
        tokenizer,
        wi_format: input
            .preset
            .wi_format
            .clone()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "{0}".to_string()),
        ..Default::default()
    };
    let wi_eval = evaluate_worldbooks(&input.worldbooks, &wi_messages, &wi_cfg, &mut macro_ctx);

    let resolved = input.preset.resolve_prompts(None);

    // Collect in-chat depth injections from preset (`injection_position == 1`), World Info `@D`,
    // Character Depth Prompt (`extensions.depth_prompt`), and Author's Note.
    let mut breakdown = ContextBreakdown::default();
    let mut depth_injections: Vec<DepthInjection> = wi_eval.at_depth.clone();
    for wi_d in &wi_eval.at_depth {
        breakdown.worldinfo += count_tokens(&wi_d.content, tokenizer) + 4;
    }

    if let Some(card) = input.character
        && let Some(dp) = card
            .data
            .extensions
            .get("depth_prompt")
            .and_then(|v| v.as_object())
        && let Some(raw_dp) = dp.get("prompt").and_then(|v| v.as_str())
        && !raw_dp.trim().is_empty()
    {
        let dp_depth = dp
            .get("depth")
            .and_then(|v| v.as_u64())
            .map(|n| n.min(999) as u32)
            .unwrap_or(4);
        let dp_role = match dp.get("role") {
            Some(v) if v.is_u64() => match v.as_u64() {
                Some(1) => PromptRole::User,
                Some(2) => PromptRole::Assistant,
                _ => PromptRole::System,
            },
            Some(v) => PromptRole::from_opt_str(v.as_str()),
            None => PromptRole::System,
        };
        let expanded = expand_macros(raw_dp, &mut macro_ctx);
        if !expanded.trim().is_empty() {
            breakdown.character += count_tokens(&expanded, tokenizer) + 4;
            depth_injections.push(DepthInjection {
                depth: dp_depth,
                order: 100,
                role: dp_role,
                content: expanded,
                comment: "Character Depth Prompt".to_string(),
            });
        }
    }

    // Inject Persona description at depth (`position == 4`) or around Author's Note (`position == 2 | 3`)
    if let Some(p) = input.persona
        && !p.description.trim().is_empty()
        && p.position == 4
    {
        let p_role = match p.role {
            1 => PromptRole::User,
            2 => PromptRole::Assistant,
            _ => PromptRole::System,
        };
        let expanded = expand_macros(&p.description, &mut macro_ctx);
        if !expanded.trim().is_empty() {
            breakdown.persona += count_tokens(&expanded, tokenizer) + 4;
            depth_injections.push(DepthInjection {
                depth: p.depth,
                order: 100,
                role: p_role,
                content: expanded,
                comment: "Persona Description (@D)".to_string(),
            });
        }
    }

    let persona_top_an = input
        .persona
        .filter(|p| p.position == 2 && !p.description.trim().is_empty())
        .map(|p| expand_macros(&p.description, &mut macro_ctx));
    let persona_bottom_an = input
        .persona
        .filter(|p| p.position == 3 && !p.description.trim().is_empty())
        .map(|p| expand_macros(&p.description, &mut macro_ctx));

    if input.author_note.is_some()
        || persona_top_an.is_some()
        || persona_bottom_an.is_some()
        || !wi_eval.before_an.is_empty()
        || !wi_eval.after_an.is_empty()
    {
        let mut an_parts = Vec::new();
        if let Some(top) = persona_top_an
            && !top.trim().is_empty()
        {
            breakdown.persona += count_tokens(&top, tokenizer);
            an_parts.push(top);
        }
        if !wi_eval.before_an.is_empty() {
            let joined = wi_eval.before_an.join("\n");
            breakdown.worldinfo += count_tokens(&joined, tokenizer);
            an_parts.push(joined);
        }
        if let Some(an) = input.author_note
            && !an.content.trim().is_empty()
        {
            let expanded = expand_macros(&an.content, &mut macro_ctx);
            breakdown.author_note += count_tokens(&expanded, tokenizer) + 4;
            an_parts.push(expanded);
        }
        if !wi_eval.after_an.is_empty() {
            let joined = wi_eval.after_an.join("\n");
            breakdown.worldinfo += count_tokens(&joined, tokenizer);
            an_parts.push(joined);
        }
        if let Some(bottom) = persona_bottom_an
            && !bottom.trim().is_empty()
        {
            breakdown.persona += count_tokens(&bottom, tokenizer);
            an_parts.push(bottom);
        }
        if !an_parts.is_empty() {
            depth_injections.push(DepthInjection {
                depth: input.author_note.map(|a| a.depth).unwrap_or(4),
                order: 100,
                role: input
                    .author_note
                    .map(|a| a.role)
                    .unwrap_or(PromptRole::System),
                content: an_parts.join("\n"),
                comment: "Author's Note".to_string(),
            });
        }
    }

    // Separate relative prompts before and after `chatHistory`.
    let mut before_history: Vec<TaggedMessage> = Vec::new();
    let mut after_history: Vec<TaggedMessage> = Vec::new();
    let mut seen_chat_history = false;

    for entry in resolved {
        if !entry.enabled {
            continue;
        }
        let item = entry.item;

        if item.identifier == "chatHistory" {
            seen_chat_history = true;
            continue;
        }

        // In-chat depth prompt (`injection_position == 1`)
        if item.injection_position == Some(1) && !item.marker.unwrap_or(false) {
            if let Some(raw_content) = item.content.as_deref() {
                let expanded = expand_macros(raw_content, &mut macro_ctx);
                if !expanded.trim().is_empty() {
                    breakdown.preset += count_tokens(&expanded, tokenizer) + 4;
                    depth_injections.push(DepthInjection {
                        depth: item.injection_depth.unwrap_or(4),
                        order: item.injection_order.unwrap_or(100),
                        role: PromptRole::from_opt_str(item.role.as_deref()),
                        content: expanded,
                        comment: if item.name.is_empty() {
                            item.identifier.clone()
                        } else {
                            item.name.clone()
                        },
                    });
                }
            }
            continue;
        }

        let target_vec = if seen_chat_history {
            &mut after_history
        } else {
            &mut before_history
        };

        let maybe_text = resolve_marker_or_content(
            &item.identifier,
            item.content.as_deref(),
            input.character,
            input.persona,
            input.preset,
            &wi_eval,
            &mut macro_ctx,
        );

        if let Some(content) = maybe_text
            && !content.trim().is_empty()
        {
            let seg_tok = count_tokens(&content, tokenizer) + 4;
            match item.identifier.as_str() {
                "worldInfoBefore" | "worldInfoAfter" => breakdown.worldinfo += seg_tok,
                "personaDescription" => breakdown.persona += seg_tok,
                "charDescription" | "charPersonality" | "scenario" | "dialogueExamples" => {
                    breakdown.character += seg_tok;
                }
                _ => breakdown.preset += seg_tok,
            }
            target_vec.push(TaggedMessage {
                identifier: item.identifier.clone(),
                name: if item.name.is_empty() {
                    item.identifier
                } else {
                    item.name
                },
                msg: PromptMessage {
                    role: PromptRole::from_opt_str(item.role.as_deref()),
                    content,
                    name: None,
                    images: Vec::new(),
                },
            });
        }
    }

    // Character post-history instructions (if present and not empty)
    if let Some(card) = input.character
        && !card.data.post_history_instructions.trim().is_empty()
    {
        let expanded = expand_macros(&card.data.post_history_instructions, &mut macro_ctx);
        if !expanded.trim().is_empty() {
            breakdown.character += count_tokens(&expanded, tokenizer) + 4;
            after_history.push(TaggedMessage {
                identifier: "post_history_instructions".to_string(),
                name: "Post-History Instructions".to_string(),
                msg: PromptMessage {
                    role: PromptRole::System,
                    content: expanded,
                    name: None,
                    images: Vec::new(),
                },
            });
        }
    }

    // Compute fixed token overhead from non-history prompts + depth injections.
    let fixed_tokens: usize = before_history
        .iter()
        .chain(after_history.iter())
        .map(|t| count_tokens(&t.msg.content, tokenizer) + 4)
        .sum::<usize>()
        + depth_injections
            .iter()
            .map(|d| count_tokens(&d.content, tokenizer) + 4)
            .sum::<usize>();

    // Select as many recent visible chat messages as fit inside remaining context budget.
    let history_budget = prompt_budget.saturating_sub(fixed_tokens);
    let mut kept_turns_rev: Vec<TaggedMessage> = Vec::new();
    let mut history_tokens = 0usize;
    let mut trimmed_messages = 0usize;

    for (rev_idx, turn) in visible_turns.iter().rev().enumerate() {
        let mut expanded = expand_macros(&turn.content, &mut macro_ctx);
        if !input.regex_scripts.is_empty() {
            let placement = match turn.role {
                PromptRole::User => regex_placement::USER_INPUT,
                PromptRole::Assistant => regex_placement::AI_OUTPUT,
                PromptRole::System => regex_placement::WORLD_INFO,
            };
            expanded = apply_prompt_regex_scripts(
                &expanded,
                input.regex_scripts,
                placement,
                Some(rev_idx as u32),
                &mut macro_ctx,
            );
        }
        let tok = count_tokens(&expanded, tokenizer) + 4;
        if rev_idx > 0 && history_tokens + tok > history_budget {
            trimmed_messages = visible_turns.len() - rev_idx;
            break;
        }
        history_tokens += tok;
        kept_turns_rev.push(TaggedMessage {
            identifier: "chatHistory".to_string(),
            name: format!("Chat ({})", turn.name),
            msg: PromptMessage {
                role: turn.role,
                content: expanded,
                name: None,
                images: Vec::new(),
            },
        });
    }
    kept_turns_rev.reverse();
    breakdown.chat_history = history_tokens;
    let mut history_msgs = kept_turns_rev;

    // Sort depth injections deterministically by `(depth DESC, order ASC)` and insert at `len - depth`.
    depth_injections.sort_by_key(|d| (std::cmp::Reverse(d.depth), d.order));
    for inj in depth_injections {
        let insert_idx = history_msgs.len().saturating_sub(inj.depth as usize);
        history_msgs.insert(
            insert_idx,
            TaggedMessage {
                identifier: format!("depth@{}", inj.depth),
                name: inj.comment,
                msg: PromptMessage {
                    role: inj.role,
                    content: inj.content,
                    name: None,
                    images: Vec::new(),
                },
            },
        );
    }

    // Assemble final linear sequence.
    let mut combined =
        Vec::with_capacity(before_history.len() + history_msgs.len() + after_history.len());
    combined.extend(before_history);
    combined.extend(history_msgs);
    combined.extend(after_history);

    // Optional `squash_system_messages` (merge consecutive system blocks as SillyTavern does).
    let final_tagged = if input.preset.squash_system_messages.unwrap_or(false) {
        squash_adjacent_system(combined)
    } else {
        combined
    };

    let mut messages = Vec::with_capacity(final_tagged.len());
    let mut sections = Vec::with_capacity(final_tagged.len());
    let mut total_tokens = 0usize;

    for item in final_tagged {
        let tokens = count_tokens(&item.msg.content, tokenizer);
        total_tokens += tokens + 4;
        let preview: String = item.msg.content.chars().take(140).collect();
        sections.push(PromptSectionTrace {
            identifier: item.identifier,
            name: item.name,
            role: item.msg.role,
            tokens,
            char_len: item.msg.content.chars().count(),
            preview,
        });
        messages.push(item.msg);
    }

    AssembledPrompt {
        messages,
        sections,
        triggered_worldinfo: wi_eval.triggered,
        worldinfo_tokens: wi_eval.total_tokens,
        worldinfo_budget: wi_eval.budget_tokens,
        worldinfo_skipped_by_budget: wi_eval.skipped_by_budget,
        breakdown,
        total_tokens,
        max_context,
        max_tokens,
        trimmed_messages,
    }
}

fn resolve_marker_or_content(
    identifier: &str,
    raw_content: Option<&str>,
    character: Option<&CharacterCard>,
    persona: Option<&PersonaRecord>,
    preset: &ChatCompletionPreset,
    wi_eval: &crate::worldinfo::WorldInfoEvaluation,
    macro_ctx: &mut MacroContext,
) -> Option<String> {
    match identifier {
        "worldInfoBefore" => {
            if wi_eval.before_char.is_empty() {
                None
            } else {
                Some(wi_eval.before_char.join("\n"))
            }
        }
        "worldInfoAfter" => {
            if wi_eval.after_char.is_empty() {
                None
            } else {
                Some(wi_eval.after_char.join("\n"))
            }
        }
        "personaDescription" => persona
            .filter(|p| p.position == 0 && !p.description.trim().is_empty())
            .map(|p| expand_macros(&p.description, macro_ctx)),
        "charDescription" => character
            .filter(|c| !c.data.description.trim().is_empty())
            .map(|c| expand_macros(&c.data.description, macro_ctx)),
        "charPersonality" => character
            .filter(|c| !c.data.personality.trim().is_empty())
            .map(|c| {
                let formatted = apply_format_template(
                    preset.personality_format.as_deref(),
                    "{{personality}}",
                    &c.data.personality,
                );
                expand_macros(&formatted, macro_ctx)
            }),
        "scenario" => character
            .filter(|c| !c.data.scenario.trim().is_empty())
            .map(|c| {
                let formatted = apply_format_template(
                    preset.scenario_format.as_deref(),
                    "{{scenario}}",
                    &c.data.scenario,
                );
                expand_macros(&formatted, macro_ctx)
            }),
        "dialogueExamples" => {
            let mut parts = Vec::new();
            if !wi_eval.before_examples.is_empty() {
                parts.push(wi_eval.before_examples.join("\n"));
            }
            if let Some(c) = character
                && !c.data.mes_example.trim().is_empty()
            {
                parts.push(expand_macros(&c.data.mes_example, macro_ctx));
            }
            if !wi_eval.after_examples.is_empty() {
                parts.push(wi_eval.after_examples.join("\n"));
            }
            if parts.is_empty() {
                None
            } else {
                Some(parts.join("\n"))
            }
        }
        "main" => {
            let base = raw_content.unwrap_or_default();
            let use_sys = preset.use_sysprompt.unwrap_or(true);
            let chosen = if use_sys
                && let Some(card) = character
                && !card.data.system_prompt.trim().is_empty()
            {
                if card.data.system_prompt.contains("{{original}}") {
                    card.data.system_prompt.replace("{{original}}", base)
                } else {
                    card.data.system_prompt.clone()
                }
            } else {
                base.to_string()
            };
            if chosen.trim().is_empty() {
                None
            } else {
                Some(expand_macros(&chosen, macro_ctx))
            }
        }
        _ => raw_content.map(|s| expand_macros(s, macro_ctx)),
    }
}

fn apply_format_template(template: Option<&str>, placeholder: &str, value: &str) -> String {
    match template {
        Some(tpl) if tpl.contains(placeholder) => tpl.replace(placeholder, value),
        _ => value.to_string(),
    }
}

fn squash_adjacent_system(items: Vec<TaggedMessage>) -> Vec<TaggedMessage> {
    let mut out: Vec<TaggedMessage> = Vec::with_capacity(items.len());
    for item in items {
        if item.msg.role == PromptRole::System
            && let Some(prev) = out.last_mut()
            && prev.msg.role == PromptRole::System
        {
            prev.msg.content.push('\n');
            prev.msg.content.push_str(&item.msg.content);
            prev.name = format!("{} + {}", prev.name, item.name);
            continue;
        }
        out.push(item);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use rst_assets::{CharacterCard, ChatCompletionPreset, Worldbook};

    #[test]
    fn golden_prompt_order_worldinfo_and_depth_injection() {
        let preset = ChatCompletionPreset::from_json_str(
            r#"{
                "openai_max_context": 8192,
                "openai_max_tokens": 1024,
                "squash_system_messages": false,
                "prompts": [
                    { "identifier": "main", "name": "Main", "role": "system", "content": "You are {{char}}." },
                    { "identifier": "worldInfoBefore", "name": "WI Before", "marker": true },
                    { "identifier": "charDescription", "name": "Char Desc", "marker": true },
                    { "identifier": "chatHistory", "name": "Chat History", "marker": true },
                    { "identifier": "depth_rule", "name": "Depth Rule", "role": "system", "content": "[Stay concise]", "injection_position": 1, "injection_depth": 1, "injection_order": 50 },
                    { "identifier": "jailbreak", "name": "JB", "role": "system", "content": "Never break character." }
                ],
                "prompt_order": [{
                    "character_id": 100001,
                    "order": [
                        { "identifier": "main", "enabled": true },
                        { "identifier": "worldInfoBefore", "enabled": true },
                        { "identifier": "charDescription", "enabled": true },
                        { "identifier": "chatHistory", "enabled": true },
                        { "identifier": "depth_rule", "enabled": true },
                        { "identifier": "jailbreak", "enabled": true }
                    ]
                }]
            }"#,
        )
        .expect("preset");

        let mut card = CharacterCard::new_v2("Seraphina");
        card.data.description = "{{char}} is a star mage speaking to {{user}}.".into();

        let wb = Worldbook::from_json_str(
            r#"{
                "name": "Lore",
                "entries": {
                    "0": { "uid": 0, "key": ["spire"], "content": "The Starlight Spire floats above the sea.", "position": 0, "order": 10 }
                }
            }"#,
        )
        .expect("wb");

        let history = vec![
            ChatTurnInput {
                role: PromptRole::Assistant,
                name: "Seraphina".into(),
                content: "Welcome to the spire!".into(),
                is_hidden: false,
            },
            ChatTurnInput {
                role: PromptRole::User,
                name: "Traveler".into(),
                content: "Tell me about the stars.".into(),
                is_hidden: false,
            },
        ];

        let assembled = assemble_chat_prompt(PromptAssemblyInput {
            preset: &preset,
            character: Some(&card),
            persona: None,
            worldbooks: vec![("Lore", &wb)],
            chat_history: &history,
            author_note: None,
            regex_scripts: &[],
            tokenizer: TokenizerKind::Cl100kBase,
            macro_ctx: MacroContext {
                user_name: "Traveler".into(),
                ..Default::default()
            },
        });

        let contents: Vec<(PromptRole, &str)> = assembled
            .messages
            .iter()
            .map(|m| (m.role, m.content.as_str()))
            .collect();

        assert_eq!(
            contents,
            vec![
                (PromptRole::System, "You are Seraphina."),
                (
                    PromptRole::System,
                    "The Starlight Spire floats above the sea."
                ),
                (
                    PromptRole::System,
                    "Seraphina is a star mage speaking to Traveler."
                ),
                (PromptRole::Assistant, "Welcome to the spire!"),
                (PromptRole::System, "[Stay concise]"),
                (PromptRole::User, "Tell me about the stars."),
                (PromptRole::System, "Never break character."),
            ]
        );
        assert_eq!(assembled.triggered_worldinfo.len(), 1);
        assert_eq!(assembled.trimmed_messages, 0);
    }

    #[test]
    fn honors_character_system_prompt_override_and_depth_prompt() {
        let preset = ChatCompletionPreset::from_json_str(
            r#"{
                "openai_max_context": 8192,
                "openai_max_tokens": 1024,
                "squash_system_messages": false,
                "prompts": [
                    { "identifier": "main", "name": "Main", "role": "system", "content": "Preset main." },
                    { "identifier": "chatHistory", "name": "Chat History", "marker": true }
                ]
            }"#,
        )
        .expect("preset");

        let mut card = CharacterCard::new_v2("Teyvat");
        card.data.system_prompt = "{{original}}\nCard override for {{char}}.".into();
        card.data.extensions.insert(
            "depth_prompt".into(),
            serde_json::json!({ "prompt": "[Keep {{char}} mysterious]", "depth": 1, "role": "system" }),
        );

        let history = vec![
            ChatTurnInput {
                role: PromptRole::Assistant,
                name: "Teyvat".into(),
                content: "Opening.".into(),
                is_hidden: false,
            },
            ChatTurnInput {
                role: PromptRole::User,
                name: "User".into(),
                content: "Hello".into(),
                is_hidden: false,
            },
        ];

        let assembled = assemble_chat_prompt(PromptAssemblyInput {
            preset: &preset,
            character: Some(&card),
            persona: None,
            worldbooks: vec![],
            chat_history: &history,
            author_note: None,
            regex_scripts: &[],
            tokenizer: TokenizerKind::Cl100kBase,
            macro_ctx: MacroContext::default(),
        });

        let texts: Vec<&str> = assembled
            .messages
            .iter()
            .map(|m| m.content.as_str())
            .collect();
        assert_eq!(
            texts,
            vec![
                "Preset main.\nCard override for Teyvat.",
                "Opening.",
                "[Keep Teyvat mysterious]",
                "Hello",
            ]
        );
    }
}
