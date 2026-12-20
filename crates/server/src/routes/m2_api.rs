use axum::Json;
use axum::body::Body;
use axum::extract::{Multipart, Path, State};
use axum::response::Response;
use http::{HeaderValue, StatusCode, header};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use rst_assets::{RegexScript, ThemePreset};
use rst_prompt::{MacroContext, run_single_regex};
use rst_storage::{
    ConnectionProfile, QuickReplySet, StoredChatDetail, StoredRegexScript, StoredTheme,
};

use crate::AppState;
use crate::routes::{ApiResult, api_err, internal_err};

// -----------------------------------------------------------------------------
// Regex Scripts CRUD & Live Tester
// -----------------------------------------------------------------------------

pub async fn list_regex_scripts(
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<StoredRegexScript>>> {
    let storage = state.storage.clone();
    let list = tokio::task::spawn_blocking(move || storage.list_regex_scripts())
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(list))
}

#[derive(Debug, Deserialize)]
pub struct UpsertRegexPayload {
    #[serde(default = "default_global")]
    pub scope: String,
    #[serde(default)]
    pub sort_order: Option<i64>,
    pub script: RegexScript,
}

fn default_global() -> String {
    "global".to_string()
}

pub async fn create_regex_script(
    State(state): State<AppState>,
    Json(payload): Json<UpsertRegexPayload>,
) -> ApiResult<Json<StoredRegexScript>> {
    let storage = state.storage.clone();
    let saved = tokio::task::spawn_blocking(move || {
        storage.upsert_regex_script(None, &payload.scope, payload.sort_order, payload.script)
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;
    Ok(Json(saved))
}

pub async fn update_regex_script(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(payload): Json<UpsertRegexPayload>,
) -> ApiResult<Json<StoredRegexScript>> {
    let storage = state.storage.clone();
    let saved = tokio::task::spawn_blocking(move || {
        storage.upsert_regex_script(Some(id), &payload.scope, payload.sort_order, payload.script)
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;
    Ok(Json(saved))
}

pub async fn delete_regex_script(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let storage = state.storage.clone();
    let deleted = tokio::task::spawn_blocking(move || storage.delete_regex_script(&id))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(json!({ "deleted": deleted })))
}

#[derive(Debug, Deserialize)]
pub struct TestRegexPayload {
    pub script: RegexScript,
    pub input: String,
    #[serde(default)]
    pub char_name: String,
    #[serde(default)]
    pub user_name: String,
}

pub async fn test_regex_script(Json(payload): Json<TestRegexPayload>) -> ApiResult<Json<Value>> {
    let output = tokio::task::spawn_blocking(move || {
        let mut ctx = MacroContext {
            char_name: payload.char_name,
            user_name: payload.user_name,
            ..Default::default()
        };
        run_single_regex(&payload.input, &payload.script, &mut ctx)
    })
    .await
    .map_err(internal_err)?;
    Ok(Json(json!({ "output": output })))
}

// -----------------------------------------------------------------------------
// Themes CRUD & Export
// -----------------------------------------------------------------------------

pub async fn list_themes(State(state): State<AppState>) -> ApiResult<Json<Vec<StoredTheme>>> {
    let storage = state.storage.clone();
    let list = tokio::task::spawn_blocking(move || storage.list_themes())
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(list))
}

#[derive(Debug, Deserialize)]
pub struct UpsertThemePayload {
    #[serde(default)]
    pub name: String,
    pub theme: ThemePreset,
}

pub async fn import_theme(
    State(state): State<AppState>,
    Json(payload): Json<UpsertThemePayload>,
) -> ApiResult<Json<StoredTheme>> {
    let storage = state.storage.clone();
    let saved = tokio::task::spawn_blocking(move || {
        storage.upsert_theme(None, &payload.name, &payload.theme)
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;
    Ok(Json(saved))
}

pub async fn update_theme(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(payload): Json<UpsertThemePayload>,
) -> ApiResult<Json<StoredTheme>> {
    let storage = state.storage.clone();
    let saved = tokio::task::spawn_blocking(move || {
        storage.upsert_theme(Some(id), &payload.name, &payload.theme)
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;
    Ok(Json(saved))
}

pub async fn delete_theme(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let storage = state.storage.clone();
    let deleted = tokio::task::spawn_blocking(move || storage.delete_theme(&id))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(json!({ "deleted": deleted })))
}

pub async fn export_theme(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let storage = state.storage.clone();
    let (body, name) = tokio::task::spawn_blocking(move || -> Result<(String, String), String> {
        let themes = storage.list_themes().map_err(|e| e.to_string())?;
        let found = themes
            .into_iter()
            .find(|t| t.id == id)
            .ok_or_else(|| "theme not found".to_string())?;
        let out = found.theme.to_json_pretty().map_err(|e| e.to_string())?;
        Ok((out, found.name))
    })
    .await
    .map_err(internal_err)?
    .map_err(|m| api_err(StatusCode::NOT_FOUND, m))?;

    let safe: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' {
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
    if let Ok(cd) = HeaderValue::from_str(&format!("attachment; filename=\"{safe}.json\"")) {
        resp.headers_mut().insert(header::CONTENT_DISPOSITION, cd);
    }
    Ok(resp)
}

// -----------------------------------------------------------------------------
// Backgrounds (Upload / List / Serve / Delete)
// -----------------------------------------------------------------------------

#[derive(Debug, Serialize)]
pub struct BackgroundEntry {
    pub filename: String,
    pub url: String,
    pub size: u64,
}

pub async fn list_backgrounds(
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<BackgroundEntry>>> {
    let dir = state.paths.backgrounds_dir();
    let list = tokio::task::spawn_blocking(move || -> std::io::Result<Vec<BackgroundEntry>> {
        std::fs::create_dir_all(&dir)?;
        let mut out = Vec::new();
        for entry in std::fs::read_dir(&dir)? {
            let entry = entry?;
            let meta = entry.metadata()?;
            if meta.is_file() {
                let filename = entry.file_name().to_string_lossy().into_owned();
                out.push(BackgroundEntry {
                    url: format!("/api/backgrounds/file/{filename}"),
                    filename,
                    size: meta.len(),
                });
            }
        }
        out.sort_by(|a, b| a.filename.cmp(&b.filename));
        Ok(out)
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;
    Ok(Json(list))
}

pub async fn upload_background(
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> ApiResult<Json<BackgroundEntry>> {
    let mut file_name = String::new();
    let mut file_bytes: Option<Vec<u8>> = None;

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| api_err(StatusCode::BAD_REQUEST, format!("multipart error: {e}")))?
    {
        if let Some(name) = field.file_name() {
            file_name = name.to_string();
        }
        let data = field
            .bytes()
            .await
            .map_err(|e| api_err(StatusCode::BAD_REQUEST, format!("read failed: {e}")))?;
        if !data.is_empty() {
            file_bytes = Some(data.to_vec());
            break;
        }
    }

    let bytes = file_bytes.ok_or_else(|| api_err(StatusCode::BAD_REQUEST, "no image uploaded"))?;
    let ext = std::path::Path::new(&file_name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .filter(|e| matches!(e.as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif"))
        .unwrap_or_else(|| "png".to_string());

    let stem: String = std::path::Path::new(&file_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("bg")
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .take(40)
        .collect();
    let unique_name = format!(
        "{}_{}.{}",
        stem,
        &uuid::Uuid::new_v4().to_string()[..8],
        ext
    );
    let dir = state.paths.backgrounds_dir();
    let size = bytes.len() as u64;

    let name_clone = unique_name.clone();
    tokio::task::spawn_blocking(move || -> std::io::Result<()> {
        std::fs::create_dir_all(&dir)?;
        std::fs::write(dir.join(&name_clone), &bytes)
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;

    Ok(Json(BackgroundEntry {
        url: format!("/api/backgrounds/file/{unique_name}"),
        filename: unique_name,
        size,
    }))
}

pub async fn serve_background(
    State(state): State<AppState>,
    Path(filename): Path<String>,
) -> ApiResult<Response> {
    if filename.contains("..") || filename.contains('/') || filename.contains('\\') {
        return Err(api_err(StatusCode::BAD_REQUEST, "invalid filename"));
    }
    let full = state.paths.backgrounds_dir().join(&filename);
    let bytes = tokio::fs::read(&full)
        .await
        .map_err(|_| api_err(StatusCode::NOT_FOUND, "background not found"))?;
    let content_type = if filename.ends_with(".jpg") || filename.ends_with(".jpeg") {
        "image/jpeg"
    } else if filename.ends_with(".webp") {
        "image/webp"
    } else if filename.ends_with(".gif") {
        "image/gif"
    } else {
        "image/png"
    };
    let mut resp = Response::new(Body::from(bytes));
    *resp.status_mut() = StatusCode::OK;
    resp.headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
    Ok(resp)
}

pub async fn delete_background(
    State(state): State<AppState>,
    Path(filename): Path<String>,
) -> ApiResult<Json<Value>> {
    if filename.contains("..") || filename.contains('/') || filename.contains('\\') {
        return Err(api_err(StatusCode::BAD_REQUEST, "invalid filename"));
    }
    let full = state.paths.backgrounds_dir().join(&filename);
    let deleted = tokio::fs::remove_file(&full).await.is_ok();
    Ok(Json(json!({ "deleted": deleted })))
}

// -----------------------------------------------------------------------------
// Variables (Global & Chat-Scoped)
// -----------------------------------------------------------------------------

pub async fn get_global_variables(
    State(state): State<AppState>,
) -> ApiResult<Json<Map<String, Value>>> {
    let storage = state.storage.clone();
    let vars = tokio::task::spawn_blocking(move || storage.get_global_variables())
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(vars))
}

pub async fn put_global_variables(
    State(state): State<AppState>,
    Json(vars): Json<Map<String, Value>>,
) -> ApiResult<Json<Map<String, Value>>> {
    let storage = state.storage.clone();
    let saved = tokio::task::spawn_blocking(move || -> rst_storage::StorageResult<_> {
        storage.replace_global_variables(&vars)?;
        storage.get_global_variables()
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;
    Ok(Json(saved))
}

pub async fn get_chat_variables(
    State(state): State<AppState>,
    Path(chat_id): Path<String>,
) -> ApiResult<Json<Map<String, Value>>> {
    let storage = state.storage.clone();
    let vars = tokio::task::spawn_blocking(move || storage.get_chat_variables(&chat_id))
        .await
        .map_err(internal_err)?
        .map_err(|e| api_err(StatusCode::NOT_FOUND, e.to_string()))?;
    Ok(Json(vars))
}

pub async fn put_chat_variables(
    State(state): State<AppState>,
    Path(chat_id): Path<String>,
    Json(vars): Json<Map<String, Value>>,
) -> ApiResult<Json<Map<String, Value>>> {
    let storage = state.storage.clone();
    let saved = tokio::task::spawn_blocking(move || storage.set_chat_variables(&chat_id, vars))
        .await
        .map_err(internal_err)?
        .map_err(|e| api_err(StatusCode::NOT_FOUND, e.to_string()))?;
    Ok(Json(saved))
}

// -----------------------------------------------------------------------------
// Quick Reply Sets & Connection Profiles
// -----------------------------------------------------------------------------

pub async fn list_quick_replies(
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<QuickReplySet>>> {
    let storage = state.storage.clone();
    let list = tokio::task::spawn_blocking(move || storage.list_quick_reply_sets())
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(list))
}

pub async fn upsert_quick_reply(
    State(state): State<AppState>,
    Json(qr_set): Json<QuickReplySet>,
) -> ApiResult<Json<QuickReplySet>> {
    let storage = state.storage.clone();
    let saved = tokio::task::spawn_blocking(move || storage.upsert_quick_reply_set(qr_set))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(saved))
}

pub async fn delete_quick_reply(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let storage = state.storage.clone();
    let deleted = tokio::task::spawn_blocking(move || storage.delete_quick_reply_set(&id))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(json!({ "deleted": deleted })))
}

pub async fn list_profiles(
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<ConnectionProfile>>> {
    let storage = state.storage.clone();
    let list = tokio::task::spawn_blocking(move || storage.list_connection_profiles())
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(list))
}

pub async fn upsert_profile(
    State(state): State<AppState>,
    Json(profile): Json<ConnectionProfile>,
) -> ApiResult<Json<ConnectionProfile>> {
    let storage = state.storage.clone();
    let saved = tokio::task::spawn_blocking(move || storage.upsert_connection_profile(profile))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(saved))
}

pub async fn delete_profile(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let storage = state.storage.clone();
    let deleted = tokio::task::spawn_blocking(move || storage.delete_connection_profile(&id))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(json!({ "deleted": deleted })))
}

// -----------------------------------------------------------------------------
// Chat Branching / Checkpoints & Bulk Message Operations
// -----------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct BranchPayload {
    pub up_to_mes_index: i64,
    #[serde(default)]
    pub title: Option<String>,
}

pub async fn branch_chat(
    State(state): State<AppState>,
    Path(chat_id): Path<String>,
    Json(payload): Json<BranchPayload>,
) -> ApiResult<Json<StoredChatDetail>> {
    let storage = state.storage.clone();
    let detail = tokio::task::spawn_blocking(move || {
        storage.branch_chat(&chat_id, payload.up_to_mes_index, payload.title.as_deref())
    })
    .await
    .map_err(internal_err)?
    .map_err(|e| api_err(StatusCode::NOT_FOUND, e.to_string()))?;
    Ok(Json(detail))
}

#[derive(Debug, Deserialize)]
pub struct BulkMessagesPayload {
    pub ids: Vec<i64>,
    /// `hide` | `unhide` | `delete`
    pub action: String,
}

pub async fn bulk_messages(
    State(state): State<AppState>,
    Json(payload): Json<BulkMessagesPayload>,
) -> ApiResult<Json<Value>> {
    let storage = state.storage.clone();
    let affected = tokio::task::spawn_blocking(move || {
        storage.bulk_message_action(&payload.ids, &payload.action)
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;
    Ok(Json(json!({ "affected": affected })))
}
