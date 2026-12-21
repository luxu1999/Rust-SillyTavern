use axum::Json;
use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::response::Response;
use http::{HeaderValue, StatusCode, header};
use serde::Deserialize;

use rst_assets::{export_chat_jsonl as serialize_jsonl, parse_chat_jsonl};
use rst_storage::{SearchHit, StoredChatDetail, StoredChatSummary, StoredMessage};

use crate::AppState;
use crate::routes::{ApiResult, api_err, internal_err};

#[derive(Debug, Deserialize)]
pub struct ListChatsQuery {
    pub character_id: Option<String>,
}

pub async fn list_chats(
    State(state): State<AppState>,
    Query(query): Query<ListChatsQuery>,
) -> ApiResult<Json<Vec<StoredChatSummary>>> {
    let storage = state.storage.clone();
    let list =
        tokio::task::spawn_blocking(move || storage.list_chats(query.character_id.as_deref()))
            .await
            .map_err(internal_err)?
            .map_err(internal_err)?;
    Ok(Json(list))
}

#[derive(Debug, Deserialize)]
pub struct CreateChatPayload {
    pub character_id: Option<String>,
    #[serde(default)]
    pub title: String,
    #[serde(default = "default_user")]
    pub user_name: String,
}

fn default_user() -> String {
    "User".to_string()
}

pub async fn create_chat(
    State(state): State<AppState>,
    Json(payload): Json<CreateChatPayload>,
) -> ApiResult<Json<StoredChatDetail>> {
    let storage = state.storage.clone();
    let detail =
        tokio::task::spawn_blocking(move || -> rst_storage::StorageResult<StoredChatDetail> {
            let mut char_name = "Assistant".to_string();
            let mut greetings = Vec::new();
            if let Some(ref cid) = payload.character_id
                && let Some(ch) = storage.get_character(cid)?
            {
                char_name = ch.name.clone();
                if !ch.card.data.first_mes.trim().is_empty() {
                    greetings.push(ch.card.data.first_mes.clone());
                }
                for alt in &ch.card.data.alternate_greetings {
                    if !alt.trim().is_empty() {
                        greetings.push(alt.clone());
                    }
                }
            }
            let title = if payload.title.trim().is_empty() {
                format!(
                    "{char_name} - {}",
                    chrono::Local::now().format("%m-%d %H:%M")
                )
            } else {
                payload.title
            };
            storage.create_chat(
                payload.character_id,
                &title,
                &payload.user_name,
                &char_name,
                greetings,
            )
        })
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;

    Ok(Json(detail))
}

#[derive(Debug, Deserialize)]
pub struct ImportChatPayload {
    pub character_id: Option<String>,
    #[serde(default)]
    pub title: String,
    pub jsonl: String,
}

pub async fn import_chat_jsonl(
    State(state): State<AppState>,
    Json(payload): Json<ImportChatPayload>,
) -> ApiResult<Json<StoredChatDetail>> {
    let storage = state.storage.clone();
    let detail = tokio::task::spawn_blocking(move || -> Result<StoredChatDetail, String> {
        let parsed = parse_chat_jsonl(&payload.jsonl).map_err(|e| e.to_string())?;
        let title = if !payload.title.trim().is_empty() {
            payload.title
        } else if !parsed.header.character_name.trim().is_empty() {
            format!("{} (Imported)", parsed.header.character_name)
        } else {
            "Imported Chat".to_string()
        };
        storage
            .import_parsed_chat(payload.character_id, &title, &parsed)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(internal_err)?
    .map_err(|m| api_err(StatusCode::BAD_REQUEST, m))?;

    Ok(Json(detail))
}

pub async fn get_chat(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<StoredChatDetail>> {
    let storage = state.storage.clone();
    let detail = tokio::task::spawn_blocking(move || storage.get_chat(&id))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?
        .ok_or_else(|| api_err(StatusCode::NOT_FOUND, "chat not found"))?;
    Ok(Json(detail))
}

pub async fn patch_chat_metadata(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(patch): Json<serde_json::Map<String, serde_json::Value>>,
) -> ApiResult<Json<StoredChatDetail>> {
    let storage = state.storage.clone();
    let detail = tokio::task::spawn_blocking(move || storage.update_chat_metadata(&id, patch))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?
        .ok_or_else(|| api_err(StatusCode::NOT_FOUND, "chat not found"))?;
    Ok(Json(detail))
}

pub async fn delete_chat(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<serde_json::Value>> {
    let storage = state.storage.clone();
    let deleted = tokio::task::spawn_blocking(move || storage.delete_chat(&id))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(serde_json::json!({ "deleted": deleted })))
}

pub async fn export_chat_jsonl(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let storage = state.storage.clone();
    let (jsonl, name) = tokio::task::spawn_blocking(move || -> Result<(String, String), String> {
        let parsed = storage
            .export_parsed_chat(&id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "chat not found".to_string())?;
        let name = if parsed.header.character_name.trim().is_empty() {
            id.clone()
        } else {
            parsed.header.character_name.clone()
        };
        let out = serialize_jsonl(&parsed).map_err(|e| e.to_string())?;
        Ok((out, name))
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
    let mut resp = Response::new(Body::from(jsonl));
    *resp.status_mut() = StatusCode::OK;
    resp.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/x-ndjson; charset=utf-8"),
    );
    if let Ok(cd) = HeaderValue::from_str(&format!("attachment; filename=\"{safe}.jsonl\"")) {
        resp.headers_mut().insert(header::CONTENT_DISPOSITION, cd);
    }
    Ok(resp)
}

#[derive(Debug, Deserialize)]
pub struct AppendMessagePayload {
    pub role: String,
    pub name: String,
    pub content: String,
    #[serde(default)]
    pub reasoning: Option<String>,
}

pub async fn append_message(
    State(state): State<AppState>,
    Path(chat_id): Path<String>,
    Json(payload): Json<AppendMessagePayload>,
) -> ApiResult<Json<StoredMessage>> {
    let storage = state.storage.clone();
    let msg = tokio::task::spawn_blocking(move || {
        storage.append_message(
            &chat_id,
            &payload.role,
            &payload.name,
            &payload.content,
            payload.reasoning,
        )
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;
    Ok(Json(msg))
}

#[derive(Debug, Deserialize)]
pub struct PatchMessagePayload {
    pub content: Option<String>,
    pub reasoning: Option<Option<String>>,
    pub is_hidden: Option<bool>,
    pub swipe_id: Option<usize>,
    pub push_swipe: Option<String>,
}

pub async fn patch_message(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(payload): Json<PatchMessagePayload>,
) -> ApiResult<Json<StoredMessage>> {
    let storage = state.storage.clone();
    let msg = tokio::task::spawn_blocking(move || {
        storage.update_message(
            id,
            payload.content,
            payload.reasoning,
            payload.is_hidden,
            payload.swipe_id,
            payload.push_swipe,
        )
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?
    .ok_or_else(|| api_err(StatusCode::NOT_FOUND, "message not found"))?;
    Ok(Json(msg))
}

pub async fn delete_message(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> ApiResult<Json<serde_json::Value>> {
    let storage = state.storage.clone();
    let deleted = tokio::task::spawn_blocking(move || storage.delete_message(id))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(serde_json::json!({ "deleted": deleted })))
}

#[derive(Debug, Deserialize)]
pub struct SearchQuery {
    pub q: String,
    #[serde(default = "default_limit")]
    pub limit: usize,
}

fn default_limit() -> usize {
    40
}

pub async fn search_messages(
    State(state): State<AppState>,
    Query(query): Query<SearchQuery>,
) -> ApiResult<Json<Vec<SearchHit>>> {
    let storage = state.storage.clone();
    let hits = tokio::task::spawn_blocking(move || {
        storage.search_messages_fts(&query.q, query.limit.clamp(1, 200))
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;
    Ok(Json(hits))
}
