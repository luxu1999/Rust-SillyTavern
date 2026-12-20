use http::StatusCode;
use serde_json::{Value, json};

use rst_assets::{CharacterCard, CharxAssetFile, export_charx_bytes, is_zip_bytes};
use rst_core::AppPaths;
use rst_server::{ServerConfig, spawn_loopback};
use rst_storage::Storage;

#[tokio::test]
async fn m4_end_to_end_vectors_rag_charx_gallery_sprites_stats_datamaid_and_users() {
    let base = std::env::temp_dir().join(format!("rst_m4_e2e_{}", uuid::Uuid::new_v4()));
    let paths = AppPaths::new(&base);
    let storage = Storage::open(&paths).expect("storage");
    let server = spawn_loopback(paths.clone(), storage, ServerConfig::default())
        .await
        .expect("spawn server");

    let client = reqwest::Client::new();
    let token = server.session_token.as_str();
    let url = |p: &str| format!("{}{p}", server.base_url());

    // -------------------------------------------------------------------------
    // 1. M4-3: CharX (.charx) ZIP import -> Gallery extraction -> CharX export
    // -------------------------------------------------------------------------
    let mut card = CharacterCard::new_v2("星咏者");
    card.spec = "chara_card_v3".into();
    card.spec_version = "3.0".into();
    card.data.description = "守望璃月星象台的占星师".into();
    let sample_png = rst_assets::png_chunks::generate_placeholder_png(64).expect("png");
    let charx_bytes = export_charx_bytes(
        &card,
        Some(&sample_png),
        &[CharxAssetFile {
            path: "assets/gallery/star_map.png".into(),
            bytes: sample_png.clone(),
        }],
    )
    .expect("export charx");

    let charx_form = reqwest::multipart::Form::new().part(
        "file",
        reqwest::multipart::Part::bytes(charx_bytes)
            .file_name("stargazer.charx")
            .mime_str("application/zip")
            .expect("mime"),
    );
    let imported_char: Value = client
        .post(url("/api/characters/import"))
        .header("x-rst-token", token)
        .multipart(charx_form)
        .send()
        .await
        .expect("import charx")
        .json()
        .await
        .expect("char json");
    let char_id = imported_char["id"].as_str().expect("char id").to_string();
    assert_eq!(imported_char["name"], "星咏者");

    let gallery: Value = client
        .get(url(&format!("/api/gallery?folder={char_id}")))
        .header("x-rst-token", token)
        .send()
        .await
        .expect("list gallery")
        .json()
        .await
        .expect("gallery json");
    assert!(
        !gallery.as_array().unwrap().is_empty(),
        "expected CharX assets extracted into gallery"
    );

    let re_exported = client
        .get(url(&format!(
            "/api/characters/{char_id}/export?format=charx"
        )))
        .header("x-rst-token", token)
        .send()
        .await
        .expect("export charx")
        .bytes()
        .await
        .expect("charx bytes");
    assert!(is_zip_bytes(&re_exported));

    // -------------------------------------------------------------------------
    // 2. M4-1: Vectors / RAG indexing, semantic recall & Auto-RAG prompt injection
    // -------------------------------------------------------------------------
    let chat: Value = client
        .post(url("/api/chats"))
        .header("x-rst-token", token)
        .json(&json!({ "character_id": char_id, "title": "M4 RAG Test", "user_name": "旅者" }))
        .send()
        .await
        .expect("create chat")
        .json()
        .await
        .expect("chat json");
    let chat_id = chat["id"].as_str().expect("chat id").to_string();

    client
        .post(url("/api/vectors/index-text"))
        .header("x-rst-token", token)
        .json(&json!({
            "collection": "databank",
            "source_name": "lore_secret",
            "text": "星象台密室的青铜钥匙藏在翡翠石狮子底座下，需要午夜钟声响起时才能开启。"
        }))
        .send()
        .await
        .expect("index text");

    client
        .post(url(&format!("/api/chats/{chat_id}/messages")))
        .header("x-rst-token", token)
        .json(&json!({
            "role": "user",
            "name": "旅者",
            "content": "你知道星象台密室的青铜钥匙藏在哪里吗？"
        }))
        .send()
        .await
        .expect("append msg");

    let indexed_chat: Value = client
        .post(url(&format!("/api/vectors/index-chat/{chat_id}")))
        .header("x-rst-token", token)
        .json(&json!({}))
        .send()
        .await
        .expect("index chat")
        .json()
        .await
        .expect("indexed chat json");
    assert!(indexed_chat["indexed_chunks"].as_u64().unwrap() >= 1);

    let hits: Value = client
        .post(url("/api/vectors/query"))
        .header("x-rst-token", token)
        .json(&json!({
            "query": "青铜钥匙 翡翠石狮子",
            "collections": ["databank"],
            "top_k": 3,
            "min_score": 0.1
        }))
        .send()
        .await
        .expect("query vectors")
        .json()
        .await
        .expect("hits json");
    assert!(!hits.as_array().unwrap().is_empty());
    assert!(hits[0]["content"].as_str().unwrap().contains("翡翠石狮子"));

    let preview: Value = client
        .post(url("/api/prompt/preview"))
        .header("x-rst-token", token)
        .json(&json!({
            "chat_id": chat_id,
            "character_id": char_id,
            "worldbook_ids": [],
            "tokenizer": "cl100k_base",
            "mode": "normal",
            "rag": {
                "enabled": true,
                "collections": ["databank"],
                "top_k": 2,
                "min_score": 0.1,
                "depth": 1
            }
        }))
        .send()
        .await
        .expect("preview with rag")
        .json()
        .await
        .expect("preview json");
    assert!(
        preview["messages"]
            .as_array()
            .unwrap()
            .iter()
            .any(|m| m["content"]
                .as_str()
                .unwrap_or("")
                .contains("[Recalled Memory (RAG)]")),
        "expected Auto-RAG memory injection in prompt preview"
    );

    // -------------------------------------------------------------------------
    // 3. M4-4: Expression Sprites, Emotion Classifier & Chat Stats
    // -------------------------------------------------------------------------
    let sprite_form = reqwest::multipart::Form::new().part(
        "file",
        reqwest::multipart::Part::bytes(sample_png)
            .file_name("joy.png")
            .mime_str("image/png")
            .expect("mime"),
    );
    let sprite: Value = client
        .post(url(&format!("/api/sprites/{char_id}/joy")))
        .header("x-rst-token", token)
        .multipart(sprite_form)
        .send()
        .await
        .expect("upload sprite")
        .json()
        .await
        .expect("sprite json");
    assert_eq!(sprite["emotion"], "joy");

    let sprite_resp = client
        .get(url(sprite["url"].as_str().unwrap()))
        .header("x-rst-token", token)
        .send()
        .await
        .expect("serve sprite");
    assert_eq!(sprite_resp.status(), StatusCode::OK);

    let cls: Value = client
        .post(url("/api/expressions/classify"))
        .header("x-rst-token", token)
        .json(&json!({ "text": "她开心得笑了起来，眼角弯成月牙！" }))
        .send()
        .await
        .expect("classify")
        .json()
        .await
        .expect("cls json");
    assert_eq!(cls["emotion"], "joy");

    let stats: Value = client
        .get(url(&format!("/api/stats/{chat_id}")))
        .header("x-rst-token", token)
        .send()
        .await
        .expect("chat stats")
        .json()
        .await
        .expect("stats json");
    assert!(stats["total_messages"].as_i64().unwrap() >= 1);
    assert!(stats["cjk_chars"].as_i64().unwrap() >= 10);

    // -------------------------------------------------------------------------
    // 4. M4-5: Data Maid orphan cleanup + Multi-User Accounts
    // -------------------------------------------------------------------------
    std::fs::write(paths.thumbnails_dir().join("orphan_ghost.png"), b"junk")
        .expect("write orphan thumb");
    let scan: Value = client
        .get(url("/api/data-maid/scan"))
        .header("x-rst-token", token)
        .send()
        .await
        .expect("scan maid")
        .json()
        .await
        .expect("scan json");
    assert!(
        scan["orphan_thumbnails"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v == "orphan_ghost.png")
    );

    let cleaned: Value = client
        .post(url("/api/data-maid/clean"))
        .header("x-rst-token", token)
        .json(&json!({
            "clean_thumbnails": true,
            "clean_avatars": false,
            "clean_old_backups": false,
            "vacuum_db": true
        }))
        .send()
        .await
        .expect("clean maid")
        .json()
        .await
        .expect("cleaned json");
    assert_eq!(cleaned["deleted_thumbnails"], 1);
    assert_eq!(cleaned["vacuumed"], true);

    let user: Value = client
        .post(url("/api/users"))
        .header("x-rst-token", token)
        .json(&json!({ "handle": "tavern_admin", "display_name": "酒馆掌柜", "password": "secret", "is_admin": true }))
        .send()
        .await
        .expect("create user")
        .json()
        .await
        .expect("user json");
    let uid = user["id"].as_str().expect("uid");
    assert_eq!(user["handle"], "tavern_admin");

    let del_u: Value = client
        .delete(url(&format!("/api/users/{uid}")))
        .header("x-rst-token", token)
        .send()
        .await
        .expect("del user")
        .json()
        .await
        .expect("del json");
    assert_eq!(del_u["deleted"], true);

    server.shutdown().await;
    let _ = std::fs::remove_dir_all(&base);
}
