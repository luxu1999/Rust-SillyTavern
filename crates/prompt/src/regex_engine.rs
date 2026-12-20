use rst_assets::{RegexScript, regex_substitute_mode};

use crate::macros::{MacroContext, expand_macros};

/// Applies a sequence of SillyTavern `RegexScript`s on the Prompt channel for a given `placement`
/// and optional message `depth` (0 = newest message in chat).
/// Uses Rust `regex` fast-path and automatically falls back to `fancy-regex` for lookarounds & backreferences.
pub fn apply_prompt_regex_scripts(
    input: &str,
    scripts: &[RegexScript],
    target_placement: u8,
    depth: Option<u32>,
    macro_ctx: &mut MacroContext,
) -> String {
    let mut text = input.to_string();
    for script in scripts {
        if !script.applies_to_prompt() {
            continue;
        }
        if !script.placement.is_empty() && !script.placement.contains(&target_placement) {
            continue;
        }
        if let Some(d) = depth {
            if let Some(min_d) = script.min_depth
                && d < min_d
            {
                continue;
            }
            if let Some(max_d) = script.max_depth
                && d > max_d
            {
                continue;
            }
        }
        text = run_single_regex(&text, script, macro_ctx);
    }
    text
}

/// Runs a single `RegexScript` against `input` (used both in prompt assembly and the UI live Regex tester).
pub fn run_single_regex(input: &str, script: &RegexScript, macro_ctx: &mut MacroContext) -> String {
    let raw_find = script.find_regex.trim();
    if raw_find.is_empty() {
        return input.to_string();
    }

    let (raw_pattern, flags) = parse_js_regex(raw_find);
    let substituted_pattern = match script.substitute_regex {
        regex_substitute_mode::RAW => expand_macros(raw_pattern, macro_ctx),
        regex_substitute_mode::ESCAPED => {
            let expanded = expand_macros(raw_pattern, macro_ctx);
            regex::escape(&expanded)
        }
        _ => raw_pattern.to_string(),
    };

    let mut full_pattern = String::new();
    if flags.contains('i') {
        full_pattern.push_str("(?i)");
    }
    if flags.contains('m') {
        full_pattern.push_str("(?m)");
    }
    if flags.contains('s') {
        full_pattern.push_str("(?s)");
    }
    full_pattern.push_str(&substituted_pattern);

    let global = flags.contains('g');
    let replace_tpl = expand_macros(&script.replace_string, macro_ctx);

    // Fast path: standard linear-time `regex` crate
    if let Ok(re) = regex::Regex::new(&full_pattern) {
        return replace_with_std_regex(input, &re, &replace_tpl, &script.trim_strings, global);
    }

    // Fallback path: `fancy-regex` supporting lookahead (?=...), lookbehind (?<=...), backreferences (\1)
    if let Ok(re) = fancy_regex::Regex::new(&full_pattern) {
        return replace_with_fancy_regex(input, &re, &replace_tpl, &script.trim_strings, global);
    }

    input.to_string()
}

fn replace_with_std_regex(
    input: &str,
    re: &regex::Regex,
    replace_tpl: &str,
    trim_strings: &[String],
    global: bool,
) -> String {
    let build_rep = |caps: &regex::Captures<'_>| -> String {
        let mut matched = caps.get(0).map(|m| m.as_str()).unwrap_or("").to_string();
        for trim in trim_strings {
            if !trim.is_empty() {
                matched = matched.replace(trim, "");
            }
        }
        let mut out = replace_tpl.replace("{{match}}", &matched);
        // Support `$1`..`$9` and `$&` JS capture replacements
        out = out.replace("$&", &matched);
        for idx in (1..caps.len()).rev() {
            let group_val = caps.get(idx).map(|m| m.as_str()).unwrap_or("");
            out = out.replace(&format!("${idx}"), group_val);
        }
        out
    };

    if global {
        re.replace_all(input, build_rep).into_owned()
    } else {
        re.replace(input, build_rep).into_owned()
    }
}

fn replace_with_fancy_regex(
    input: &str,
    re: &fancy_regex::Regex,
    replace_tpl: &str,
    trim_strings: &[String],
    global: bool,
) -> String {
    let build_rep = |caps: &fancy_regex::Captures<'_>| -> String {
        let mut matched = caps.get(0).map(|m| m.as_str()).unwrap_or("").to_string();
        for trim in trim_strings {
            if !trim.is_empty() {
                matched = matched.replace(trim, "");
            }
        }
        let mut out = replace_tpl.replace("{{match}}", &matched);
        out = out.replace("$&", &matched);
        for idx in (1..caps.len()).rev() {
            let group_val = caps.get(idx).map(|m| m.as_str()).unwrap_or("");
            out = out.replace(&format!("${idx}"), group_val);
        }
        out
    };

    if global {
        re.replace_all(input, build_rep).into_owned()
    } else {
        re.replace(input, build_rep).into_owned()
    }
}

fn parse_js_regex(raw: &str) -> (&str, &str) {
    if raw.starts_with('/')
        && raw.len() >= 2
        && let Some(last) = raw.rfind('/')
        && last > 0
    {
        let flags = &raw[last + 1..];
        if flags
            .chars()
            .all(|c| matches!(c, 'g' | 'i' | 'm' | 's' | 'u'))
        {
            return (&raw[1..last], flags);
        }
    }
    (raw, "g")
}

#[cfg(test)]
mod tests {
    use super::*;
    use rst_assets::regex_placement;

    #[test]
    fn supports_lookahead_and_preset_markers_via_fancy_regex() {
        let script = RegexScript {
            id: "r1".into(),
            script_name: "Lookahead strip".into(),
            find_regex: "/(?<=<status>)[\\s\\S]*?(?=<\\/status>)/g".into(),
            replace_string: "REDACTED".into(),
            placement: vec![regex_placement::AI_OUTPUT],
            prompt_only: true,
            ..Default::default()
        };
        let mut ctx = MacroContext::default();
        let out = apply_prompt_regex_scripts(
            "Hello <status>HP: 100</status> world!",
            &[script],
            regex_placement::AI_OUTPUT,
            Some(0),
            &mut ctx,
        );
        assert_eq!(out, "Hello <status>REDACTED</status> world!");
    }

    #[test]
    fn respects_min_and_max_depth() {
        let script = RegexScript {
            id: "r2".into(),
            script_name: "Recent only".into(),
            find_regex: "/secret/g".into(),
            replace_string: "***".into(),
            placement: vec![regex_placement::AI_OUTPUT],
            prompt_only: true,
            min_depth: Some(0),
            max_depth: Some(2),
            ..Default::default()
        };
        let mut ctx = MacroContext::default();
        assert_eq!(
            apply_prompt_regex_scripts(
                "my secret",
                std::slice::from_ref(&script),
                2,
                Some(1),
                &mut ctx
            ),
            "my ***"
        );
        assert_eq!(
            apply_prompt_regex_scripts("my secret", &[script], 2, Some(5), &mut ctx),
            "my secret"
        );
    }
}
