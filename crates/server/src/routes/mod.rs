pub mod app_update;
pub mod assets_api;
pub mod characters;
pub mod chats;
pub mod generate;
pub mod m2_api;
pub mod m3_api;
pub mod m4_api;
pub mod m5_sync;
pub mod st_legacy_api;

use axum::extract::{DefaultBodyLimit, Path, State};
use axum::routing::{get, patch, post, put};
use axum::{Json, Router};
use chrono::Utc;
use http::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use rst_core::SecretMask;
use rst_storage::StorageHealth;

use crate::AppState;

pub type ApiError = (StatusCode, Json<Value>);
pub type ApiResult<T> = Result<T, ApiError>;

pub fn api_err(status: StatusCode, msg: impl Into<String>) -> ApiError {
    (status, Json(json!({ "error": msg.into() })))
}

pub fn internal_err(err: impl std::fmt::Display) -> ApiError {
    api_err(StatusCode::INTERNAL_SERVER_ERROR, err.to_string())
}

#[derive(Debug, Serialize)]
pub struct HealthResponse {
    pub status: &'static str,
    pub app: &'static str,
    pub version: &'static str,
    pub timestamp: String,
    pub data_root: String,
    pub storage: StorageHealth,
}

pub fn api_router() -> Router<AppState> {
    Router::new()
        .route("/health", get(health_handler))
        // Settings & isolated Secrets
        .route("/settings", get(get_settings).put(put_settings))
        .route("/secrets", get(list_secrets))
        .route("/secrets/{id}", put(put_secret).delete(delete_secret))
        // Characters + avatars/thumbnails
        .route(
            "/characters",
            get(characters::list_characters).post(characters::create_character),
        )
        .route("/characters/import", post(characters::import_character))
        .route(
            "/characters/{id}",
            get(characters::get_character)
                .put(characters::update_character)
                .delete(characters::delete_character),
        )
        .route(
            "/characters/{id}/duplicate",
            post(characters::duplicate_character),
        )
        .route(
            "/characters/{id}/avatar",
            post(characters::upload_character_avatar),
        )
        .route(
            "/characters/{id}/import-lorebook",
            post(characters::import_character_lorebook),
        )
        .route("/characters/{id}/export", get(characters::export_character))
        .route("/avatars/{filename}", get(characters::serve_avatar))
        .route("/thumbnails/{filename}", get(characters::serve_thumbnail))
        // Worldbooks
        .route(
            "/worldbooks",
            get(assets_api::list_worldbooks).post(assets_api::import_worldbook),
        )
        .route(
            "/worldbooks/{id}",
            get(assets_api::get_worldbook)
                .put(assets_api::update_worldbook)
                .delete(assets_api::delete_worldbook),
        )
        .route("/worldbooks/{id}/export", get(assets_api::export_worldbook))
        // Presets
        .route(
            "/presets",
            get(assets_api::list_presets).post(assets_api::import_preset),
        )
        .route(
            "/presets/{id}",
            get(assets_api::get_preset)
                .put(assets_api::update_preset)
                .delete(assets_api::delete_preset),
        )
        .route("/presets/{id}/export", get(assets_api::export_preset))
        // Personas
        .route(
            "/personas",
            get(assets_api::list_personas).post(assets_api::upsert_persona),
        )
        .route(
            "/personas/{id}",
            put(assets_api::update_persona).delete(assets_api::delete_persona),
        )
        // Chats & Messages + FTS5 Search
        .route("/chats", get(chats::list_chats).post(chats::create_chat))
        .route("/chats/import", post(chats::import_chat_jsonl))
        .route(
            "/chats/{id}",
            get(chats::get_chat).delete(chats::delete_chat),
        )
        .route("/chats/{id}/metadata", patch(chats::patch_chat_metadata))
        .route("/chats/{id}/export", get(chats::export_chat_jsonl))
        .route("/chats/{id}/messages", post(chats::append_message))
        .route("/chats/{id}/branch", post(m2_api::branch_chat))
        .route(
            "/chats/{id}/variables",
            get(m2_api::get_chat_variables).put(m2_api::put_chat_variables),
        )
        .route("/messages/bulk", post(m2_api::bulk_messages))
        .route(
            "/messages/{id}",
            patch(chats::patch_message).delete(chats::delete_message),
        )
        .route("/search", get(chats::search_messages))
        // M2: Regex scripts, Themes, Backgrounds, Global Variables, Quick Replies, Connection Profiles
        .route(
            "/regex",
            get(m2_api::list_regex_scripts).post(m2_api::create_regex_script),
        )
        .route("/regex/test", post(m2_api::test_regex_script))
        .route(
            "/regex/{id}",
            put(m2_api::update_regex_script).delete(m2_api::delete_regex_script),
        )
        .route(
            "/themes",
            get(m2_api::list_themes).post(m2_api::import_theme),
        )
        .route(
            "/themes/{id}",
            put(m2_api::update_theme).delete(m2_api::delete_theme),
        )
        .route("/themes/{id}/export", get(m2_api::export_theme))
        .route(
            "/backgrounds",
            get(m2_api::list_backgrounds).post(m2_api::upload_background),
        )
        .route(
            "/backgrounds/file/{filename}",
            get(m2_api::serve_background).delete(m2_api::delete_background),
        )
        .route(
            "/variables/global",
            get(m2_api::get_global_variables).put(m2_api::put_global_variables),
        )
        .route(
            "/quick-replies",
            get(m2_api::list_quick_replies).post(m2_api::upsert_quick_reply),
        )
        .route(
            "/quick-replies/{id}",
            axum::routing::delete(m2_api::delete_quick_reply),
        )
        .route(
            "/profiles",
            get(m2_api::list_profiles).post(m2_api::upsert_profile),
        )
        .route(
            "/profiles/{id}",
            axum::routing::delete(m2_api::delete_profile),
        )
        // M3: Extensions Manager, Groups, Tokenizer, Summarize, Backups
        .route("/extensions", get(m3_api::list_extensions))
        .route(
            "/extensions/install-url",
            post(m3_api::install_extension_url),
        )
        .route(
            "/extensions/install-zip",
            post(m3_api::install_extension_zip),
        )
        .route(
            "/extensions/check-updates",
            post(m3_api::check_extensions_updates),
        )
        .route(
            "/extensions/update-all",
            post(m3_api::update_all_extensions),
        )
        .route("/extensions/{id}/toggle", put(m3_api::toggle_extension))
        .route(
            "/extensions/{id}/update",
            post(m3_api::update_single_extension),
        )
        .route(
            "/extensions/{id}",
            axum::routing::delete(m3_api::delete_extension),
        )
        .route(
            "/groups",
            get(m3_api::list_groups).post(m3_api::upsert_group),
        )
        .route(
            "/groups/{id}",
            put(m3_api::update_group).delete(m3_api::delete_group),
        )
        .route(
            "/groups/{id}/chats",
            get(m3_api::list_group_chats).post(m3_api::create_group_chat),
        )
        .route("/tokenizer/count", post(m3_api::count_tokens_api))
        .route(
            "/chats/{id}/summary",
            get(m3_api::get_chat_summary).put(m3_api::put_chat_summary),
        )
        .route("/chats/{id}/summarize", post(m3_api::summarize_chat))
        .route(
            "/backups",
            get(m3_api::list_backups).post(m3_api::create_chat_backup),
        )
        .route("/backups/{filename}/restore", post(m3_api::restore_backup))
        .route(
            "/backups/{filename}",
            axum::routing::delete(m3_api::delete_backup),
        )
        // M4: Vectors/RAG, Translate/TTS/STT, Image Gen/Caption/Gallery, Expressions/Stats, Data Maid, Users
        .route("/vectors/collections", get(m4_api::list_vector_collections))
        .route(
            "/vectors/index-chat/{chat_id}",
            post(m4_api::index_chat_vectors),
        )
        .route(
            "/vectors/index-worldbook/{wb_id}",
            post(m4_api::index_worldbook_vectors),
        )
        .route("/vectors/index-text", post(m4_api::index_text_vectors))
        .route("/vectors/query", post(m4_api::query_vectors_api))
        .route(
            "/vectors/{collection}",
            axum::routing::delete(m4_api::delete_vector_collection_api),
        )
        .route("/translate", post(m4_api::translate_text))
        .route("/tts/speak", post(m4_api::tts_speak))
        .route("/stt/transcribe", post(m4_api::stt_transcribe))
        .route("/image/generate", post(m4_api::generate_image))
        .route("/image/test", post(m4_api::test_image_connection))
        .route("/image/models", post(m4_api::list_image_models))
        .route("/image/caption", post(m4_api::caption_image))
        .route("/sd/comfy/ping", post(m4_api::legacy_sd_comfy_ping))
        .route("/sd/comfy/generate", post(m4_api::legacy_sd_comfy_generate))
        .route(
            "/gallery",
            get(m4_api::list_gallery).post(m4_api::upload_gallery),
        )
        .route(
            "/gallery/file/{folder}/{filename}",
            get(m4_api::serve_gallery_file).delete(m4_api::delete_gallery_file),
        )
        .route("/sprites/{char_id}", get(m4_api::list_sprites))
        .route("/sprites/{char_id}/{emotion}", post(m4_api::upload_sprite))
        .route(
            "/sprites/file/{char_id}/{filename}",
            get(m4_api::serve_sprite).delete(m4_api::delete_sprite),
        )
        .route("/expressions/classify", post(m4_api::classify_expression))
        .route("/stats", get(m4_api::get_global_stats))
        .route("/stats/{chat_id}", get(m4_api::get_chat_stats))
        .route("/data-maid/scan", get(m4_api::scan_data_maid))
        .route("/data-maid/clean", post(m4_api::clean_data_maid))
        .route("/users", get(m4_api::list_users).post(m4_api::create_user))
        .route("/users/{id}", axum::routing::delete(m4_api::delete_user))
        // App Self-Update (GitHub check + streaming download + SHA-256 verification)
        .route("/app/update/check", post(app_update::check_app_update))
        .route("/app/update/status", get(app_update::get_app_update_status))
        .route(
            "/app/update/install",
            post(app_update::start_app_update_install),
        )
        // M5-4: Cross-Device LAN Wi-Fi Sync & Migration Bundle
        .route("/sync/bundle", get(m5_sync::export_sync_bundle_api))
        .route("/sync/import", post(m5_sync::import_sync_bundle_api))
        .route("/sync/lan/status", get(m5_sync::lan_sync_status))
        .route("/sync/lan/start", post(m5_sync::start_lan_sync))
        .route("/sync/lan/stop", post(m5_sync::stop_lan_sync))
        .route("/sync/pull-remote", post(m5_sync::pull_from_remote_peer))
        // Prompt Inspector & LLM Streaming Gateway
        .route("/prompt/preview", post(generate::preview_prompt))
        .route("/llm/models", post(generate::list_models))
        .route("/llm/test", post(generate::test_connection))
        .route("/llm/generate-raw", post(generate::generate_raw_completion))
        .route("/chat/generate", post(generate::stream_generate))
        .route("/chat/abort", post(generate::abort_generation))
        // Legacy SillyTavern Express `/api/*` compatibility aliases for third-party JS extensions
        .route("/settings/get", post(st_legacy_api::legacy_settings_get))
        .route("/settings/save", post(st_legacy_api::legacy_settings_save))
        .route(
            "/characters/all",
            post(st_legacy_api::legacy_characters_all),
        )
        .route(
            "/characters/get",
            post(st_legacy_api::legacy_characters_get),
        )
        .route(
            "/characters/create",
            post(st_legacy_api::legacy_characters_create_or_edit),
        )
        .route(
            "/characters/edit",
            post(st_legacy_api::legacy_characters_create_or_edit),
        )
        .route("/chats/get", post(st_legacy_api::legacy_chats_get))
        .route("/chats/save", post(st_legacy_api::legacy_chats_save))
        .route(
            "/chats/group/get",
            post(st_legacy_api::legacy_group_chat_get),
        )
        .route("/worldinfo/get", post(st_legacy_api::legacy_worldinfo_get))
        .route(
            "/worldinfo/edit",
            post(st_legacy_api::legacy_worldinfo_edit),
        )
        .route("/files/upload", post(st_legacy_api::legacy_files_upload))
        .route("/files/delete", post(st_legacy_api::legacy_files_delete))
        .route(
            "/avatars/upload",
            post(st_legacy_api::legacy_avatars_upload),
        )
        .route(
            "/avatars/delete",
            post(st_legacy_api::legacy_avatars_delete),
        )
        .route(
            "/extensions/version",
            post(st_legacy_api::legacy_extensions_version),
        )
        .route(
            "/extensions/install",
            post(st_legacy_api::legacy_extensions_install_or_update),
        )
        .route(
            "/extensions/update",
            post(st_legacy_api::legacy_extensions_install_or_update),
        )
        .route(
            "/extensions/delete",
            post(st_legacy_api::legacy_extensions_delete),
        )
        // Allow large PNG cards / 50 MB chat JSONL uploads cleanly
        .layer(DefaultBodyLimit::max(64 * 1024 * 1024))
}

async fn health_handler(State(state): State<AppState>) -> ApiResult<Json<HealthResponse>> {
    let storage = state.storage.clone();
    let storage_health = tokio::task::spawn_blocking(move || storage.health())
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;

    Ok(Json(HealthResponse {
        status: "ok",
        app: "Rust-SillyTavern",
        version: state.version,
        timestamp: Utc::now().to_rfc3339(),
        data_root: state.paths.data_root().display().to_string(),
        storage: storage_health,
    }))
}

async fn get_settings(State(state): State<AppState>) -> ApiResult<Json<Map<String, Value>>> {
    let storage = state.storage.clone();
    let settings = tokio::task::spawn_blocking(move || storage.get_all_settings())
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(settings))
}

async fn put_settings(
    State(state): State<AppState>,
    Json(patch_map): Json<Map<String, Value>>,
) -> ApiResult<Json<Map<String, Value>>> {
    let storage = state.storage.clone();
    let updated = tokio::task::spawn_blocking(move || -> rst_storage::StorageResult<_> {
        for (k, v) in patch_map {
            // Never allow raw API keys inside SQLite settings table.
            if k.to_ascii_lowercase().contains("api_key") {
                continue;
            }
            storage.set_setting(&k, &v)?;
        }
        storage.get_all_settings()
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;
    Ok(Json(updated))
}

async fn list_secrets(State(state): State<AppState>) -> ApiResult<Json<Vec<SecretMask>>> {
    Ok(Json(state.secrets.list_masked()))
}

#[derive(Debug, Deserialize)]
struct SecretPayload {
    value: String,
}

async fn put_secret(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(payload): Json<SecretPayload>,
) -> ApiResult<Json<Vec<SecretMask>>> {
    let secrets = state.secrets.clone();
    let masks = tokio::task::spawn_blocking(move || {
        secrets.set(id, payload.value)?;
        Ok::<_, rst_core::CoreError>(secrets.list_masked())
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;
    Ok(Json(masks))
}

async fn delete_secret(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<Vec<SecretMask>>> {
    let secrets = state.secrets.clone();
    let masks = tokio::task::spawn_blocking(move || {
        secrets.delete(&id)?;
        Ok::<_, rst_core::CoreError>(secrets.list_masked())
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;
    Ok(Json(masks))
}
