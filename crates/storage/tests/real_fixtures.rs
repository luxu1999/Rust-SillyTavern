use std::path::Path;
use std::time::Instant;

use rst_assets::{
    CharacterCard, ChatCompletionPreset, Worldbook, export_chat_jsonl, parse_chat_jsonl,
    png_chunks::generate_thumbnail_png,
};
use rst_storage::Storage;

#[test]
fn storage_repositories_full_roundtrip() {
    let storage = Storage::open_in_memory().expect("in-memory storage");

    let mut card = CharacterCard::new_v2("Elara");
    card.data.first_mes = "Greetings!".into();
    card.data.alternate_greetings = vec!["Hello again!".into()];
    card.data.tags = vec!["fantasy".into()];
    let saved_char = storage
        .upsert_character(None, &card, "elara.png", Some(true))
        .expect("upsert char");
    assert_eq!(storage.list_characters().expect("list").len(), 1);

    let chat = storage
        .create_chat(
            Some(saved_char.id.clone()),
            "Elara Chat",
            "Traveler",
            "Elara",
            vec!["Greetings!".into(), "Hello again!".into()],
        )
        .expect("create chat");
    assert_eq!(chat.messages.len(), 1);
    assert_eq!(chat.messages[0].swipes.len(), 2);

    let msg = storage
        .append_message(
            &chat.id,
            "user",
            "Traveler",
            "Show me the starlight spire",
            None,
        )
        .expect("append");
    assert_eq!(msg.mes_index, 1);

    let hits = storage
        .search_messages_fts("starlight", 10)
        .expect("fts search");
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].message_id, msg.id);
}

#[test]
fn real_local_sillytavern_fixtures_lossless_roundtrip() {
    let test_dir = Path::new(r"D:\GAME\Rust-SillyTavern\测试");
    if !test_dir.is_dir() {
        return;
    }

    let storage = Storage::open_in_memory().expect("in-memory storage");

    // 1. Real 832 KB Chat Completion Preset
    let preset_path = test_dir.join("创世回廊v0.6.8fix - 星月夜 (预设测试).json");
    if preset_path.is_file() {
        let t0 = Instant::now();
        let raw = std::fs::read_to_string(&preset_path).expect("read preset");
        let preset = ChatCompletionPreset::from_json_str(&raw).expect("parse real preset");
        let resolved = preset.resolve_prompts(None);
        let saved = storage
            .upsert_preset(None, "星月夜", "chat_completion", &preset)
            .expect("save preset");
        let loaded = storage
            .get_preset(&saved.id)
            .expect("get preset")
            .expect("preset exists");
        assert_eq!(loaded.preset.prompts.len(), preset.prompts.len());
        assert_eq!(loaded.preset.extensions, preset.extensions);
        println!(
            "[REAL PRESET] {} prompts ({} ordered) round-tripped in {:?}",
            preset.prompts.len(),
            resolved.len(),
            t0.elapsed()
        );
    }

    // 2. Real 653 KB Worldbook (239 entries)
    let wb_path =
        test_dir.join("main_Genshin Impact Ultimate Lorebook_world_info（世界树测试）.json");
    if wb_path.is_file() {
        let t0 = Instant::now();
        let raw = std::fs::read_to_string(&wb_path).expect("read worldbook");
        let wb = Worldbook::from_json_str(&raw).expect("parse real worldbook");
        let saved = storage
            .upsert_worldbook(None, "Genshin Lorebook", &wb)
            .expect("save worldbook");
        let loaded = storage
            .get_worldbook(&saved.id)
            .expect("get worldbook")
            .expect("wb exists");
        assert_eq!(loaded.worldbook.entries.len(), wb.entries.len());
        assert_eq!(loaded.worldbook, wb);
        println!(
            "[REAL WORLDBOOK] {} entries round-tripped losslessly in {:?}",
            wb.entries.len(),
            t0.elapsed()
        );
    }

    // 3. Real 5.58 MB Chat JSONL (218 messages + rich extension fields)
    let chat_path = test_dir.join("聊天测试.jsonl");
    if chat_path.is_file() {
        let t0 = Instant::now();
        let raw = std::fs::read_to_string(&chat_path).expect("read chat jsonl");
        let parsed = parse_chat_jsonl(&raw).expect("parse real jsonl");
        let imported = storage
            .import_parsed_chat(None, "Real Chat Test", &parsed)
            .expect("import chat to SQLite");
        assert_eq!(imported.messages.len(), parsed.messages.len());

        let exported_chat = storage
            .export_parsed_chat(&imported.id)
            .expect("export chat")
            .expect("chat exists");
        assert_eq!(exported_chat.header, parsed.header);
        assert_eq!(exported_chat.messages.len(), parsed.messages.len());
        // Verify extension root fields on message 0 survived SQLite roundtrip!
        assert_eq!(
            exported_chat.messages[0].extra_fields.get("hash_sheets"),
            parsed.messages[0].extra_fields.get("hash_sheets")
        );
        let re_jsonl = export_chat_jsonl(&exported_chat).expect("serialize jsonl");
        assert!(!re_jsonl.is_empty());
        println!(
            "[REAL CHAT JSONL] {:.2} MB ({} messages) imported + exported losslessly in {:?}",
            raw.len() as f64 / (1024.0 * 1024.0),
            parsed.messages.len(),
            t0.elapsed()
        );
    }

    // 4. Real PNG Character Card from local reference ST
    let png_card_path = Path::new(r"D:\AI\SillyTavern\default\content\default_Seraphina.png");
    if png_card_path.is_file() {
        let t0 = Instant::now();
        let png_bytes = std::fs::read(png_card_path).expect("read png");
        let card = CharacterCard::from_png_bytes(&png_bytes).expect("parse real png card");
        let re_png = card.to_png_bytes(&png_bytes).expect("re-embed png");
        let reparsed = CharacterCard::from_png_bytes(&re_png).expect("reparse png");
        assert_eq!(card.data.name, reparsed.data.name);
        let thumb = generate_thumbnail_png(&png_bytes, 256).expect("thumbnail");
        assert!(!thumb.is_empty());
        println!(
            "[REAL PNG CARD] '{}' ({:?}) round-tripped + thumbnail ({} B) in {:?}",
            card.data.name,
            card.detected_spec(),
            thumb.len(),
            t0.elapsed()
        );
    }
}
