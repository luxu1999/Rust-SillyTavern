use std::io::{Cursor, Write};

use http::StatusCode;
use serde_json::{Value, json};
use zip::write::SimpleFileOptions;

use rst_core::AppPaths;
use rst_server::{ServerConfig, spawn_loopback};
use rst_storage::Storage;

fn build_sample_extension_zip() -> Vec<u8> {
    let buf = Cursor::new(Vec::new());
    let mut writer = zip::ZipWriter::new(buf);
    let opts = SimpleFileOptions::default();

    writer
        .start_file("demo-ext-main/manifest.json", opts)
        .expect("start manifest");
    writer
        .write_all(
            br#"{
                "display_name": "Demo Compat Extension",
                "loading_order": 50,
                "js": "index.js",
                "css": "style.css",
                "author": "Community",
                "version": "1.2.0"
            }"#,
        )
        .expect("write manifest");

    writer
        .start_file("demo-ext-main/index.js", opts)
        .expect("start index.js");
    writer
        .write_all(
            br#"
import { eventSource, event_types, setExtensionPrompt } from '../../../../script.js';
import { extension_settings, getContext } from '../../../extensions.js';
import { SlashCommandParser } from '../../../slash-commands/SlashCommandParser.js';

export function initDemo() {
    setExtensionPrompt('demo', 'hello', 1, 0);
    return { eventSource, event_types, extension_settings, getContext, SlashCommandParser };
}
"#,
        )
        .expect("write index.js");

    writer
        .start_file("demo-ext-main/style.css", opts)
        .expect("start style.css");
    writer
        .write_all(b".demo-ext-badge { color: cyan; }")
        .expect("write style.css");

    writer.finish().expect("finish zip").into_inner()
}

#[tokio::test]
async fn m3_end_to_end_extensions_groups_multimodal_summary_tokenizer_and_backups() {
    let base = std::env::temp_dir().join(format!("rst_m3_e2e_{}", uuid::Uuid::new_v4()));
    let paths = AppPaths::new(&base);
    let storage = Storage::open(&paths).expect("storage");
    let server = spawn_loopback(paths, storage, ServerConfig::default())
        .await
        .expect("spawn server");

    let client = reqwest::Client::new();
    let token = server.session_token.as_str();
    let url = |p: &str| format!("{}{p}", server.base_url());

    // -------------------------------------------------------------------------
    // 1. M3-1 & M3-2: Git-free ZIP install + ES module import rewriting + shim
    // -------------------------------------------------------------------------
    let zip_bytes = build_sample_extension_zip();
    let form = reqwest::multipart::Form::new().part(
        "file",
        reqwest::multipart::Part::bytes(zip_bytes)
            .file_name("demo-compat-ext.zip")
            .mime_str("application/zip")
            .expect("mime"),
    );

    let installed: Value = client
        .post(url("/api/extensions/install-zip"))
        .header("x-rst-token", token)
        .multipart(form)
        .send()
        .await
        .expect("install zip")
        .json()
        .await
        .expect("installed json");

    let ext_id = installed["id"].as_str().expect("ext id").to_string();
    assert_eq!(installed["display_name"], "Demo Compat Extension");
    assert_eq!(installed["version"], "1.2.0");
    assert_eq!(installed["enabled"], true);

    let js_entry = installed["js_entry"].as_str().expect("js_entry");
    let rewritten_js = client
        .get(url(js_entry))
        .header("x-rst-token", token)
        .send()
        .await
        .expect("fetch rewritten js")
        .text()
        .await
        .expect("js text");
    assert!(
        rewritten_js.contains("from '/compat/st-shim/script.js'"),
        "expected script.js rewrite, got:\n{rewritten_js}"
    );
    assert!(
        rewritten_js.contains("from '/compat/st-shim/extensions.js'"),
        "expected extensions.js rewrite, got:\n{rewritten_js}"
    );

    // Verify virtual ST-Compat ES shim endpoints serve valid JS
    let shim_resp = client
        .get(url("/compat/st-shim/script.js"))
        .header("x-rst-token", token)
        .send()
        .await
        .expect("fetch compat shim");
    assert_eq!(shim_resp.status(), StatusCode::OK);
    let shim_body = shim_resp.text().await.expect("shim text");
    assert!(shim_body.contains("window.__RST_ST_SHIM__"));

    // Toggle disabled & verify persistence in list
    let toggled: Value = client
        .put(url(&format!("/api/extensions/{ext_id}/toggle")))
        .header("x-rst-token", token)
        .json(&json!({ "enabled": false }))
        .send()
        .await
        .expect("toggle ext")
        .json()
        .await
        .expect("toggled json");
    assert_eq!(toggled["enabled"], false);

    // Uninstall
    let del_ext: Value = client
        .delete(url(&format!("/api/extensions/{ext_id}")))
        .header("x-rst-token", token)
        .send()
        .await
        .expect("delete ext")
        .json()
        .await
        .expect("del ext json");
    assert_eq!(del_ext["deleted"], true);

    // -------------------------------------------------------------------------
    // 2. M3-4 & M3-5: Group Chat + Natural Speaker + Summary + Extensions + Multimodal
    // -------------------------------------------------------------------------
    let alice: Value = client
        .post(url("/api/characters"))
        .header("x-rst-token", token)
        .json(&json!({
            "card": {
                "spec": "chara_card_v2",
                "spec_version": "2.0",
                "data": {
                    "name": "Alice",
                    "personality": "Cheerful mage",
                    "first_mes": "Welcome to the tavern!"
                }
            }
        }))
        .send()
        .await
        .expect("create alice")
        .json()
        .await
        .expect("alice json");
    let bob: Value = client
        .post(url("/api/characters"))
        .header("x-rst-token", token)
        .json(&json!({
            "card": {
                "spec": "chara_card_v2",
                "spec_version": "2.0",
                "data": {
                    "name": "Bob",
                    "personality": "Grumpy blacksmith",
                    "first_mes": "Need a blade forged?"
                }
            }
        }))
        .send()
        .await
        .expect("create bob")
        .json()
        .await
        .expect("bob json");

    let alice_id = alice["id"].as_str().expect("alice id");
    let bob_id = bob["id"].as_str().expect("bob id");

    let group: Value = client
        .post(url("/api/groups"))
        .header("x-rst-token", token)
        .json(&json!({
            "id": "",
            "name": "Tavern Party",
            "members": [alice_id, bob_id],
            "muted": [],
            "activation_strategy": 0,
            "allow_self_responses": false,
            "description": "Two adventurers at the hearth"
        }))
        .send()
        .await
        .expect("create group")
        .json()
        .await
        .expect("group json");
    let group_id = group["id"].as_str().expect("group id").to_string();

    let group_chat: Value = client
        .post(url(&format!("/api/groups/{group_id}/chats")))
        .header("x-rst-token", token)
        .json(&json!({ "user_name": "Traveler" }))
        .send()
        .await
        .expect("create group chat")
        .json()
        .await
        .expect("group chat json");
    let chat_id = group_chat["id"].as_str().expect("chat id").to_string();
    // Opening greeting from first non-muted member (Alice)
    assert_eq!(group_chat["messages"].as_array().unwrap().len(), 1);
    assert_eq!(group_chat["messages"][0]["name"], "Alice");

    // Append user turn explicitly mentioning Bob
    client
        .post(url(&format!("/api/chats/{chat_id}/messages")))
        .header("x-rst-token", token)
        .json(&json!({
            "role": "user",
            "name": "Traveler",
            "content": "Hey Bob, can you inspect this sword?"
        }))
        .send()
        .await
        .expect("append user msg");

    // Set chat summary (Memory / Summarize)
    client
        .put(url(&format!("/api/chats/{chat_id}/summary")))
        .header("x-rst-token", token)
        .json(&json!({
            "text": "The party just arrived at the frontier village.",
            "depth": 1,
            "enabled": true
        }))
        .send()
        .await
        .expect("put summary");

    // Preview prompt with Group + Summary + Extension Prompt + Text Doc + Image Attachment
    let preview: Value = client
        .post(url("/api/prompt/preview"))
        .header("x-rst-token", token)
        .json(&json!({
            "chat_id": chat_id,
            "group_id": group_id,
            "worldbook_ids": [],
            "tokenizer": "cl100k_base",
            "mode": "normal",
            "extension_prompts": [
                { "key": "tracker", "value": "[ExtInject] Weather: Rainy", "depth": 0, "role": 0 }
            ],
            "text_attachments": [
                { "name": "sword_spec.txt", "content": "Forged from starlight iron." }
            ],
            "image_attachments": [
                { "mime_type": "image/png", "base64_data": "iVBORw0KGgo=", "name": "blade.png" }
            ]
        }))
        .send()
        .await
        .expect("preview prompt")
        .json()
        .await
        .expect("preview json");

    let msgs = preview["messages"].as_array().expect("messages array");
    assert!(
        msgs.iter().any(|m| m["content"]
            .as_str()
            .unwrap_or("")
            .contains("Reply strictly as Bob.")),
        "expected Group Chat natural mention to select Bob"
    );
    assert!(
        msgs.iter().any(|m| m["content"]
            .as_str()
            .unwrap_or("")
            .contains("[Story Summary]\nThe party just arrived")),
        "expected chat summary injection"
    );
    assert!(
        msgs.iter()
            .any(|m| m["content"].as_str().unwrap_or("") == "[ExtInject] Weather: Rainy"),
        "expected setExtensionPrompt injection"
    );
    assert!(
        msgs.iter().any(|m| m["content"]
            .as_str()
            .unwrap_or("")
            .contains("[Attachment: sword_spec.txt]")),
        "expected text attachment injection"
    );
    let user_with_img = msgs
        .iter()
        .rev()
        .find(|m| m["role"] == "user")
        .expect("user message");
    assert_eq!(user_with_img["images"].as_array().unwrap().len(), 1);
    assert_eq!(user_with_img["images"][0]["mime_type"], "image/png");

    // -------------------------------------------------------------------------
    // 3. M3-5: Token Counter API
    // -------------------------------------------------------------------------
    let tok: Value = client
        .post(url("/api/tokenizer/count"))
        .header("x-rst-token", token)
        .json(&json!({
            "text": "Hello Rust-SillyTavern! 你好酒馆！",
            "tokenizer": "cl100k_base"
        }))
        .send()
        .await
        .expect("count tokens")
        .json()
        .await
        .expect("tok json");
    let count = tok["count"].as_u64().expect("token count");
    assert!(count > 0);
    assert_eq!(tok["tokens"].as_array().unwrap().len() as u64, count);

    // -------------------------------------------------------------------------
    // 4. M3-5: Chat JSONL Snapshot Backup & Restore
    // -------------------------------------------------------------------------
    let backup: Value = client
        .post(url("/api/backups"))
        .header("x-rst-token", token)
        .json(&json!({ "chat_id": chat_id }))
        .send()
        .await
        .expect("create backup")
        .json()
        .await
        .expect("backup json");
    let filename = backup["filename"].as_str().expect("backup filename");
    assert!(filename.ends_with(".jsonl"));

    let backups: Value = client
        .get(url("/api/backups"))
        .header("x-rst-token", token)
        .send()
        .await
        .expect("list backups")
        .json()
        .await
        .expect("backups list");
    assert!(
        backups
            .as_array()
            .unwrap()
            .iter()
            .any(|b| b["filename"] == filename)
    );

    let restored: Value = client
        .post(url(&format!("/api/backups/{filename}/restore")))
        .header("x-rst-token", token)
        .send()
        .await
        .expect("restore backup")
        .json()
        .await
        .expect("restored json");
    assert_eq!(restored["messages"].as_array().unwrap().len(), 2);

    let del_bk: Value = client
        .delete(url(&format!("/api/backups/{filename}")))
        .header("x-rst-token", token)
        .send()
        .await
        .expect("delete backup")
        .json()
        .await
        .expect("del bk json");
    assert_eq!(del_bk["deleted"], true);

    server.shutdown().await;
    let _ = std::fs::remove_dir_all(&base);
}
