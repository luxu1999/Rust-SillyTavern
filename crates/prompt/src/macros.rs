use std::collections::HashMap;
use std::sync::OnceLock;

use chrono::Local;
use rand::Rng as _;
use regex::Regex;

/// Dynamic context values available during SillyTavern macro expansion.
#[derive(Debug, Clone, Default)]
pub struct MacroContext {
    pub char_name: String,
    pub user_name: String,
    pub persona: String,
    pub description: String,
    pub personality: String,
    pub scenario: String,
    pub last_message: String,
    pub last_user_message: String,
    pub last_char_message: String,
    /// Chat-scoped local variables (dot-path JSON supported).
    pub variables: HashMap<String, String>,
    /// Global variables shared across all chats.
    pub global_variables: HashMap<String, String>,
    /// Dynamic macros registered by frontend ST extensions (e.g. `{{tablePrompt}}`, `{{tableData}}`).
    pub extra_macros: HashMap<String, String>,
    /// Optional fixed timestamp overrides for deterministic Golden Tests.
    pub fixed_time: Option<String>,
    pub fixed_date: Option<String>,
    pub fixed_weekday: Option<String>,
}

fn macro_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\{\{([^{}]+)\}\}").expect("valid macro regex"))
}

/// Expands standard SillyTavern macros (`{{char}}`, `{{user}}`, `{{// comment}}`, `{{random::a::b}}`,
/// `{{getvar::k}}`, `{{setvar::k::v}}`, `{{roll:1d20}}`, `<USER>`, `<BOT>`, etc.).
pub fn expand_macros(input: &str, ctx: &mut MacroContext) -> String {
    if !input.contains("{{") && !input.contains("<USER>") && !input.contains("<BOT>") {
        return input.to_string();
    }

    let mut current = input
        .replace("<USER>", &ctx.user_name)
        .replace("<BOT>", &ctx.char_name);

    // Run up to 3 passes to resolve nested simple macros safely without risking infinite loops.
    for _ in 0..3 {
        if !current.contains("{{") {
            break;
        }
        let mut changed = false;
        let replaced = macro_regex()
            .replace_all(&current, |caps: &regex::Captures<'_>| {
                let raw_inner = &caps[1];
                match evaluate_single_macro(raw_inner, ctx) {
                    Some(val) => {
                        changed = true;
                        val
                    }
                    None => caps[0].to_string(),
                }
            })
            .into_owned();

        current = replaced;
        if !changed {
            break;
        }
    }

    if current.contains("{{trim}}") {
        // Handled during token evaluation, strip any residual markers.
        current = current.replace("{{trim}}", "");
    }
    current
}

fn evaluate_single_macro(raw: &str, ctx: &mut MacroContext) -> Option<String> {
    let trimmed = raw.trim();

    // SillyTavern comment macro: `{{// ...}}`
    if trimmed.starts_with("//") {
        return Some(String::new());
    }

    if trimmed.eq_ignore_ascii_case("trim") {
        return Some(String::new());
    }

    let lower = trimmed.to_ascii_lowercase();
    match lower.as_str() {
        "char" | "bot" => return Some(ctx.char_name.clone()),
        "user" => return Some(ctx.user_name.clone()),
        "persona" => return Some(ctx.persona.clone()),
        "description" => return Some(ctx.description.clone()),
        "personality" => return Some(ctx.personality.clone()),
        "scenario" => return Some(ctx.scenario.clone()),
        "lastmessage" => return Some(ctx.last_message.clone()),
        "lastusermessage" => return Some(ctx.last_user_message.clone()),
        "lastcharmessage" => return Some(ctx.last_char_message.clone()),
        "newline" => return Some("\n".to_string()),
        "time" => {
            return Some(
                ctx.fixed_time
                    .clone()
                    .unwrap_or_else(|| Local::now().format("%H:%M").to_string()),
            );
        }
        "date" => {
            return Some(
                ctx.fixed_date
                    .clone()
                    .unwrap_or_else(|| Local::now().format("%Y-%m-%d").to_string()),
            );
        }
        "weekday" => {
            return Some(
                ctx.fixed_weekday
                    .clone()
                    .unwrap_or_else(|| Local::now().format("%A").to_string()),
            );
        }
        _ => {}
    }

    // Parameterized macros: local & global variables (`getvar`, `setvar`, `addvar`, `getglobalvar`, `setglobalvar`, `addglobalvar`)
    if let Some(rest) = strip_prefix_ignore_ascii_case(trimmed, "getvar::") {
        return Some(ctx.variables.get(rest.trim()).cloned().unwrap_or_default());
    }
    if let Some(rest) = strip_prefix_ignore_ascii_case(trimmed, "getglobalvar::") {
        return Some(
            ctx.global_variables
                .get(rest.trim())
                .cloned()
                .unwrap_or_default(),
        );
    }

    if let Some(rest) = strip_prefix_ignore_ascii_case(trimmed, "setvar::")
        && let Some((k, v)) = rest.split_once("::")
    {
        ctx.variables
            .insert(k.trim().to_string(), v.trim().to_string());
        return Some(String::new());
    }
    if let Some(rest) = strip_prefix_ignore_ascii_case(trimmed, "setglobalvar::")
        && let Some((k, v)) = rest.split_once("::")
    {
        ctx.global_variables
            .insert(k.trim().to_string(), v.trim().to_string());
        return Some(String::new());
    }

    if let Some(rest) = strip_prefix_ignore_ascii_case(trimmed, "addvar::")
        && let Some((k, v)) = rest.split_once("::")
    {
        let key = k.trim().to_string();
        let cur = ctx.variables.get(&key).cloned().unwrap_or_default();
        let next = add_var_value(&cur, v.trim());
        ctx.variables.insert(key, next);
        return Some(String::new());
    }
    if let Some(rest) = strip_prefix_ignore_ascii_case(trimmed, "addglobalvar::")
        && let Some((k, v)) = rest.split_once("::")
    {
        let key = k.trim().to_string();
        let cur = ctx.global_variables.get(&key).cloned().unwrap_or_default();
        let next = add_var_value(&cur, v.trim());
        ctx.global_variables.insert(key, next);
        return Some(String::new());
    }

    if let Some(rest) = strip_prefix_ignore_ascii_case(trimmed, "random::")
        .or_else(|| strip_prefix_ignore_ascii_case(trimmed, "pick::"))
    {
        let choices: Vec<&str> = rest.split("::").collect();
        if !choices.is_empty() {
            let idx = rand::rng().random_range(0..choices.len());
            return Some(choices[idx].to_string());
        }
    }

    if let Some(rest) = strip_prefix_ignore_ascii_case(trimmed, "roll:")
        .or_else(|| strip_prefix_ignore_ascii_case(trimmed, "roll "))
        && let Some(val) = roll_dice(rest.trim())
    {
        return Some(val.to_string());
    }

    // Dynamic extension-registered macros (exact match first, then case-insensitive)
    if let Some(val) = ctx.extra_macros.get(trimmed) {
        return Some(val.clone());
    }
    if let Some((_, val)) = ctx
        .extra_macros
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(trimmed))
    {
        return Some(val.clone());
    }

    None
}

fn add_var_value(cur: &str, delta: &str) -> String {
    if let (Ok(a), Ok(b)) = (cur.trim().parse::<f64>(), delta.trim().parse::<f64>()) {
        let sum = a + b;
        if (sum.fract()).abs() < f64::EPSILON {
            format!("{}", sum as i64)
        } else {
            format!("{sum}")
        }
    } else if cur.is_empty() {
        delta.to_string()
    } else {
        format!("{cur}{delta}")
    }
}

fn strip_prefix_ignore_ascii_case<'a>(s: &'a str, prefix: &str) -> Option<&'a str> {
    if s.len() < prefix.len() {
        return None;
    }
    let (head, tail) = s.split_at(prefix.len());
    if head.eq_ignore_ascii_case(prefix) {
        Some(tail)
    } else {
        None
    }
}

fn roll_dice(spec: &str) -> Option<i64> {
    let lower = spec.to_ascii_lowercase();
    let (count_str, rest) = lower.split_once('d')?;
    let count: u32 = if count_str.is_empty() {
        1
    } else {
        count_str.parse().ok()?
    };
    if count == 0 || count > 100 {
        return None;
    }
    let (sides_str, bonus) = if let Some((s, b)) = rest.split_once('+') {
        (s, b.parse::<i64>().ok()?)
    } else if let Some((s, b)) = rest.split_once('-') {
        (s, -b.parse::<i64>().ok()?)
    } else {
        (rest, 0)
    };
    let sides: i64 = sides_str.parse().ok()?;
    if sides <= 0 || sides > 10000 {
        return None;
    }
    let mut rng = rand::rng();
    let mut total = bonus;
    for _ in 0..count {
        total += rng.random_range(1..=sides);
    }
    Some(total)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expands_standard_comments_and_variables() {
        let mut ctx = MacroContext {
            char_name: "Seraphina".into(),
            user_name: "Traveler".into(),
            fixed_date: Some("2026-12-20".into()),
            ..Default::default()
        };
        let input = "{{// hidden comment}}{{setvar::mood::calm}}{{char}} greets {{user}} on {{date}} feeling {{getvar::mood}}.";
        let out = expand_macros(input, &mut ctx);
        assert_eq!(out, "Seraphina greets Traveler on 2026-12-20 feeling calm.");
    }

    #[test]
    fn expands_dynamic_extension_extra_macros() {
        let mut extra = HashMap::new();
        extra.insert(
            "tablePrompt".to_string(),
            "[Memory Table: HP=95]".to_string(),
        );
        extra.insert("tableData".to_string(), "Row1: Tavern".to_string());
        let mut ctx = MacroContext {
            char_name: "Alice".into(),
            user_name: "Bob".into(),
            extra_macros: extra,
            ..Default::default()
        };
        let out = expand_macros(
            "Context: {{tablePrompt}} | {{tabledata}} | {{char}}",
            &mut ctx,
        );
        assert_eq!(out, "Context: [Memory Table: HP=95] | Row1: Tavern | Alice");
    }
}
