use std::path::Path;

use http::StatusCode;
use serde_json::{Value, json};

use rst_core::AppPaths;
use rst_server::{ServerConfig, spawn_loopback};
use rst_storage::Storage;

#[tokio::test]
async fn m2_end_to_end_regex_variables_branches_bulk_and_themes() {
    let base = std::env::temp_dir().join(format!("rst_m2_e2e_{}", uuid::Uuid::new_v4()));
    let paths = AppPaths::new(&base);
    let storage = Storage::open(&paths).expect("storage");
    let server = spawn_loopback(paths, storage, ServerConfig::default())
        .await
        .expect("spawn server");

    let client = reqwest::Client::new();
    let token = server.session_token.as_str();
    let url = |p: &str| format!("{}{p}", server.base_url());

    // 1. Regex CRUD + lookahead live test
    let rx: Value = client
        .post(url("/api/regex"))
        .header("x-rst-token", token)
        .json(&json!({
            "scope": "global",
            "script": {
                "scriptName": "Strip Status Tag",
                "findRegex": "/(?<=\\[HP:)\\d+(?=\\])/g",
                "replaceString": "MAX",
                "placement": [2],
                "promptOnly": true,
                "markdownOnly": false
            }
        }))
        .send()
        .await
        .expect("create regex")
        .json()
        .await
        .expect("rx json");
    assert_eq!(rx["name"], "Strip Status Tag");

    let test_res: Value = client
        .post(url("/api/regex/test"))
        .header("x-rst-token", token)
        .json(&json!({
            "script": rx["script"],
            "input": "Hero status [HP:42]!"
        }))
        .send()
        .await
        .expect("test regex")
        .json()
        .await
        .expect("test json");
    assert_eq!(test_res["output"], "Hero status [HP:MAX]!");

    // 2. Chat + Variables + Prompt Preview confirms dot-path vars & prompt regex both apply
    let chat: Value = client
        .post(url("/api/chats"))
        .header("x-rst-token", token)
        .json(&json!({ "title": "M2 Test", "user_name": "Hero" }))
        .send()
        .await
        .expect("create chat")
        .json()
        .await
        .expect("chat json");
    let chat_id = chat["id"].as_str().expect("chat id").to_string();

    client
        .put(url(&format!("/api/chats/{chat_id}/variables")))
        .header("x-rst-token", token)
        .json(&json!({ "player": { "hp": 88 } }))
        .send()
        .await
        .expect("put chat vars");
    client
        .put(url("/api/variables/global"))
        .header("x-rst-token", token)
        .json(&json!({ "realm": "Teyvat" }))
        .send()
        .await
        .expect("put global vars");

    let msg0: Value = client
        .post(url(&format!("/api/chats/{chat_id}/messages")))
        .header("x-rst-token", token)
        .json(&json!({
            "role": "assistant",
            "name": "Guide",
            "content": "Realm={{getglobalvar::realm}}, HP={{getvar::player.hp}} [HP:88]"
        }))
        .send()
        .await
        .expect("msg 0")
        .json()
        .await
        .expect("msg 0 json");
    let msg1: Value = client
        .post(url(&format!("/api/chats/{chat_id}/messages")))
        .header("x-rst-token", token)
        .json(&json!({ "role": "user", "name": "Hero", "content": "Onward!" }))
        .send()
        .await
        .expect("msg 1")
        .json()
        .await
        .expect("msg 1 json");

    let preview: Value = client
        .post(url("/api/prompt/preview"))
        .header("x-rst-token", token)
        .json(&json!({
            "chat_id": chat_id,
            "worldbook_ids": [],
            "tokenizer": "cl100k_base",
            "mode": "normal"
        }))
        .send()
        .await
        .expect("preview")
        .json()
        .await
        .expect("preview json");
    let msgs_arr = preview["messages"].as_array().expect("messages");
    assert!(
        msgs_arr
            .iter()
            .any(|m| m["content"] == "Realm=Teyvat, HP=88 [HP:MAX]")
    );

    // 3. Branch from mes_index 0 -> new chat has 1 message and records parent_chat_id
    let branched: Value = client
        .post(url(&format!("/api/chats/{chat_id}/branch")))
        .header("x-rst-token", token)
        .json(&json!({ "up_to_mes_index": 0, "title": "Alt Timeline" }))
        .send()
        .await
        .expect("branch chat")
        .json()
        .await
        .expect("branch json");
    assert_eq!(branched["messages"].as_array().unwrap().len(), 1);
    assert_eq!(
        branched["header"]["chat_metadata"]["parent_chat_id"],
        chat_id
    );

    // 4. Bulk hide messages on original chat
    let bulk: Value = client
        .post(url("/api/messages/bulk"))
        .header("x-rst-token", token)
        .json(&json!({
            "ids": [msg0["id"], msg1["id"]],
            "action": "hide"
        }))
        .send()
        .await
        .expect("bulk hide")
        .json()
        .await
        .expect("bulk json");
    assert_eq!(bulk["affected"], 2);

    // 5. Real Moon Theme import over HTTP if local fixture exists
    let moon_path = Path::new(r"D:\GAME\Rust-SillyTavern\测试\月亮浅眠（前端布局测试）.json");
    if moon_path.is_file() {
        let theme_val: Value =
            serde_json::from_str(&std::fs::read_to_string(moon_path).expect("moon theme"))
                .expect("theme json");
        let resp = client
            .post(url("/api/themes"))
            .header("x-rst-token", token)
            .json(&json!({ "name": "月亮浅眠", "theme": theme_val }))
            .send()
            .await
            .expect("import moon theme");
        assert_eq!(resp.status(), StatusCode::OK);
    }

    server.shutdown().await;
    let _ = std::fs::remove_dir_all(&base);
}
