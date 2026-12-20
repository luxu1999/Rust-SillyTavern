pub mod assets_api;
pub mod characters;
pub mod chats;
pub mod generate;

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
        .route("/chats/{id}/export", get(chats::export_chat_jsonl))
        .route("/chats/{id}/messages", post(chats::append_message))
        .route(
            "/messages/{id}",
            patch(chats::patch_message).delete(chats::delete_message),
        )
        .route("/search", get(chats::search_messages))
        // Prompt Inspector & LLM Streaming Gateway
        .route("/prompt/preview", post(generate::preview_prompt))
        .route("/llm/models", post(generate::list_models))
        .route("/llm/test", post(generate::test_connection))
        .route("/chat/generate", post(generate::stream_generate))
        .route("/chat/abort", post(generate::abort_generation))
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
