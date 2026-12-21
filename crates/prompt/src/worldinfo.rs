use std::collections::{HashMap, HashSet};

use rand::Rng as _;
use serde::{Deserialize, Serialize};

use rst_assets::{SelectiveLogic, Worldbook, WorldbookEntry, WorldbookPosition};

use crate::assembler::PromptRole;
use crate::macros::{MacroContext, expand_macros};
use crate::tokenizer::{TokenizerKind, count_tokens};

#[derive(Debug, Clone)]
pub struct WorldInfoConfig {
    pub default_scan_depth: usize,
    /// Legacy fallback budget when `max_context == 0`; when `max_context > 0`, budget follows
    /// official SillyTavern's `max_context * budget_percent / 100` (optionally capped by `budget_cap`).
    pub default_token_budget: usize,
    /// Official SillyTavern `world_info_budget` percentage of `max_context` (default 25%).
    pub budget_percent: u32,
    /// Optional hard cap in tokens (`0` = uncapped, matching SillyTavern `world_info_budget_cap`).
    pub budget_cap: usize,
    /// Effective model context window size in tokens (used with `budget_percent`).
    pub max_context: usize,
    pub default_case_sensitive: bool,
    pub default_match_whole_words: bool,
    pub recursive_scanning: bool,
    pub max_recursion_steps: usize,
    /// When `true`, skips random probability rolls (treats entries with `probability > 0` as passing) for deterministic tests.
    pub deterministic_probability: bool,
    pub tokenizer: TokenizerKind,
    pub wi_format: String,
}

impl Default for WorldInfoConfig {
    fn default() -> Self {
        Self {
            default_scan_depth: 4,
            default_token_budget: 4096,
            budget_percent: 25,
            budget_cap: 0,
            max_context: 16_384,
            default_case_sensitive: false,
            default_match_whole_words: true,
            recursive_scanning: true,
            max_recursion_steps: 3,
            deterministic_probability: false,
            tokenizer: TokenizerKind::Cl100kBase,
            wi_format: "{0}".to_string(),
        }
    }
}

impl WorldInfoConfig {
    /// Computes the effective World Info token budget matching official SillyTavern (`world-info.js`):
    /// `Math.round(world_info_budget * maxContext / 100)`, capped by `budget_cap` if `> 0`.
    /// Ignores stale per-file Chub `token_budget` metadata (e.g. `500`) just like SillyTavern does.
    pub fn effective_token_budget(&self) -> usize {
        let mut budget = if self.max_context > 0 && self.budget_percent > 0 {
            let pct = (self.budget_percent as u64).min(100);
            (((self.max_context as u64) * pct + 50) / 100).max(512) as usize
        } else {
            self.default_token_budget
        };
        if self.budget_cap > 0 && budget > self.budget_cap {
            budget = self.budget_cap;
        }
        budget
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
    pub budget_tokens: usize,
    pub skipped_by_budget: usize,
}

/// Evaluates active SillyTavern worldbooks against recent chat messages (newest last),
/// supporting recursive scanning, probability checks, `delay` floor gating, and Inclusion Groups.
pub fn evaluate_worldbooks(
    worldbooks: &[(&str, &Worldbook)],
    recent_messages: &[String],
    config: &WorldInfoConfig,
    macro_ctx: &mut MacroContext,
) -> WorldInfoEvaluation {
    let mut all_candidates: Vec<(usize, &str, &Worldbook, &WorldbookEntry)> = Vec::new();
    for (wb_idx, (wb_name, wb)) in worldbooks.iter().enumerate() {
        for entry in wb.entries.values() {
            if !entry.disable && !entry.content.trim().is_empty() {
                all_candidates.push((wb_idx, wb_name, wb, entry));
            }
        }
    }

    // Official SillyTavern activation & budget priority: higher `order` first (`b.order - a.order`),
    // tie-breaking deterministically by `uid` and worldbook precedence.
    all_candidates.sort_by_key(|(wb_idx, _, _, e)| (std::cmp::Reverse(e.order), e.uid, *wb_idx));

    let msg_count = recent_messages.len() as u32;
    let max_steps = if config.recursive_scanning {
        config.max_recursion_steps.clamp(1, 8)
    } else {
        1
    };

    // Track triggered entries `(wb_idx, uid)` across recursion passes.
    let mut triggered_ids: HashSet<(usize, i64)> = HashSet::new();
    let mut matched_list: Vec<(usize, &str, &Worldbook, &WorldbookEntry, String)> = Vec::new();
    let mut recursion_buffer = String::new();

    for step in 0..max_steps {
        let mut newly_added_text = String::new();
        let mut any_new = false;

        for &(wb_idx, wb_name, wb, entry) in &all_candidates {
            if triggered_ids.contains(&(wb_idx, entry.uid)) {
                continue;
            }
            if step > 0 && entry.exclude_recursion {
                continue;
            }
            // Delay gating: entry is inactive until chat has at least `delay` messages.
            if let Some(delay) = entry.delay
                && delay > 0
                && msg_count < delay
            {
                continue;
            }

            let scan_depth = entry
                .scan_depth
                .or(wb.scan_depth)
                .map(|d| d as usize)
                .unwrap_or(config.default_scan_depth);

            let mut haystack = build_haystack(recent_messages, scan_depth);
            if !recursion_buffer.is_empty() {
                haystack.push('\n');
                haystack.push_str(&recursion_buffer);
            }

            let case_sensitive = entry
                .case_sensitive
                .unwrap_or(config.default_case_sensitive);
            let whole_words = entry
                .match_whole_words
                .unwrap_or(config.default_match_whole_words);

            let trigger_reason = if entry.constant && step == 0 {
                Some("constant".to_string())
            } else {
                match_entry_keys(entry, &haystack, case_sensitive, whole_words).map(|r| {
                    if step > 0 {
                        format!("recursion#{step}:{r}")
                    } else {
                        r
                    }
                })
            };

            let Some(reason) = trigger_reason else {
                continue;
            };

            // Probability check
            if entry.use_probability && entry.probability < 100 {
                if entry.probability == 0 {
                    continue;
                }
                if !config.deterministic_probability {
                    let roll = rand::rng().random_range(1..=100);
                    if roll > entry.probability {
                        continue;
                    }
                }
            }

            triggered_ids.insert((wb_idx, entry.uid));
            matched_list.push((wb_idx, wb_name, wb, entry, reason));
            any_new = true;

            if !entry.prevent_recursion {
                newly_added_text.push('\n');
                newly_added_text.push_str(&entry.content);
            }
        }

        if !any_new || newly_added_text.is_empty() {
            break;
        }
        recursion_buffer.push_str(&newly_added_text);
    }

    // Apply SillyTavern Inclusion Groups: at most one entry per non-empty `group`.
    let resolved_list = resolve_inclusion_groups(matched_list, config.deterministic_probability);

    let budget = config.effective_token_budget();
    let mut eval = WorldInfoEvaluation {
        budget_tokens: budget,
        ..Default::default()
    };
    let mut used_budget_tokens = 0usize;

    // 1. Allocate budget in SillyTavern priority order (higher `order` first).
    let mut accepted: Vec<(usize, &str, &WorldbookEntry, String, String, usize)> = Vec::new();
    for (wb_idx, wb_name, _wb, entry, reason) in resolved_list {
        let expanded = expand_macros(&entry.content, macro_ctx);
        let formatted = if config.wi_format.contains("{0}") {
            config.wi_format.replace("{0}", &expanded)
        } else {
            expanded
        };
        let tokens = count_tokens(&formatted, config.tokenizer);

        if !entry.ignore_budget && budget > 0 && used_budget_tokens + tokens > budget {
            eval.skipped_by_budget += 1;
            continue;
        }
        if !entry.ignore_budget {
            used_budget_tokens += tokens;
        }
        eval.total_tokens += tokens;
        accepted.push((wb_idx, wb_name, entry, reason, formatted, tokens));
    }

    // 2. Emit into prompt slots in SillyTavern insertion order (lower `order` earlier,
    // higher `order` closer to recent chat — matching ST's `sort(b.order - a.order).forEach(unshift)`).
    accepted.sort_by_key(|(wb_idx, _, entry, _, _, _)| (entry.order, entry.uid, *wb_idx));

    for (_wb_idx, wb_name, entry, reason, formatted, tokens) in accepted {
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
            worldbook_name: wb_name.to_string(),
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

type MatchedEntry<'a> = (usize, &'a str, &'a Worldbook, &'a WorldbookEntry, String);

fn resolve_inclusion_groups<'a>(
    items: Vec<MatchedEntry<'a>>,
    deterministic: bool,
) -> Vec<MatchedEntry<'a>> {
    let mut grouped: HashMap<String, Vec<usize>> = HashMap::new();
    for (idx, item) in items.iter().enumerate() {
        let g = item.3.group.trim();
        if !g.is_empty() {
            grouped.entry(g.to_string()).or_default().push(idx);
        }
    }

    let mut rejected: HashSet<usize> = HashSet::new();
    for indices in grouped.values() {
        if indices.len() <= 1 {
            continue;
        }
        let winner = if deterministic {
            *indices
                .iter()
                .max_by_key(|&&i| (items[i].3.group_weight, std::cmp::Reverse(items[i].3.order)))
                .unwrap_or(&indices[0])
        } else {
            let total_weight: u32 = indices
                .iter()
                .map(|&i| items[i].3.group_weight.max(1))
                .sum();
            let mut pick = rand::rng().random_range(0..total_weight.max(1));
            let mut chosen = indices[0];
            for &i in indices {
                let w = items[i].3.group_weight.max(1);
                if pick < w {
                    chosen = i;
                    break;
                }
                pick -= w;
            }
            chosen
        };

        for &i in indices {
            if i != winner {
                rejected.insert(i);
            }
        }
    }

    items
        .into_iter()
        .enumerate()
        .filter(|(idx, _)| !rejected.contains(idx))
        .map(|(_, item)| item)
        .collect()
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

    let is_ascii_word_key = key
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == ' ');
    if whole_words && is_ascii_word_key {
        // Match JavaScript / SillyTavern ASCII `\b` semantics so English keys adjacent to
        // CJK characters (e.g. "我是Rossi", "找一下Jean") trigger reliably without false-matching
        // longer English words like "Jeanette".
        let escaped = regex::escape(key);
        let pattern = if case_sensitive {
            format!(r"(?:^|[^A-Za-z0-9_]){escaped}(?:$|[^A-Za-z0-9_])")
        } else {
            format!(r"(?i)(?:^|[^A-Za-z0-9_]){escaped}(?:$|[^A-Za-z0-9_])")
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

    #[test]
    fn recursive_scanning_and_inclusion_groups_work() {
        let json = r#"{
            "name": "RecursionLore",
            "entries": {
                "0": { "uid": 0, "key": ["蒙德"], "content": "蒙德由西风骑士团守护。", "order": 10, "position": 0 },
                "1": { "uid": 1, "key": ["西风骑士团"], "content": "琴是西风骑士团代理团长。", "order": 20, "position": 0 },
                "2": { "uid": 2, "key": ["蒙德"], "content": "Weather Sunny", "group": "weather", "groupWeight": 20, "order": 30, "position": 0 },
                "3": { "uid": 3, "key": ["蒙德"], "content": "Weather Rainy", "group": "weather", "groupWeight": 80, "order": 40, "position": 0 }
            }
        }"#;
        let wb = Worldbook::from_json_str(json).expect("wb");
        let msgs = vec!["我们到达了蒙德。".to_string()];
        let mut macro_ctx = MacroContext::default();
        let cfg = WorldInfoConfig {
            deterministic_probability: true,
            ..Default::default()
        };
        let eval = evaluate_worldbooks(&[("RecursionLore", &wb)], &msgs, &cfg, &mut macro_ctx);

        assert!(
            eval.before_char
                .iter()
                .any(|s| s.contains("琴是西风骑士团代理团长"))
        );
        // Only ONE weather group entry should survive
        let weather_count = eval
            .before_char
            .iter()
            .filter(|s| s.starts_with("Weather "))
            .count();
        assert_eq!(weather_count, 1);
        assert!(eval.before_char.contains(&"Weather Rainy".to_string()));
    }

    #[test]
    fn ignores_legacy_small_file_budget_and_matches_ascii_keys_in_cjk_text() {
        let long_jean = "琴（Jean）的自定义世界书设定内容。".repeat(80);
        let long_rossi = "洛茜（Rossi）的自定义异界角色设定内容。".repeat(60);
        let json = serde_json::json!({
            "name": "ChubExportLore",
            "token_budget": 500,
            "scan_depth": 50,
            "entries": {
                "0": {
                    "uid": 0,
                    "comment": "Jean",
                    "key": ["Jean"],
                    "content": long_jean,
                    "constant": true,
                    "order": 1,
                    "position": 0
                },
                "1": {
                    "uid": 1,
                    "comment": "Rossi",
                    "key": ["Rossi"],
                    "content": long_rossi,
                    "constant": false,
                    "order": 100,
                    "position": 0
                },
                "2": {
                    "uid": 2,
                    "comment": "FalsePositiveGuard",
                    "key": ["Bar"],
                    "content": "Should not trigger on Barbara.",
                    "constant": false,
                    "order": 50,
                    "position": 0
                }
            }
        })
        .to_string();

        let wb = Worldbook::from_json_str(&json).expect("wb");
        let msgs = vec!["刚刚遇到了Rossi，还路过了Barbara的教堂。".to_string()];
        let mut macro_ctx = MacroContext::default();
        let cfg = WorldInfoConfig {
            max_context: 65_536,
            budget_percent: 25,
            deterministic_probability: true,
            ..Default::default()
        };
        let eval = evaluate_worldbooks(&[("ChubExportLore", &wb)], &msgs, &cfg, &mut macro_ctx);

        // Both large entries (>500 tokens each) MUST survive despite file's legacy token_budget=500
        assert_eq!(eval.skipped_by_budget, 0);
        assert!(eval.triggered.iter().any(|t| t.comment == "Jean"));
        assert!(eval.triggered.iter().any(|t| t.comment == "Rossi"));
        // ASCII word boundary must still prevent "Bar" from matching "Barbara"
        assert!(!eval.triggered.iter().any(|t| t.comment == "FalsePositiveGuard"));
        // Placement order keeps ascending order (1 before 100)
        assert_eq!(eval.triggered[0].comment, "Jean");
        assert_eq!(eval.triggered[1].comment, "Rossi");
    }
}
