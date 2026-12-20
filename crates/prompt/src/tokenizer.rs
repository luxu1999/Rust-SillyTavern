use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use tiktoken_rs::CoreBPE;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TokenizerKind {
    #[default]
    Cl100kBase,
    O200kBase,
    CharEstimate,
}

static CL100K: OnceLock<Option<CoreBPE>> = OnceLock::new();
static O200K: OnceLock<Option<CoreBPE>> = OnceLock::new();

fn get_cl100k() -> Option<&'static CoreBPE> {
    CL100K
        .get_or_init(|| tiktoken_rs::cl100k_base().ok())
        .as_ref()
}

fn get_o200k() -> Option<&'static CoreBPE> {
    O200K
        .get_or_init(|| tiktoken_rs::o200k_base().ok())
        .as_ref()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TokenBreakdown {
    pub count: usize,
    pub tokens: Vec<String>,
}

/// Counts tokens and returns decoded text slices (capped at 2000 slices for UI responsiveness).
pub fn tokenize_with_slices(text: &str, kind: TokenizerKind) -> TokenBreakdown {
    if text.is_empty() {
        return TokenBreakdown {
            count: 0,
            tokens: Vec::new(),
        };
    }

    let bpe = match kind {
        TokenizerKind::Cl100kBase => get_cl100k(),
        TokenizerKind::O200kBase => get_o200k(),
        TokenizerKind::CharEstimate => None,
    };

    if let Some(bpe) = bpe {
        let ids = bpe.encode_with_special_tokens(text);
        let count = ids.len();
        let tokens = ids
            .into_iter()
            .take(2000)
            .map(|id| bpe.decode(vec![id]).unwrap_or_else(|_| format!("[{id}]")))
            .collect();
        return TokenBreakdown { count, tokens };
    }

    let count = estimate_tokens(text);
    let tokens = text.chars().take(2000).map(|c| c.to_string()).collect();
    TokenBreakdown { count, tokens }
}

/// Counts tokens using the selected tokenizer with a safe heuristic fallback.
pub fn count_tokens(text: &str, kind: TokenizerKind) -> usize {
    if text.is_empty() {
        return 0;
    }
    match kind {
        TokenizerKind::Cl100kBase => get_cl100k()
            .map(|bpe| bpe.encode_with_special_tokens(text).len())
            .unwrap_or_else(|| estimate_tokens(text)),
        TokenizerKind::O200kBase => get_o200k()
            .map(|bpe| bpe.encode_with_special_tokens(text).len())
            .unwrap_or_else(|| estimate_tokens(text)),
        TokenizerKind::CharEstimate => estimate_tokens(text),
    }
}

fn estimate_tokens(text: &str) -> usize {
    let mut cjk = 0usize;
    let mut ascii = 0usize;
    for ch in text.chars() {
        if ch.is_ascii() {
            ascii += 1;
        } else {
            cjk += 1;
        }
    }
    cjk + ascii.div_ceil(4)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tiktoken_counts_english_and_cjk() {
        let en = count_tokens("Hello, Rust SillyTavern!", TokenizerKind::Cl100kBase);
        let zh = count_tokens("你好，欢迎来到酒馆！", TokenizerKind::O200kBase);
        assert!((4..=12).contains(&en));
        assert!((4..=20).contains(&zh));
    }
}
