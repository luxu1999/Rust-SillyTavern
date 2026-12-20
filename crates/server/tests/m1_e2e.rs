use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::Path;

use axum::Router;
use axum::response::IntoResponse;
use axum::routing::post;
use http::{HeaderValue, StatusCode, header};
use serde_json::{Value, json};
use tokio::net::TcpListener;

use rst_assets::{CharacterCard, png_chunks::generate_placeholder_png};
use rst_core::AppPaths;
use rst_server::{ServerConfig, spawn_loopback};
use rst_storage::Storage;

/// Spins up a tiny local mock OpenAI-compatible SSE server emitting `<think>` reasoning + text deltas.
async fn spawn_mock_openai() -> SocketAddr {
    let app = Router::new().route(
        "/v1/chat/completions",
        post(|| async {
            let sse_body = concat!(
                "data: {\"choices\":[{\"delta\":{\"content\":\"<think>Checking tavern\"}}]}\n\n",
                "data: {\"choices\":[{\"delta\":{\"content\":\" lore.</think>Welcome \"}}]}\n\n",
                "data: {\"choices\":[{\"delta\":{\"content\":\"to Rust-SillyTavern!\"}}]}\n\n",
                "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n",
                "data: [DONE]\n\n"
            );
            let mut resp = sse_body.into_response();
            *resp.status_mut() = StatusCode::OK;
            resp.headers_mut().insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static("text/event-stream"),
            );
            resp
        }),
    );

    let listener = TcpListener::bind(SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0))
        .await
        .expect("bind mock llm");
    let addr = listener.local_addr().expect("mock addr");
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    addr
}

#[tokio::test]
async fn m1_end_to_end_http_import_prompt_and_sse_streaming() {
    let base = std::env::temp_dir().join(format!("rst_m1_e2e_{}", uuid::Uuid::new_v4()));
    let paths = AppPaths::new(&base);
    let storage = Storage::open(&paths).expect("storage");
    let server = spawn_loopback(paths, storage, ServerConfig::default())
        .await
        .expect("spawn server");

    let mock_addr = spawn_mock_openai().await;
    let client = reqwest::Client::new();
    let token = server.session_token.as_str();
    let url = |p: &str| format!("{}{p}", server.base_url());

    // 1. Store isolated API key in secrets.json and verify masking
    let secrets: Value = client
        .put(url("/api/secrets/openai_api_key"))
        .header("x-rst-token", token)
        .json(&json!({ "value": "sk-mock-secret-9999" }))
        .send()
        .await
        .expect("put secret")
        .json()
        .await
        .expect("secret json");
    assert_eq!(secrets[0]["preview"], "sk-m••••9999");

    // 2. Import PNG character card via multipart API
    let mut card = CharacterCard::new_v2("Lyra");
    card.data.first_mes = "Welcome traveler!".into();
    card.data.description = "Keeper of the starlit tavern.".into();
    let png = card
        .to_png_bytes(&generate_placeholder_png(64).expect("png"))
        .expect("embed png");

    let form = reqwest::multipart::Form::new().part(
        "file",
        reqwest::multipart::Part::bytes(png)
            .file_name("lyra.png")
            .mime_str("image/png")
            .expect("mime"),
    );
    let created_char: Value = client
        .post(url("/api/characters/import"))
        .header("x-rst-token", token)
        .multipart(form)
        .send()
        .await
        .expect("import char")
        .json()
        .await
        .expect("char json");
    let char_id = created_char["id"].as_str().expect("char id").to_string();
    assert_eq!(created_char["name"], "Lyra");

    // 3. Create chat and append user message
    let chat: Value = client
        .post(url("/api/chats"))
        .header("x-rst-token", token)
        .json(&json!({ "character_id": char_id, "user_name": "Rowan" }))
        .send()
        .await
        .expect("create chat")
        .json()
        .await
        .expect("chat json");
    let chat_id = chat["id"].as_str().expect("chat id").to_string();

    let _user_msg: Value = client
        .post(url(&format!("/api/chats/{chat_id}/messages")))
        .header("x-rst-token", token)
        .json(&json!({ "role": "user", "name": "Rowan", "content": "Hello Lyra!" }))
        .send()
        .await
        .expect("append user msg")
        .json()
        .await
        .expect("user msg json");

    // 4. Preview prompt via Itemized Prompt Inspector API
    let preview: Value = client
        .post(url("/api/prompt/preview"))
        .header("x-rst-token", token)
        .json(&json!({
            "chat_id": chat_id,
            "character_id": char_id,
            "worldbook_ids": [],
            "tokenizer": "cl100k_base",
            "mode": "normal"
        }))
        .send()
        .await
        .expect("preview prompt")
        .json()
        .await
        .expect("preview json");
    assert!(preview["total_tokens"].as_u64().unwrap_or(0) > 0);

    // 5. Stream chat generation against local mock OpenAI SSE server
    let sse_resp = client
        .post(url("/api/chat/generate"))
        .header("x-rst-token", token)
        .json(&json!({
            "chat_id": chat_id,
            "character_id": char_id,
            "worldbook_ids": [],
            "tokenizer": "cl100k_base",
            "mode": "normal",
            "llm": {
                "provider": "open_ai_compatible",
                "base_url": format!("http://127.0.0.1:{}/v1", mock_addr.port()),
                "model": "mock-gpt"
            }
        }))
        .send()
        .await
        .expect("stream generate");
    assert_eq!(sse_resp.status(), StatusCode::OK);
    let sse_text = sse_resp.text().await.expect("sse text");
    assert!(sse_text.contains("event: reasoning"));
    assert!(sse_text.contains("event: token"));
    assert!(sse_text.contains("event: done"));

    // 6. Verify persisted assistant message captured both reasoning and content
    let refreshed: Value = client
        .get(url(&format!("/api/chats/{chat_id}")))
        .header("x-rst-token", token)
        .send()
        .await
        .expect("get chat")
        .json()
        .await
        .expect("chat json");
    let msgs = refreshed["messages"].as_array().expect("messages array");
    assert_eq!(msgs.len(), 3);
    assert_eq!(msgs[2]["content"], "Welcome to Rust-SillyTavern!");
    assert_eq!(msgs[2]["reasoning"], "Checking tavern lore.");

    // 7. Test Regenerate mode pushes Swipe #2 onto message #2
    let regen_resp = client
        .post(url("/api/chat/generate"))
        .header("x-rst-token", token)
        .json(&json!({
            "chat_id": chat_id,
            "character_id": char_id,
            "worldbook_ids": [],
            "tokenizer": "cl100k_base",
            "mode": "regenerate",
            "llm": {
                "provider": "open_ai_compatible",
                "base_url": format!("http://127.0.0.1:{}/v1", mock_addr.port()),
                "model": "mock-gpt"
            }
        }))
        .send()
        .await
        .expect("regenerate");
    let _ = regen_resp.text().await;

    let after_regen: Value = client
        .get(url(&format!("/api/chats/{chat_id}")))
        .header("x-rst-token", token)
        .send()
        .await
        .expect("get chat after regen")
        .json()
        .await
        .expect("chat json");
    assert_eq!(
        after_regen["messages"][2]["swipes"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(after_regen["messages"][2]["swipe_id"], 1);

    // 8. If local user fixtures exist, also verify importing real preset, worldbook, and 5.32 MB JSONL over HTTP!
    let test_dir = Path::new(r"D:\GAME\Rust-SillyTavern\测试");
    if test_dir.is_dir() {
        let preset_file = test_dir.join("创世回廊v0.6.8fix - 星月夜 (预设测试).json");
        let wb_file =
            test_dir.join("main_Genshin Impact Ultimate Lorebook_world_info（世界树测试）.json");
        let chat_file = test_dir.join("聊天测试.jsonl");
        if preset_file.is_file() && wb_file.is_file() && chat_file.is_file() {
            let preset_val: Value =
                serde_json::from_str(&std::fs::read_to_string(&preset_file).expect("preset"))
                    .expect("preset json");
            let p_res = client
                .post(url("/api/presets"))
                .header("x-rst-token", token)
                .json(&json!({ "name": "星月夜", "preset": preset_val }))
                .send()
                .await
                .expect("import preset");
            assert_eq!(p_res.status(), StatusCode::OK);

            let wb_val: Value =
                serde_json::from_str(&std::fs::read_to_string(&wb_file).expect("wb"))
                    .expect("wb json");
            let wb_res = client
                .post(url("/api/worldbooks"))
                .header("x-rst-token", token)
                .json(&json!({ "name": "Genshin", "worldbook": wb_val }))
                .send()
                .await
                .expect("import wb");
            assert_eq!(wb_res.status(), StatusCode::OK);

            let jsonl_raw = std::fs::read_to_string(&chat_file).expect("read jsonl");
            let c_res = client
                .post(url("/api/chats/import"))
                .header("x-rst-token", token)
                .json(&json!({ "title": "Real 5MB Chat", "jsonl": jsonl_raw }))
                .send()
                .await
                .expect("import jsonl");
            assert_eq!(c_res.status(), StatusCode::OK);
            let imported_chat: Value = c_res.json().await.expect("imported chat json");
            assert_eq!(imported_chat["messages"].as_array().unwrap().len(), 218);
        }
    }

    server.shutdown().await;
    let _ = std::fs::remove_dir_all(&base);
}
