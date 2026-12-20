use std::path::Path;
use std::time::Instant;

use rst_assets::{CharacterCard, ChatCompletionPreset, PersonaRecord, Worldbook, parse_chat_jsonl};
use rst_prompt::{
    AuthorNoteConfig, ChatTurnInput, MacroContext, PromptAssemblyInput, PromptMessage, PromptRole,
    TokenizerKind, assemble_chat_prompt,
};
use serde::Deserialize;

#[derive(Deserialize)]
struct GoldenTurn {
    role: PromptRole,
    name: String,
    content: String,
}

#[derive(Deserialize)]
struct GoldenFixture {
    preset: ChatCompletionPreset,
    character: Option<CharacterCard>,
    persona: Option<PersonaRecord>,
    worldbook: Option<Worldbook>,
    author_note: Option<AuthorNoteConfig>,
    history: Vec<GoldenTurn>,
    expected_messages: Vec<PromptMessage>,
}

fn run_golden_case(rel_path: &str) {
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let fixture_path = manifest_dir.join("../..").join(rel_path);
    let raw = std::fs::read_to_string(&fixture_path).expect("read golden fixture");
    let case: GoldenFixture = serde_json::from_str(&raw).expect("parse golden fixture");

    let history: Vec<ChatTurnInput> = case
        .history
        .into_iter()
        .map(|h| ChatTurnInput {
            role: h.role,
            name: h.name,
            content: h.content,
            is_hidden: false,
        })
        .collect();

    let worldbooks: Vec<(&str, &Worldbook)> = case
        .worldbook
        .as_ref()
        .map(|wb| vec![(wb.name.as_str(), wb)])
        .unwrap_or_default();

    let assembled = assemble_chat_prompt(PromptAssemblyInput {
        preset: &case.preset,
        character: case.character.as_ref(),
        persona: case.persona.as_ref(),
        worldbooks,
        chat_history: &history,
        author_note: case.author_note.as_ref(),
        regex_scripts: &[],
        tokenizer: TokenizerKind::Cl100kBase,
        macro_ctx: MacroContext {
            fixed_date: Some("2026-12-20".into()),
            fixed_time: Some("18:00".into()),
            fixed_weekday: Some("Sunday".into()),
            ..Default::default()
        },
    });

    assert_eq!(assembled.messages, case.expected_messages);
}

#[test]
fn golden_case1_standard_chat_matches_verbatim() {
    run_golden_case("tests/golden/case1_standard_chat.json");
}

#[test]
fn golden_case2_worldinfo_and_squash_matches_verbatim() {
    run_golden_case("tests/golden/case2_worldinfo_squash.json");
}

#[test]
fn golden_case3_context_budget_trims_oldest_messages_first() {
    let preset = ChatCompletionPreset::from_json_str(
        r#"{
            "openai_max_context": 512,
            "openai_max_tokens": 256,
            "prompts": [
                { "identifier": "main", "name": "Main", "role": "system", "content": "Pinned system rule." },
                { "identifier": "chatHistory", "name": "Chat History", "marker": true }
            ]
        }"#,
    )
    .expect("preset");

    let long_chunk = "A".repeat(400);
    let history: Vec<ChatTurnInput> = (0..10)
        .map(|i| ChatTurnInput {
            role: if i % 2 == 0 {
                PromptRole::User
            } else {
                PromptRole::Assistant
            },
            name: format!("Speaker{i}"),
            content: format!("Turn {i}: {long_chunk}"),
            is_hidden: false,
        })
        .collect();

    let assembled = assemble_chat_prompt(PromptAssemblyInput {
        preset: &preset,
        character: None,
        persona: None,
        worldbooks: vec![],
        chat_history: &history,
        author_note: None,
        regex_scripts: &[],
        tokenizer: TokenizerKind::Cl100kBase,
        macro_ctx: MacroContext::default(),
    });

    assert!(assembled.trimmed_messages > 0);
    assert_eq!(assembled.messages[0].content, "Pinned system rule.");
    assert!(
        assembled
            .messages
            .last()
            .expect("last message")
            .content
            .starts_with("Turn 9:")
    );
}

#[test]
fn real_preset_worldbook_and_chat_assemble_cleanly() {
    let test_dir = Path::new(r"D:\GAME\Rust-SillyTavern\测试");
    let preset_path = test_dir.join("创世回廊v0.6.8fix - 星月夜 (预设测试).json");
    let wb_path =
        test_dir.join("main_Genshin Impact Ultimate Lorebook_world_info（世界树测试）.json");
    let chat_path = test_dir.join("聊天测试.jsonl");
    if !preset_path.is_file() || !wb_path.is_file() || !chat_path.is_file() {
        return;
    }

    let t0 = Instant::now();
    let preset = ChatCompletionPreset::from_json_str(
        &std::fs::read_to_string(&preset_path).expect("read preset"),
    )
    .expect("preset");
    let wb =
        Worldbook::from_json_str(&std::fs::read_to_string(&wb_path).expect("read wb")).expect("wb");
    let parsed_chat =
        parse_chat_jsonl(&std::fs::read_to_string(&chat_path).expect("read chat")).expect("chat");

    let history: Vec<ChatTurnInput> = parsed_chat
        .messages
        .iter()
        .map(|m| ChatTurnInput {
            role: match m.role_str() {
                "user" => PromptRole::User,
                "system" => PromptRole::System,
                _ => PromptRole::Assistant,
            },
            name: m.name.clone(),
            content: m.mes.clone(),
            is_hidden: m.is_system,
        })
        .collect();

    let assembled = assemble_chat_prompt(PromptAssemblyInput {
        preset: &preset,
        character: None,
        persona: None,
        worldbooks: vec![("Genshin", &wb)],
        chat_history: &history,
        author_note: None,
        regex_scripts: &[],
        tokenizer: TokenizerKind::Cl100kBase,
        macro_ctx: MacroContext {
            char_name: parsed_chat.header.character_name.clone(),
            user_name: parsed_chat.header.user_name.clone(),
            ..Default::default()
        },
    });

    assert!(!assembled.messages.is_empty());
    assert!(!assembled.triggered_worldinfo.is_empty());
    println!(
        "[REAL PROMPT ASSEMBLY] {} msgs | {} WI triggered | {} tokens | {} trimmed | {:?}",
        assembled.messages.len(),
        assembled.triggered_worldinfo.len(),
        assembled.total_tokens,
        assembled.trimmed_messages,
        t0.elapsed()
    );
}
