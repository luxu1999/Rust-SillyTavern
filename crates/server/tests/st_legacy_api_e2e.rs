use std::time::Duration;

use rst_core::AppPaths;
use rst_server::{ServerConfig, spawn_loopback};
use rst_storage::Storage;
use serde_json::{Value, json};

#[tokio::test]
async fn st_legacy_api_and_extra_macros_end_to_end() {
    let tmp = std::env::temp_dir().join(format!("rst_legacy_e2e_{}", uuid::Uuid::new_v4()));
    let paths = AppPaths::new(&tmp);
    let storage = Storage::open(&paths).expect("open storage");

    let server = spawn_loopback(paths, storage, ServerConfig::default())
        .await
        .expect("spawn loopback server");
    let base = server.base_url();
    let token = server.session_token.as_str().to_string();

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .expect("http client");

    // 1. Direct root /lib.js, /script.js, /scripts/* routes serve valid JS (never HTML)
    for path in [
        "/lib.js",
        "/script.js",
        "/scripts/f-localStorage.js",
        "/scripts/group-chats.js",
    ] {
        let resp = client
            .get(format!("{base}{path}"))
            .send()
            .await
            .expect(path);
        assert_eq!(resp.status(), 200, "route {path} must return 200");
        let ct = resp
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        assert!(
            ct.contains("javascript"),
            "route {path} must be JS, got {ct}"
        );
    }

    // 2. Legacy /api/settings/save & /api/settings/get (stripping secrets/api_key)
    let resp = client
        .post(format!("{base}/api/settings/save"))
        .header("x-rst-token", &token)
        .json(&json!({
            "memory_table_enabled": true,
            "openai_api_key": "sk-MUST-NOT-BE-SAVED"
        }))
        .send()
        .await
        .expect("settings save");
    assert_eq!(resp.status(), 200);

    let settings_res: Value = client
        .post(format!("{base}/api/settings/get"))
        .header("x-rst-token", &token)
        .json(&json!({}))
        .send()
        .await
        .expect("settings get")
        .json()
        .await
        .expect("settings json");
    let settings_str = settings_res["settings"].as_str().unwrap_or("");
    assert!(settings_str.contains("memory_table_enabled"));
    assert!(!settings_str.contains("sk-MUST-NOT-BE-SAVED"));

    // 3. Legacy /api/characters/create, /api/characters/edit, /api/characters/all
    let created: Value = client
        .post(format!("{base}/api/characters/create"))
        .header("x-rst-token", &token)
        .json(&json!({
            "ch_name": "Elena",
            "avatar_url": "elena.png",
            "description": "Scholar in the frost citadel",
            "first_mes": "Welcome back, {{user}}.",
            "extensions": { "tavern_helper": { "enabled": true } }
        }))
        .send()
        .await
        .expect("char create")
        .json()
        .await
        .expect("char create json");
    let char_id = created["id"].as_str().expect("char id").to_string();

    let edited: Value = client
        .post(format!("{base}/api/characters/edit"))
        .header("x-rst-token", &token)
        .json(&json!({
            "avatar_url": "elena.png",
            "world": "FrostLore",
            "extensions": "{\"custom_plugin\":{\"score\":99}}"
        }))
        .send()
        .await
        .expect("char edit")
        .json()
        .await
        .expect("char edit json");
    assert_eq!(
        edited["character"]["data"]["extensions"]["tavern_helper"]["enabled"],
        true
    );
    assert_eq!(
        edited["character"]["data"]["extensions"]["custom_plugin"]["score"],
        99
    );
    assert_eq!(
        edited["character"]["data"]["extensions"]["world"],
        "FrostLore"
    );

    let all_chars: Value = client
        .post(format!("{base}/api/characters/all"))
        .header("x-rst-token", &token)
        .json(&json!({}))
        .send()
        .await
        .expect("chars all")
        .json()
        .await
        .expect("chars all json");
    assert_eq!(all_chars.as_array().map(Vec::len), Some(1));

    // 4. Create a chat, test dynamic extension `extra_macros` inside `/api/prompt/preview`
    let chat_created: Value = client
        .post(format!("{base}/api/chats"))
        .header("x-rst-token", &token)
        .json(&json!({ "character_id": char_id, "title": "Table Test Chat" }))
        .send()
        .await
        .expect("create chat")
        .json()
        .await
        .expect("chat json");
    let chat_id = chat_created["id"].as_str().expect("chat id").to_string();

    let preview: Value = client
        .post(format!("{base}/api/prompt/preview"))
        .header("x-rst-token", &token)
        .json(&json!({
            "chat_id": chat_id,
            "character_id": char_id,
            "worldbook_ids": [],
            "author_note": {
                "content": "Memory Table:\n{{tablePrompt}}\nRows: {{tableData}}",
                "depth": 0,
                "role": "system"
            },
            "extra_macros": {
                "tablePrompt": "[HP=100, Location=Citadel]",
                "tableData": "Row1: Met Elena"
            },
            "tokenizer": "char_estimate",
            "mode": "normal"
        }))
        .send()
        .await
        .expect("prompt preview")
        .json()
        .await
        .expect("preview json");
    let combined = serde_json::to_string(&preview["messages"]).unwrap_or_default();
    assert!(
        combined.contains("[HP=100, Location=Citadel]") && combined.contains("Row1: Met Elena"),
        "Rust prompt pipeline must expand extension extra_macros: {combined}"
    );

    // 5. Legacy /api/chats/get & /api/chats/save
    let save_res: Value = client
        .post(format!("{base}/api/chats/save"))
        .header("x-rst-token", &token)
        .json(&json!({
            "file_name": chat_id,
            "ch_name": "Elena",
            "chat": [
                { "user_name": "User", "character_name": "Elena" },
                { "name": "Elena", "is_user": false, "mes": "Edited by Memory Plugin!" }
            ]
        }))
        .send()
        .await
        .expect("chats save")
        .json()
        .await
        .expect("chats save json");
    assert_eq!(save_res["result"], "ok");

    let got_chat: Value = client
        .post(format!("{base}/api/chats/get"))
        .header("x-rst-token", &token)
        .json(&json!({ "file_name": chat_id }))
        .send()
        .await
        .expect("chats get")
        .json()
        .await
        .expect("chats get json");
    let arr = got_chat.as_array().expect("chat array");
    assert!(arr.len() >= 2);
    assert_eq!(arr[1]["mes"], "Edited by Memory Plugin!");

    // 6. Legacy /api/worldinfo/edit & /api/worldinfo/get
    let wi_edit = client
        .post(format!("{base}/api/worldinfo/edit"))
        .header("x-rst-token", &token)
        .json(&json!({
            "name": "FrostLore",
            "data": { "entries": { "0": { "uid": 0, "key": ["citadel"], "content": "Ancient tower of ice." } } }
        }))
        .send()
        .await
        .expect("wi edit");
    assert_eq!(wi_edit.status(), 200);

    let wi_get: Value = client
        .post(format!("{base}/api/worldinfo/get"))
        .header("x-rst-token", &token)
        .json(&json!({ "name": "FrostLore" }))
        .send()
        .await
        .expect("wi get")
        .json()
        .await
        .expect("wi get json");
    assert!(
        serde_json::to_string(&wi_get)
            .unwrap()
            .contains("Ancient tower of ice.")
    );

    // 7. Legacy /api/files/upload -> GET /user/files/<name> -> /api/files/delete
    let up: Value = client
        .post(format!("{base}/api/files/upload"))
        .header("x-rst-token", &token)
        .json(&json!({
            "name": "plugin-note.txt",
            "data": "data:text/plain;base64,SGVsbG8gUlNUIQ=="
        }))
        .send()
        .await
        .expect("file upload")
        .json()
        .await
        .expect("file upload json");
    let file_path = up["path"].as_str().expect("file path");
    assert_eq!(file_path, "/user/files/plugin-note.txt");

    let fetched = client
        .get(format!("{base}{file_path}"))
        .send()
        .await
        .expect("fetch user file")
        .text()
        .await
        .expect("file text");
    assert_eq!(fetched, "Hello RST!");

    let del = client
        .post(format!("{base}/api/files/delete"))
        .header("x-rst-token", &token)
        .json(&json!({ "path": file_path }))
        .send()
        .await
        .expect("file delete");
    assert_eq!(del.status(), 200);

    // 8. Legacy /api/extensions/version
    let ver: Value = client
        .post(format!("{base}/api/extensions/version"))
        .header("x-rst-token", &token)
        .json(&json!({ "extensionName": "third-party/JS-Slash-Runner" }))
        .send()
        .await
        .expect("ext version")
        .json()
        .await
        .expect("ext version json");
    assert_eq!(ver["isUpToDate"], true);

    server.shutdown().await;
    let _ = std::fs::remove_dir_all(&tmp);
}
