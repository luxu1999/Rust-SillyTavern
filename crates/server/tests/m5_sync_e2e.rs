use http::StatusCode;
use serde_json::{Value, json};

use rst_core::AppPaths;
use rst_server::{ServerConfig, spawn_loopback};
use rst_storage::Storage;

#[tokio::test]
async fn m5_lan_wifi_sync_transfers_assets_with_pin_and_excludes_secrets() {
    let base_a = std::env::temp_dir().join(format!("rst_m5_a_{}", uuid::Uuid::new_v4()));
    let base_b = std::env::temp_dir().join(format!("rst_m5_b_{}", uuid::Uuid::new_v4()));

    let paths_a = AppPaths::new(&base_a);
    let storage_a = Storage::open(&paths_a).expect("storage A");
    let server_a = spawn_loopback(paths_a, storage_a, ServerConfig::default())
        .await
        .expect("server A");

    let paths_b = AppPaths::new(&base_b);
    let storage_b = Storage::open(&paths_b).expect("storage B");
    let server_b = spawn_loopback(paths_b, storage_b, ServerConfig::default())
        .await
        .expect("server B");

    let client = reqwest::Client::new();
    let tok_a = server_a.session_token.as_str();
    let tok_b = server_b.session_token.as_str();
    let url_a = |p: &str| format!("{}{p}", server_a.base_url());
    let url_b = |p: &str| format!("{}{p}", server_b.base_url());

    // 1. Seed Device A (PC) with a secret, character, preset, theme, and chat
    client
        .put(url_a("/api/secrets/openai_api_key"))
        .header("x-rst-token", tok_a)
        .json(&json!({ "value": "sk-super-secret-never-sync" }))
        .send()
        .await
        .expect("put secret A");

    let char_a: Value = client
        .post(url_a("/api/characters"))
        .header("x-rst-token", tok_a)
        .json(&json!({
            "card": {
                "spec": "chara_card_v2",
                "spec_version": "2.0",
                "data": { "name": "璃月导游", "first_mes": "欢迎来到璃月港！" }
            }
        }))
        .send()
        .await
        .expect("create char A")
        .json()
        .await
        .expect("char A json");
    let char_id = char_a["id"].as_str().expect("char id");

    let chat_a: Value = client
        .post(url_a("/api/chats"))
        .header("x-rst-token", tok_a)
        .json(&json!({ "character_id": char_id, "title": "海灯节之夜", "user_name": "旅者" }))
        .send()
        .await
        .expect("create chat A")
        .json()
        .await
        .expect("chat A json");
    let chat_id = chat_a["id"].as_str().expect("chat id");
    client
        .post(url_a(&format!("/api/chats/{chat_id}/messages")))
        .header("x-rst-token", tok_a)
        .json(&json!({ "role": "user", "name": "旅者", "content": "今年的霄灯真美！" }))
        .send()
        .await
        .expect("append msg A");

    // 2. Start opt-in LAN Sync Host on Device A
    let lan: Value = client
        .post(url_a("/api/sync/lan/start"))
        .header("x-rst-token", tok_a)
        .send()
        .await
        .expect("start lan")
        .json()
        .await
        .expect("lan json");
    assert_eq!(lan["running"], true);
    let port = lan["port"].as_u64().expect("lan port");
    let pin = lan["pin"].as_str().expect("pin").to_string();
    assert_eq!(pin.len(), 6);
    let local_peer_url = format!("http://127.0.0.1:{port}");

    // Wrong PIN must be rejected with 401
    let bad_resp = client
        .get(format!("{local_peer_url}/sync/bundle?pin=000000"))
        .send()
        .await
        .expect("bad pin req");
    if pin != "000000" {
        assert_eq!(bad_resp.status(), StatusCode::UNAUTHORIZED);
    }

    // Raw bundle must NOT contain secret key
    let raw_bundle_text = client
        .get(format!("{local_peer_url}/sync/bundle?pin={pin}"))
        .send()
        .await
        .expect("good pin req")
        .text()
        .await
        .expect("bundle text");
    assert!(!raw_bundle_text.contains("sk-super-secret-never-sync"));

    // 3. Device B (Android phone) pulls from Device A over LAN URL + PIN
    let summary: Value = client
        .post(url_b("/api/sync/pull-remote"))
        .header("x-rst-token", tok_b)
        .json(&json!({ "peer_url": local_peer_url, "pin": pin }))
        .send()
        .await
        .expect("pull remote")
        .json()
        .await
        .expect("summary json");
    assert_eq!(summary["characters"], 1);
    assert_eq!(summary["chats_imported"], 1);

    // Verify Device B now holds the character & chat
    let chars_b: Value = client
        .get(url_b("/api/characters"))
        .header("x-rst-token", tok_b)
        .send()
        .await
        .expect("chars B")
        .json()
        .await
        .expect("chars B json");
    assert_eq!(chars_b.as_array().unwrap().len(), 1);
    assert_eq!(chars_b[0]["name"], "璃月导游");

    // Re-pulling skips duplicate chat cleanly
    let summary2: Value = client
        .post(url_b("/api/sync/pull-remote"))
        .header("x-rst-token", tok_b)
        .json(&json!({ "peer_url": local_peer_url, "pin": pin }))
        .send()
        .await
        .expect("pull remote 2")
        .json()
        .await
        .expect("summary 2 json");
    assert_eq!(summary2["chats_imported"], 0);
    assert_eq!(summary2["chats_skipped"], 1);

    // 4. Stop LAN sync host
    let stopped: Value = client
        .post(url_a("/api/sync/lan/stop"))
        .header("x-rst-token", tok_a)
        .send()
        .await
        .expect("stop lan")
        .json()
        .await
        .expect("stopped json");
    assert_eq!(stopped["stopped"], true);

    server_a.shutdown().await;
    server_b.shutdown().await;
    let _ = std::fs::remove_dir_all(&base_a);
    let _ = std::fs::remove_dir_all(&base_b);
}
