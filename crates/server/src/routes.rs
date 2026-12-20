use axum::extract::State;
use axum::routing::get;
use axum::{Json, Router};
use chrono::Utc;
use http::StatusCode;
use serde::Serialize;

use rst_storage::StorageHealth;

use crate::AppState;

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
    Router::new().route("/health", get(health_handler))
}

async fn health_handler(
    State(state): State<AppState>,
) -> Result<Json<HealthResponse>, (StatusCode, Json<serde_json::Value>)> {
    let storage = state.storage.clone();
    let storage_health = tokio::task::spawn_blocking(move || storage.health())
        .await
        .map_err(|err| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": format!("blocking join error: {err}") })),
            )
        })?
        .map_err(|err| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": err.to_string() })),
            )
        })?;

    Ok(Json(HealthResponse {
        status: "ok",
        app: "Rust-SillyTavern",
        version: state.version,
        timestamp: Utc::now().to_rfc3339(),
        data_root: state.paths.data_root().display().to_string(),
        storage: storage_health,
    }))
}
