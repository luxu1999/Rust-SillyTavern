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

#[tokio::test]
async fn extension_check_updates_single_update_and_batch_update_e2e() {
    use std::io::Write as _;
    use std::sync::{Arc, Mutex};

    use axum::Router;
    use axum::extract::State as AxumState;
    use axum::routing::get;
    use tokio::net::TcpListener;

    fn make_ext_zip(name: &str, version: &str) -> Vec<u8> {
        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut z = zip::ZipWriter::new(&mut buf);
            let opts = zip::write::SimpleFileOptions::default();
            z.start_file(format!("{name}-main/manifest.json"), opts)
                .unwrap();
            let manifest = json!({
                "display_name": name,
                "version": version,
                "js": "index.js",
                "author": "tester"
            });
            z.write_all(manifest.to_string().as_bytes()).unwrap();
            z.start_file(format!("{name}-main/index.js"), opts).unwrap();
            z.write_all(format!("export const ver = '{version}';").as_bytes())
                .unwrap();
            z.finish().unwrap();
        }
        buf.into_inner()
    }

    let remote_ver = Arc::new(Mutex::new("1.0.0".to_string()));
    let mock_app = Router::new()
        .route(
            "/alpha/manifest.json",
            get(|AxumState(ver): AxumState<Arc<Mutex<String>>>| async move {
                let v = ver.lock().unwrap().clone();
                json!({ "display_name": "Alpha Ext", "version": v, "js": "index.js" }).to_string()
            }),
        )
        .route(
            "/alpha/archive.zip",
            get(|AxumState(ver): AxumState<Arc<Mutex<String>>>| async move {
                let v = ver.lock().unwrap().clone();
                make_ext_zip("Alpha Ext", &v)
            }),
        )
        .route(
            "/beta/manifest.json",
            get(|AxumState(ver): AxumState<Arc<Mutex<String>>>| async move {
                let v = ver.lock().unwrap().clone();
                json!({ "display_name": "Beta Ext", "version": v, "js": "index.js" }).to_string()
            }),
        )
        .route(
            "/beta/archive.zip",
            get(|AxumState(ver): AxumState<Arc<Mutex<String>>>| async move {
                let v = ver.lock().unwrap().clone();
                make_ext_zip("Beta Ext", &v)
            }),
        )
        .with_state(Arc::clone(&remote_ver));

    let mock_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mock_addr = mock_listener.local_addr().unwrap();
    let mock_handle = tokio::spawn(async move {
        let _ = axum::serve(mock_listener, mock_app).await;
    });
    let mock_base = format!("http://127.0.0.1:{}", mock_addr.port());

    let tmp = std::env::temp_dir().join(format!("rst_ext_upd_e2e_{}", uuid::Uuid::new_v4()));
    let paths = AppPaths::new(&tmp);
    let storage = Storage::open(&paths).expect("open storage");
    let server = spawn_loopback(paths, storage, ServerConfig::default())
        .await
        .expect("spawn server");
    let base = server.base_url();
    let token = server.session_token.as_str().to_string();
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .unwrap();

    // Install both Alpha & Beta at v1.0.0
    for name in ["alpha", "beta"] {
        let res = client
            .post(format!("{base}/api/extensions/install-url"))
            .header("x-rst-token", &token)
            .json(&json!({ "url": format!("{mock_base}/{name}") }))
            .send()
            .await
            .unwrap();
        assert_eq!(res.status(), 200);
    }

    // Check updates at v1.0.0 -> both should be up_to_date
    let checks_v1: Value = client
        .post(format!("{base}/api/extensions/check-updates"))
        .header("x-rst-token", &token)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let arr1 = checks_v1.as_array().unwrap();
    assert_eq!(arr1.len(), 2);
    assert!(
        arr1.iter()
            .all(|s| s["has_update"] == false && s["status"] == "up_to_date")
    );

    // Bump remote version to 1.2.0 -> both should now report update_available
    *remote_ver.lock().unwrap() = "1.2.0".to_string();
    let checks_v2: Value = client
        .post(format!("{base}/api/extensions/check-updates"))
        .header("x-rst-token", &token)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let arr2 = checks_v2.as_array().unwrap();
    assert!(
        arr2.iter()
            .all(|s| s["has_update"] == true && s["remote_version"] == "1.2.0")
    );

    // 1) Update single extension (`alpha`)
    let upd_alpha: Value = client
        .post(format!("{base}/api/extensions/alpha/update"))
        .header("x-rst-token", &token)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(upd_alpha["version"], "1.2.0");

    // 2) Batch update remaining (`update-all` auto-detects only `beta` still needs update)
    let batch: Value = client
        .post(format!("{base}/api/extensions/update-all"))
        .header("x-rst-token", &token)
        .json(&json!({}))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(batch["updated"].as_array().map(Vec::len), Some(1));
    assert_eq!(batch["updated"][0]["id"], "beta");
    assert_eq!(batch["updated"][0]["version"], "1.2.0");
    assert_eq!(batch["failed"].as_array().map(Vec::len), Some(0));

    mock_handle.abort();
    server.shutdown().await;
    let _ = std::fs::remove_dir_all(&tmp);
}
