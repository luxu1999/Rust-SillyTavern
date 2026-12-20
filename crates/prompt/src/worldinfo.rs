use serde::{Deserialize, Serialize};

use rst_assets::{SelectiveLogic, Worldbook, WorldbookEntry, WorldbookPosition};

use crate::assembler::PromptRole;
use crate::macros::{MacroContext, expand_macros};
use crate::tokenizer::{TokenizerKind, count_tokens};

#[derive(Debug, Clone)]
pub struct WorldInfoConfig {
    pub default_scan_depth: usize,
    pub default_token_budget: usize,
    pub default_case_sensitive: bool,
    pub default_match_whole_words: bool,
    pub tokenizer: TokenizerKind,
    pub wi_format: String,
}

impl Default for WorldInfoConfig {
    fn default() -> Self {
        Self {
            default_scan_depth: 4,
            default_token_budget: 2048,
            default_case_sensitive: false,
            default_match_whole_words: true,
            tokenizer: TokenizerKind::Cl100kBase,
            wi_format: "{0}".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DepthInjection {
    pub depth: u32,
    pub order: i32,
    pub role: PromptRole,
    pub content: String,
    pub comment: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TriggeredEntryTrace {
    pub worldbook_name: String,
    pub uid: i64,
    pub comment: String,
    pub reason: String,
    pub position: u8,
    pub depth: u32,
    pub order: i32,
    pub tokens: usize,
}

#[derive(Debug, Clone, Default)]
pub struct WorldInfoEvaluation {
    pub before_char: Vec<String>,
    pub after_char: Vec<String>,
    pub before_an: Vec<String>,
    pub after_an: Vec<String>,
    pub before_examples: Vec<String>,
    pub after_examples: Vec<String>,
    pub at_depth: Vec<DepthInjection>,
    pub triggered: Vec<TriggeredEntryTrace>,
    pub total_tokens: usize,
}

/// Evaluates active SillyTavern worldbooks against recent chat messages (newest last).
pub fn evaluate_worldbooks(
    worldbooks: &[(&str, &Worldbook)],
    recent_messages: &[String],
    config: &WorldInfoConfig,
    macro_ctx: &mut MacroContext,
) -> WorldInfoEvaluation {
    let mut candidates: Vec<(&str, &Worldbook, &WorldbookEntry)> = Vec::new();
    for (wb_name, wb) in worldbooks {
        for entry in wb.entries.values() {
            if !entry.disable && !entry.content.trim().is_empty() {
                candidates.push((wb_name, wb, entry));
            }
        }
    }

    // Deterministic SillyTavern priority order: lower `order` first, tie-break by `uid`.
    // Note: for budget insertion, SillyTavern orders higher-priority entries first; here
    // we sort by `(order, uid)` so output ordering is deterministic and predictable.
    candidates.sort_by_key(|(_, _, e)| (e.order, e.uid));

    let mut eval = WorldInfoEvaluation::default();
    let mut used_budget_tokens = 0usize;

    for (wb_name, wb, entry) in candidates {
        let scan_depth = entry
            .scan_depth
            .or(wb.scan_depth)
            .map(|d| d as usize)
            .unwrap_or(config.default_scan_depth);

        let haystack = build_haystack(recent_messages, scan_depth);
        let case_sensitive = entry
            .case_sensitive
            .unwrap_or(config.default_case_sensitive);
        let whole_words = entry
            .match_whole_words
            .unwrap_or(config.default_match_whole_words);

        let trigger_reason = if entry.constant {
            Some("constant".to_string())
        } else {
            match_entry_keys(entry, &haystack, case_sensitive, whole_words)
        };

        let Some(reason) = trigger_reason else {
            continue;
        };

        let expanded = expand_macros(&entry.content, macro_ctx);
        let formatted = if config.wi_format.contains("{0}") {
            config.wi_format.replace("{0}", &expanded)
        } else {
            expanded
        };
        let tokens = count_tokens(&formatted, config.tokenizer);

        let budget = wb
            .token_budget
            .map(|b| b as usize)
            .filter(|&b| b > 0)
            .unwrap_or(config.default_token_budget);

        if !entry.ignore_budget && budget > 0 && used_budget_tokens + tokens > budget {
            continue;
        }
        if !entry.ignore_budget {
            used_budget_tokens += tokens;
        }
        eval.total_tokens += tokens;

        match entry.position_enum() {
            WorldbookPosition::BeforeChar => eval.before_char.push(formatted),
            WorldbookPosition::AfterChar => eval.after_char.push(formatted),
            WorldbookPosition::BeforeAuthorNote => eval.before_an.push(formatted),
            WorldbookPosition::AfterAuthorNote => eval.after_an.push(formatted),
            WorldbookPosition::BeforeExamples => eval.before_examples.push(formatted),
            WorldbookPosition::AfterExamples => eval.after_examples.push(formatted),
            WorldbookPosition::AtDepth => eval.at_depth.push(DepthInjection {
                depth: entry.depth,
                order: entry.order,
                role: role_from_st_code(entry.role),
                content: formatted,
                comment: entry.comment.clone(),
            }),
            WorldbookPosition::Outlet => {}
        }

        eval.triggered.push(TriggeredEntryTrace {
            worldbook_name: (*wb_name).to_string(),
            uid: entry.uid,
            comment: entry.comment.clone(),
            reason,
            position: entry.position,
            depth: entry.depth,
            order: entry.order,
            tokens,
        });
    }

    eval
}

fn role_from_st_code(code: Option<u8>) -> PromptRole {
    match code {
        Some(1) => PromptRole::User,
        Some(2) => PromptRole::Assistant,
        _ => PromptRole::System,
    }
}

fn build_haystack(messages: &[String], scan_depth: usize) -> String {
    if scan_depth == 0 || messages.is_empty() {
        return String::new();
    }
    let start = messages.len().saturating_sub(scan_depth);
    messages[start..].join("\n")
}

fn match_entry_keys(
    entry: &WorldbookEntry,
    haystack: &str,
    case_sensitive: bool,
    whole_words: bool,
) -> Option<String> {
    if haystack.is_empty() {
        return None;
    }

    let primary_hit = entry
        .key
        .iter()
        .map(|k| k.trim())
        .filter(|k| !k.is_empty())
        .find(|k| key_matches(k, haystack, case_sensitive, whole_words));

    let matched_primary = primary_hit?;

    if !entry.selective || entry.keysecondary.is_empty() {
        return Some(format!("key:{matched_primary}"));
    }

    let secondary_keys: Vec<&str> = entry
        .keysecondary
        .iter()
        .map(|k| k.trim())
        .filter(|k| !k.is_empty())
        .collect();
    if secondary_keys.is_empty() {
        return Some(format!("key:{matched_primary}"));
    }

    let mut matched_count = 0usize;
    for sk in &secondary_keys {
        if key_matches(sk, haystack, case_sensitive, whole_words) {
            matched_count += 1;
        }
    }

    let ok = match entry.selective_logic_enum() {
        SelectiveLogic::AndAny => matched_count > 0,
        SelectiveLogic::NotAll => matched_count < secondary_keys.len(),
        SelectiveLogic::NotAny => matched_count == 0,
        SelectiveLogic::AndAll => matched_count == secondary_keys.len(),
    };

    if ok {
        Some(format!("selective:{matched_primary}"))
    } else {
        None
    }
}

fn key_matches(key: &str, haystack: &str, case_sensitive: bool, whole_words: bool) -> bool {
    // Support SillyTavern JS-style regex keys: `/pattern/flags`
    if let Some((pattern, flags)) = parse_js_regex_literal(key) {
        let mut pat = String::new();
        if flags.contains('i') {
            pat.push_str("(?i)");
        }
        if flags.contains('m') {
            pat.push_str("(?m)");
        }
        if flags.contains('s') {
            pat.push_str("(?s)");
        }
        pat.push_str(pattern);

        if let Ok(re) = regex::Regex::new(&pat) {
            return re.is_match(haystack);
        }
        if let Ok(re) = fancy_regex::Regex::new(&pat) {
            return re.is_match(haystack).unwrap_or(false);
        }
        return false;
    }

    // For CJK / non-ASCII keys, whole-word ASCII `\b` boundaries do not apply (matching SillyTavern).
    let is_ascii_word_key = key
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == ' ');
    if whole_words && is_ascii_word_key {
        let escaped = regex::escape(key);
        let pattern = if case_sensitive {
            format!(r"\b{escaped}\b")
        } else {
            format!(r"(?i)\b{escaped}\b")
        };
        if let Ok(re) = regex::Regex::new(&pattern) {
            return re.is_match(haystack);
        }
    }

    if case_sensitive {
        haystack.contains(key)
    } else {
        haystack.to_lowercase().contains(&key.to_lowercase())
    }
}

fn parse_js_regex_literal(raw: &str) -> Option<(&str, &str)> {
    if !raw.starts_with('/') || raw.len() < 2 {
        return None;
    }
    let last_slash = raw.rfind('/')?;
    if last_slash == 0 {
        return None;
    }
    let pattern = &raw[1..last_slash];
    let flags = &raw[last_slash + 1..];
    if flags
        .chars()
        .all(|c| matches!(c, 'i' | 'g' | 'm' | 's' | 'u'))
    {
        Some((pattern, flags))
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rst_assets::Worldbook;

    #[test]
    fn evaluates_constant_cjk_and_selective_entries() {
        let json = r#"{
            "name": "Teyvat",
            "entries": {
                "0": {
                    "uid": 0,
                    "comment": "Global Rule",
                    "key": [],
                    "content": "Always active rule.",
                    "constant": true,
                    "order": 10,
                    "position": 0
                },
                "1": {
                    "uid": 1,
                    "comment": "Barbara",
                    "key": ["芭芭拉"],
                    "keysecondary": ["蒙德"],
                    "selective": true,
                    "selectiveLogic": 0,
                    "content": "芭芭拉是西风教会的祈礼牧师。",
                    "order": 20,
                    "position": 1
                },
                "2": {
                    "uid": 2,
                    "comment": "Depth Injection",
                    "key": ["/knight|骑士/i"],
                    "content": "[Depth Note]",
                    "order": 30,
                    "position": 4,
                    "depth": 2,
                    "role": 0
                }
            }
        }"#;
        let wb = Worldbook::from_json_str(json).expect("wb");
        let msgs = vec!["我们在蒙德教堂见到了芭芭拉和西风骑士团。".to_string()];
        let mut macro_ctx = MacroContext::default();
        let eval = evaluate_worldbooks(
            &[("Teyvat", &wb)],
            &msgs,
            &WorldInfoConfig::default(),
            &mut macro_ctx,
        );

        assert_eq!(eval.before_char, vec!["Always active rule."]);
        assert_eq!(eval.after_char, vec!["芭芭拉是西风教会的祈礼牧师。"]);
        assert_eq!(eval.at_depth.len(), 1);
        assert_eq!(eval.at_depth[0].depth, 2);
        assert_eq!(eval.triggered.len(), 3);
    }
}
