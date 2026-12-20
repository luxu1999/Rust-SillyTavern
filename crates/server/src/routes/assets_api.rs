use axum::Json;
use axum::body::Body;
use axum::extract::{Path, State};
use axum::response::Response;
use http::{HeaderValue, StatusCode, header};
use serde::Deserialize;

use rst_assets::{ChatCompletionPreset, PersonaRecord, Worldbook};
use rst_storage::{StoredPreset, StoredPresetSummary, StoredWorldbook, StoredWorldbookSummary};

use crate::AppState;
use crate::routes::{ApiResult, api_err, internal_err};

// -----------------------------------------------------------------------------
// Worldbooks
// -----------------------------------------------------------------------------

pub async fn list_worldbooks(
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<StoredWorldbookSummary>>> {
    let storage = state.storage.clone();
    let list = tokio::task::spawn_blocking(move || storage.list_worldbooks())
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(list))
}

#[derive(Debug, Deserialize)]
pub struct ImportWorldbookPayload {
    #[serde(default)]
    pub name: String,
    pub worldbook: Worldbook,
}

pub async fn import_worldbook(
    State(state): State<AppState>,
    Json(payload): Json<ImportWorldbookPayload>,
) -> ApiResult<Json<StoredWorldbook>> {
    let storage = state.storage.clone();
    let saved = tokio::task::spawn_blocking(move || {
        storage.upsert_worldbook(None, &payload.name, &payload.worldbook)
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;
    Ok(Json(saved))
}

pub async fn get_worldbook(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<StoredWorldbook>> {
    let storage = state.storage.clone();
    let item = tokio::task::spawn_blocking(move || storage.get_worldbook(&id))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?
        .ok_or_else(|| api_err(StatusCode::NOT_FOUND, "worldbook not found"))?;
    Ok(Json(item))
}

pub async fn update_worldbook(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(payload): Json<ImportWorldbookPayload>,
) -> ApiResult<Json<StoredWorldbook>> {
    let storage = state.storage.clone();
    let saved = tokio::task::spawn_blocking(move || {
        storage.upsert_worldbook(Some(id), &payload.name, &payload.worldbook)
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;
    Ok(Json(saved))
}

pub async fn delete_worldbook(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<serde_json::Value>> {
    let storage = state.storage.clone();
    let deleted = tokio::task::spawn_blocking(move || storage.delete_worldbook(&id))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(serde_json::json!({ "deleted": deleted })))
}

pub async fn export_worldbook(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let storage = state.storage.clone();
    let (json_str, name) =
        tokio::task::spawn_blocking(move || -> Result<(String, String), String> {
            let wb = storage
                .get_worldbook(&id)
                .map_err(|e| e.to_string())?
                .ok_or_else(|| "worldbook not found".to_string())?;
            let out = wb.worldbook.to_json_pretty().map_err(|e| e.to_string())?;
            Ok((out, wb.name))
        })
        .await
        .map_err(internal_err)?
        .map_err(|m| api_err(StatusCode::NOT_FOUND, m))?;

    json_download_response(json_str, &format!("{name}.json"))
}

// -----------------------------------------------------------------------------
// Presets
// -----------------------------------------------------------------------------

pub async fn list_presets(
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<StoredPresetSummary>>> {
    let storage = state.storage.clone();
    let list = tokio::task::spawn_blocking(move || storage.list_presets())
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(list))
}

#[derive(Debug, Deserialize)]
pub struct ImportPresetPayload {
    #[serde(default)]
    pub name: String,
    #[serde(default = "default_preset_kind")]
    pub kind: String,
    pub preset: ChatCompletionPreset,
}

fn default_preset_kind() -> String {
    "chat_completion".to_string()
}

pub async fn import_preset(
    State(state): State<AppState>,
    Json(payload): Json<ImportPresetPayload>,
) -> ApiResult<Json<StoredPreset>> {
    let storage = state.storage.clone();
    let saved = tokio::task::spawn_blocking(move || {
        storage.upsert_preset(None, &payload.name, &payload.kind, &payload.preset)
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;
    Ok(Json(saved))
}

pub async fn get_preset(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<StoredPreset>> {
    let storage = state.storage.clone();
    let item = tokio::task::spawn_blocking(move || storage.get_preset(&id))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?
        .ok_or_else(|| api_err(StatusCode::NOT_FOUND, "preset not found"))?;
    Ok(Json(item))
}

pub async fn update_preset(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(payload): Json<ImportPresetPayload>,
) -> ApiResult<Json<StoredPreset>> {
    let storage = state.storage.clone();
    let saved = tokio::task::spawn_blocking(move || {
        storage.upsert_preset(Some(id), &payload.name, &payload.kind, &payload.preset)
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;
    Ok(Json(saved))
}

pub async fn delete_preset(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<serde_json::Value>> {
    let storage = state.storage.clone();
    let deleted = tokio::task::spawn_blocking(move || storage.delete_preset(&id))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(serde_json::json!({ "deleted": deleted })))
}

pub async fn export_preset(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let storage = state.storage.clone();
    let (json_str, name) =
        tokio::task::spawn_blocking(move || -> Result<(String, String), String> {
            let p = storage
                .get_preset(&id)
                .map_err(|e| e.to_string())?
                .ok_or_else(|| "preset not found".to_string())?;
            let out = p.preset.to_json_pretty().map_err(|e| e.to_string())?;
            Ok((out, p.name))
        })
        .await
        .map_err(internal_err)?
        .map_err(|m| api_err(StatusCode::NOT_FOUND, m))?;

    json_download_response(json_str, &format!("{name}.json"))
}

// -----------------------------------------------------------------------------
// Personas
// -----------------------------------------------------------------------------

pub async fn list_personas(State(state): State<AppState>) -> ApiResult<Json<Vec<PersonaRecord>>> {
    let storage = state.storage.clone();
    let list = tokio::task::spawn_blocking(move || storage.list_personas())
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(list))
}

pub async fn upsert_persona(
    State(state): State<AppState>,
    Json(persona): Json<PersonaRecord>,
) -> ApiResult<Json<PersonaRecord>> {
    let storage = state.storage.clone();
    let saved = tokio::task::spawn_blocking(move || storage.upsert_persona(persona))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(saved))
}

pub async fn update_persona(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(mut persona): Json<PersonaRecord>,
) -> ApiResult<Json<PersonaRecord>> {
    persona.id = id;
    let storage = state.storage.clone();
    let saved = tokio::task::spawn_blocking(move || storage.upsert_persona(persona))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(saved))
}

pub async fn delete_persona(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<serde_json::Value>> {
    let storage = state.storage.clone();
    let deleted = tokio::task::spawn_blocking(move || storage.delete_persona(&id))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(serde_json::json!({ "deleted": deleted })))
}

fn json_download_response(body: String, filename: &str) -> ApiResult<Response> {
    let safe: String = filename
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let mut resp = Response::new(Body::from(body));
    *resp.status_mut() = StatusCode::OK;
    resp.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    if let Ok(cd) = HeaderValue::from_str(&format!("attachment; filename=\"{safe}\"")) {
        resp.headers_mut().insert(header::CONTENT_DISPOSITION, cd);
    }
    Ok(resp)
}
