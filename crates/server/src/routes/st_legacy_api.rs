use std::collections::HashMap;
use std::path::PathBuf;

use axum::Json;
use axum::body::Body;
use axum::extract::{FromRequest, Multipart, Path, Request, State};
use axum::response::Response;
use base64::Engine as _;
use http::{HeaderValue, StatusCode, header};
use serde::Deserialize;
use serde_json::{Map, Value, json};

use rst_assets::{CharacterCard, Worldbook};
use rst_storage::{StoredCharacter, StoredChatDetail};

use crate::AppState;
use crate::extensions::{
    github_zip_candidates, install_extension_from_zip, list_installed_extensions, safe_ext_dir,
    uninstall_extension,
};
use crate::routes::{ApiResult, api_err, internal_err};

// -----------------------------------------------------------------------------
// Legacy SillyTavern Express `/api/*` compatibility router for third-party JS extensions.
// Every route runs behind `auth::require_session_auth` and strictly excludes `secrets.json`.
// -----------------------------------------------------------------------------

fn sanitize_single_filename(raw: &str) -> Option<String> {
    let base = raw
        .replace('\\', "/")
        .rsplit('/')
        .next()
        .unwrap_or("")
        .trim()
        .to_string();
    if base.is_empty() || base == "." || base == ".." || base.contains("..") {
        return None;
    }
    let clean: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ' ') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = clean.trim().to_string();
    if trimmed.is_empty() || trimmed.starts_with('.') {
        None
    } else {
        Some(trimmed)
    }
}

fn user_files_dir(state: &AppState) -> PathBuf {
    state.paths.data_root().join("user-files")
}

fn character_to_st_json(ch: &StoredCharacter) -> Value {
    json!({
        "id": ch.id,
        "name": ch.name,
        "avatar": ch.avatar_file,
        "description": ch.card.data.description,
        "personality": ch.card.data.personality,
        "scenario": ch.card.data.scenario,
        "first_mes": ch.card.data.first_mes,
        "mes_example": ch.card.data.mes_example,
        "creatorcomment": ch.card.data.creator_notes,
        "tags": ch.tags,
        "fav": ch.is_favorite,
        "create_date": ch.created_at,
        "data": ch.card.data,
        "spec": ch.card.spec,
        "spec_version": ch.card.spec_version,
        "shallow": false,
    })
}

fn chat_to_st_messages_array(chat: &StoredChatDetail) -> Vec<Value> {
    let mut out = Vec::with_capacity(chat.messages.len() + 1);
    out.push(json!({
        "user_name": chat.header.user_name,
        "character_name": chat.header.character_name,
        "create_date": chat.header.create_date,
        "chat_metadata": chat.header.chat_metadata,
    }));
    for m in &chat.messages {
        out.push(json!({
            "name": m.name,
            "is_user": m.role == "user",
            "is_system": m.is_hidden || m.role == "system",
            "mes": m.content,
            "swipes": m.swipes,
            "swipe_id": m.swipe_id,
            "send_date": m.created_at,
            "extra": {
                "reasoning": m.reasoning.clone().unwrap_or_default(),
            },
        }));
    }
    out
}

// -----------------------------------------------------------------------------
// 1. Settings: POST /api/settings/get & /api/settings/save
// -----------------------------------------------------------------------------

pub async fn legacy_settings_get(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let storage = state.storage.clone();
    let (settings, themes, presets) = tokio::task::spawn_blocking(move || {
        let s = storage.get_all_settings()?;
        let t = storage.list_themes().unwrap_or_default();
        let p = storage.list_presets().unwrap_or_default();
        Ok::<_, rst_storage::StorageError>((s, t, p))
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;

    let settings_str = serde_json::to_string(&settings).unwrap_or_else(|_| "{}".to_string());
    let theme_names: Vec<String> = themes.into_iter().map(|x| x.name).collect();
    let preset_names: Vec<String> = presets.into_iter().map(|x| x.name).collect();

    Ok(Json(json!({
        "settings": settings_str,
        "themes": theme_names,
        "openai_settings": preset_names,
    })))
}

pub async fn legacy_settings_save(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let storage = state.storage.clone();
    tokio::task::spawn_blocking(move || -> rst_storage::StorageResult<()> {
        if let Some(obj) = body.as_object() {
            for (k, v) in obj {
                if k.to_ascii_lowercase().contains("api_key") || k == "secrets" {
                    continue;
                }
                storage.set_setting(k, v)?;
            }
        }
        Ok(())
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;

    Ok(Json(json!({ "result": "ok" })))
}

// -----------------------------------------------------------------------------
// 2. Characters: POST /api/characters/all, /get, /create, /edit
// -----------------------------------------------------------------------------

pub async fn legacy_characters_all(State(state): State<AppState>) -> ApiResult<Json<Vec<Value>>> {
    let storage = state.storage.clone();
    let list = tokio::task::spawn_blocking(move || -> rst_storage::StorageResult<Vec<Value>> {
        let summaries = storage.list_characters()?;
        let mut out = Vec::with_capacity(summaries.len());
        for s in summaries {
            if let Ok(Some(full)) = storage.get_character(&s.id) {
                out.push(character_to_st_json(&full));
            }
        }
        Ok(out)
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;

    Ok(Json(list))
}

#[derive(Debug, Default, Deserialize)]
pub struct LegacyCharacterLookup {
    #[serde(default)]
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub avatar: Option<String>,
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
}

pub async fn legacy_characters_get(
    State(state): State<AppState>,
    Json(payload): Json<LegacyCharacterLookup>,
) -> ApiResult<Json<Value>> {
    let storage = state.storage.clone();
    let found =
        tokio::task::spawn_blocking(move || -> rst_storage::StorageResult<Option<Value>> {
            if let Some(id) = payload.id.as_deref()
                && let Some(ch) = storage.get_character(id)?
            {
                return Ok(Some(character_to_st_json(&ch)));
            }
            let target_avatar = payload.avatar_url.or(payload.avatar);
            let summaries = storage.list_characters()?;
            for s in summaries {
                let match_avatar = target_avatar
                    .as_deref()
                    .is_some_and(|a| !a.is_empty() && s.avatar_file == a);
                let match_name = payload
                    .name
                    .as_deref()
                    .is_some_and(|n| !n.is_empty() && s.name == n);
                if (match_avatar || match_name)
                    && let Some(ch) = storage.get_character(&s.id)?
                {
                    return Ok(Some(character_to_st_json(&ch)));
                }
            }
            Ok(None)
        })
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;

    match found {
        Some(v) => Ok(Json(v)),
        None => Err(api_err(StatusCode::NOT_FOUND, "character not found")),
    }
}

/// Parses either `application/json` or `multipart/form-data` (used by `JS-Slash-Runner` `writeExtensionField`)
/// into a normalized map of fields.
async fn extract_fields_from_request(
    state: &AppState,
    req: Request,
) -> ApiResult<HashMap<String, Value>> {
    let content_type = req
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();

    if content_type.starts_with("multipart/form-data") {
        let mut mp = Multipart::from_request(req, state)
            .await
            .map_err(|e| api_err(StatusCode::BAD_REQUEST, e.to_string()))?;
        let mut map: HashMap<String, Value> = HashMap::new();
        while let Some(field) = mp
            .next_field()
            .await
            .map_err(|e| api_err(StatusCode::BAD_REQUEST, e.to_string()))?
        {
            let Some(name) = field.name().map(ToString::to_string) else {
                continue;
            };
            if field.file_name().is_some() {
                continue;
            }
            if let Ok(text) = field.text().await {
                if let Some(existing) = map.get_mut(&name) {
                    if let Value::Array(arr) = existing {
                        arr.push(Value::String(text));
                    } else {
                        let prev = existing.clone();
                        *existing = Value::Array(vec![prev, Value::String(text)]);
                    }
                } else {
                    map.insert(name, Value::String(text));
                }
            }
        }
        return Ok(map);
    }

    let bytes = axum::body::to_bytes(req.into_body(), 32 * 1024 * 1024)
        .await
        .map_err(|e| api_err(StatusCode::BAD_REQUEST, e.to_string()))?;
    let parsed: Map<String, Value> = serde_json::from_slice(&bytes).unwrap_or_default();
    Ok(parsed.into_iter().collect())
}

fn field_str(map: &HashMap<String, Value>, key: &str) -> Option<String> {
    map.get(key)
        .and_then(|v| v.as_str().map(ToString::to_string))
}

fn apply_legacy_character_fields(card: &mut CharacterCard, fields: &HashMap<String, Value>) {
    if let Some(v) = field_str(fields, "ch_name").or_else(|| field_str(fields, "name")) {
        card.data.name = v;
    }
    if let Some(v) = field_str(fields, "description") {
        card.data.description = v;
    }
    if let Some(v) = field_str(fields, "personality") {
        card.data.personality = v;
    }
    if let Some(v) = field_str(fields, "scenario") {
        card.data.scenario = v;
    }
    if let Some(v) = field_str(fields, "first_mes") {
        card.data.first_mes = v;
    }
    if let Some(v) = field_str(fields, "mes_example") {
        card.data.mes_example = v;
    }
    if let Some(v) = field_str(fields, "creator") {
        card.data.creator = v;
    }
    if let Some(v) = field_str(fields, "creator_notes") {
        card.data.creator_notes = v;
    }
    if let Some(v) = field_str(fields, "character_version") {
        card.data.character_version = v;
    }
    if let Some(v) = field_str(fields, "system_prompt") {
        card.data.system_prompt = v;
    }
    if let Some(v) = field_str(fields, "post_history_instructions") {
        card.data.post_history_instructions = v;
    }
    if let Some(ext_val) = fields.get("extensions") {
        let parsed_ext = match ext_val {
            Value::Object(m) => Some(m.clone()),
            Value::String(s) => serde_json::from_str::<Map<String, Value>>(s).ok(),
            _ => None,
        };
        if let Some(new_ext) = parsed_ext {
            for (k, v) in new_ext {
                card.data.extensions.insert(k, v);
            }
        }
    }
    if let Some(world) = field_str(fields, "world") {
        card.data
            .extensions
            .insert("world".to_string(), Value::String(world));
    }
    if let Some(tags_val) = fields.get("tags") {
        match tags_val {
            Value::Array(arr) => {
                card.data.tags = arr
                    .iter()
                    .filter_map(|v| v.as_str().map(ToString::to_string))
                    .collect();
            }
            Value::String(s) => {
                if let Ok(arr) = serde_json::from_str::<Vec<String>>(s) {
                    card.data.tags = arr;
                } else {
                    card.data.tags = s
                        .split(',')
                        .map(|t| t.trim().to_string())
                        .filter(|t| !t.is_empty())
                        .collect();
                }
            }
            _ => {}
        }
    }
}

pub async fn legacy_characters_create_or_edit(
    State(state): State<AppState>,
    req: Request,
) -> ApiResult<Json<Value>> {
    let fields = extract_fields_from_request(&state, req).await?;
    let storage = state.storage.clone();

    let saved =
        tokio::task::spawn_blocking(move || -> rst_storage::StorageResult<StoredCharacter> {
            let avatar_hint =
                field_str(&fields, "avatar_url").or_else(|| field_str(&fields, "avatar"));
            let id_hint = field_str(&fields, "id");
            let name_hint = field_str(&fields, "ch_name").or_else(|| field_str(&fields, "name"));

            let mut existing: Option<StoredCharacter> = None;
            if let Some(id) = id_hint.as_deref() {
                existing = storage.get_character(id)?;
            }
            if existing.is_none() {
                for s in storage.list_characters()? {
                    let by_avatar = avatar_hint
                        .as_deref()
                        .is_some_and(|a| !a.is_empty() && s.avatar_file == a);
                    let by_name = avatar_hint.is_none()
                        && name_hint
                            .as_deref()
                            .is_some_and(|n| !n.is_empty() && s.name == n);
                    if by_avatar || by_name {
                        existing = storage.get_character(&s.id)?;
                        break;
                    }
                }
            }

            let fav = fields.get("fav").and_then(|v| match v {
                Value::Bool(b) => Some(*b),
                Value::String(s) => Some(s == "true" || s == "1"),
                _ => None,
            });

            let (id, mut card, avatar_file) = match existing {
                Some(ch) => (Some(ch.id), ch.card, ch.avatar_file),
                None => (
                    None,
                    CharacterCard::new_v2(name_hint.as_deref().unwrap_or("New Character")),
                    avatar_hint.unwrap_or_default(),
                ),
            };

            apply_legacy_character_fields(&mut card, &fields);
            storage.upsert_character(id, &card, &avatar_file, fav)
        })
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;

    Ok(Json(json!({
        "ok": true,
        "id": saved.id,
        "avatar": saved.avatar_file,
        "character": character_to_st_json(&saved),
    })))
}

// -----------------------------------------------------------------------------
// 3. Chats: POST /api/chats/get, /api/chats/save, /api/chats/group/get
// -----------------------------------------------------------------------------

#[derive(Debug, Default, Deserialize)]
pub struct LegacyChatGetPayload {
    #[serde(default)]
    pub ch_name: Option<String>,
    #[serde(default)]
    pub file_name: Option<String>,
    #[serde(default)]
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub id: Option<String>,
}

pub async fn legacy_chats_get(
    State(state): State<AppState>,
    Json(payload): Json<LegacyChatGetPayload>,
) -> ApiResult<Json<Vec<Value>>> {
    let storage = state.storage.clone();
    let result = tokio::task::spawn_blocking(move || -> rst_storage::StorageResult<Vec<Value>> {
        // 1. Direct chat_id match
        if let Some(cid) = payload.id.as_deref().or(payload.file_name.as_deref())
            && let Some(chat) = storage.get_chat(cid)?
        {
            return Ok(chat_to_st_messages_array(&chat));
        }

        // 2. Match by character avatar/name or chat title
        let all_chats = storage.list_chats(None)?;
        let chars = storage.list_characters()?;
        let char_id = chars.iter().find_map(|c| {
            let by_avatar = payload
                .avatar_url
                .as_deref()
                .is_some_and(|a| !a.is_empty() && c.avatar_file == a);
            let by_name = payload
                .ch_name
                .as_deref()
                .is_some_and(|n| !n.is_empty() && c.name == n);
            if by_avatar || by_name {
                Some(c.id.clone())
            } else {
                None
            }
        });

        let target_chat_id = all_chats
            .iter()
            .find(|c| {
                if let Some(ref f) = payload.file_name
                    && (c.id == *f || c.title == *f)
                {
                    return true;
                }
                char_id
                    .as_deref()
                    .is_some_and(|cid| c.character_id.as_deref() == Some(cid))
            })
            .or_else(|| all_chats.first())
            .map(|c| c.id.clone());

        if let Some(cid) = target_chat_id
            && let Some(chat) = storage.get_chat(&cid)?
        {
            return Ok(chat_to_st_messages_array(&chat));
        }
        Ok(Vec::new())
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;

    Ok(Json(result))
}

#[derive(Debug, Default, Deserialize)]
pub struct LegacyChatSavePayload {
    #[serde(default)]
    pub file_name: Option<String>,
    #[serde(default)]
    pub ch_name: Option<String>,
    #[serde(default)]
    pub chat: Vec<Value>,
}

pub async fn legacy_chats_save(
    State(state): State<AppState>,
    Json(payload): Json<LegacyChatSavePayload>,
) -> ApiResult<Json<Value>> {
    let storage = state.storage.clone();
    let updated = tokio::task::spawn_blocking(move || -> rst_storage::StorageResult<usize> {
        let all_chats = storage.list_chats(None)?;
        let target_id = payload
            .file_name
            .as_deref()
            .and_then(|f| {
                all_chats
                    .iter()
                    .find(|c| c.id == f || c.title == f)
                    .map(|c| c.id.clone())
            })
            .or_else(|| all_chats.first().map(|c| c.id.clone()));

        let Some(chat_id) = target_id else {
            return Ok(0);
        };
        let Some(existing) = storage.get_chat(&chat_id)? else {
            return Ok(0);
        };

        // Skip optional ST header entry at index 0 (identifiable by `user_name` / `chat_metadata` without `mes`)
        let msg_items: Vec<&Value> = payload
            .chat
            .iter()
            .filter(|item| item.get("mes").is_some())
            .collect();

        let mut changes = 0usize;
        for (idx, item) in msg_items.iter().enumerate() {
            let content = item
                .get("mes")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let is_user = item
                .get("is_user")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let is_sys = item
                .get("is_system")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let name = item
                .get("name")
                .and_then(Value::as_str)
                .map(ToString::to_string)
                .unwrap_or_else(|| {
                    if is_user {
                        existing.header.user_name.clone()
                    } else {
                        payload
                            .ch_name
                            .clone()
                            .unwrap_or_else(|| existing.header.character_name.clone())
                    }
                });

            if let Some(orig) = existing.messages.get(idx) {
                if orig.content != content {
                    storage.update_message(orig.id, Some(content), None, None, None, None)?;
                    changes += 1;
                }
            } else {
                let role = if is_sys {
                    "system"
                } else if is_user {
                    "user"
                } else {
                    "assistant"
                };
                storage.append_message(&chat_id, role, &name, &content, None)?;
                changes += 1;
            }
        }
        Ok(changes)
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;

    Ok(Json(json!({ "result": "ok", "updated": updated })))
}

#[derive(Debug, Default, Deserialize)]
pub struct LegacyGroupChatPayload {
    #[serde(default)]
    pub id: Option<String>,
}

pub async fn legacy_group_chat_get(
    State(state): State<AppState>,
    Json(payload): Json<LegacyGroupChatPayload>,
) -> ApiResult<Json<Vec<Value>>> {
    let storage = state.storage.clone();
    let rows = tokio::task::spawn_blocking(move || -> rst_storage::StorageResult<Vec<Value>> {
        if let Some(id) = payload.id.as_deref() {
            if let Some(chat) = storage.get_chat(id)? {
                return Ok(chat_to_st_messages_array(&chat));
            }
            let group_chats = storage.list_group_chats(id)?;
            if let Some(first) = group_chats.first()
                && let Some(chat) = storage.get_chat(&first.id)?
            {
                return Ok(chat_to_st_messages_array(&chat));
            }
        }
        Ok(Vec::new())
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;

    Ok(Json(rows))
}

// -----------------------------------------------------------------------------
// 4. World Info: POST /api/worldinfo/get & /api/worldinfo/edit
// -----------------------------------------------------------------------------

#[derive(Debug, Default, Deserialize)]
pub struct LegacyWorldInfoGetPayload {
    #[serde(default)]
    pub name: String,
}

pub async fn legacy_worldinfo_get(
    State(state): State<AppState>,
    Json(payload): Json<LegacyWorldInfoGetPayload>,
) -> ApiResult<Json<Value>> {
    let storage = state.storage.clone();
    let wb_json = tokio::task::spawn_blocking(move || -> rst_storage::StorageResult<Value> {
        for s in storage.list_worldbooks()? {
            if (s.name == payload.name || s.id == payload.name)
                && let Some(wb) = storage.get_worldbook(&s.id)?
            {
                return Ok(
                    serde_json::to_value(wb.worldbook).unwrap_or_else(|_| json!({ "entries": {} }))
                );
            }
        }
        Ok(json!({ "entries": {} }))
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;

    Ok(Json(wb_json))
}

#[derive(Debug, Deserialize)]
pub struct LegacyWorldInfoEditPayload {
    pub name: String,
    pub data: Value,
}

pub async fn legacy_worldinfo_edit(
    State(state): State<AppState>,
    Json(payload): Json<LegacyWorldInfoEditPayload>,
) -> ApiResult<Json<Value>> {
    let storage = state.storage.clone();
    let wb: Worldbook = serde_json::from_value(payload.data).map_err(|e| {
        api_err(
            StatusCode::BAD_REQUEST,
            format!("invalid worldbook data: {e}"),
        )
    })?;
    let saved = tokio::task::spawn_blocking(move || -> rst_storage::StorageResult<String> {
        let existing_id = storage
            .list_worldbooks()?
            .into_iter()
            .find(|s| s.name == payload.name || s.id == payload.name)
            .map(|s| s.id);
        let stored = storage.upsert_worldbook(existing_id, &payload.name, &wb)?;
        Ok(stored.id)
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;

    Ok(Json(json!({ "ok": true, "id": saved })))
}

// -----------------------------------------------------------------------------
// 5. Files & Avatars: POST /api/files/upload, /delete, GET /user/files/{name},
//    POST /api/avatars/upload, /delete
// -----------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct LegacyFileUploadPayload {
    pub name: String,
    pub data: String,
}

pub async fn legacy_files_upload(
    State(state): State<AppState>,
    Json(payload): Json<LegacyFileUploadPayload>,
) -> ApiResult<Json<Value>> {
    let safe_name = sanitize_single_filename(&payload.name)
        .ok_or_else(|| api_err(StatusCode::BAD_REQUEST, "invalid file name"))?;

    let raw_bytes = if let Some((_, b64)) = payload.data.split_once(";base64,") {
        base64::engine::general_purpose::STANDARD
            .decode(b64)
            .map_err(|e| api_err(StatusCode::BAD_REQUEST, format!("invalid base64: {e}")))?
    } else if let Ok(decoded) = base64::engine::general_purpose::STANDARD.decode(&payload.data) {
        decoded
    } else {
        payload.data.into_bytes()
    };

    let dir = user_files_dir(&state);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(internal_err)?;
    tokio::fs::write(dir.join(&safe_name), raw_bytes)
        .await
        .map_err(internal_err)?;

    Ok(Json(json!({ "path": format!("/user/files/{safe_name}") })))
}

#[derive(Debug, Deserialize)]
pub struct LegacyFileDeletePayload {
    pub path: String,
}

pub async fn legacy_files_delete(
    State(state): State<AppState>,
    Json(payload): Json<LegacyFileDeletePayload>,
) -> ApiResult<Json<Value>> {
    let safe_name = sanitize_single_filename(&payload.path)
        .ok_or_else(|| api_err(StatusCode::BAD_REQUEST, "invalid file path"))?;
    let target = user_files_dir(&state).join(safe_name);
    if target.is_file() {
        let _ = tokio::fs::remove_file(&target).await;
    }
    Ok(Json(json!({ "ok": true })))
}

pub async fn serve_user_file(
    State(state): State<AppState>,
    Path(filename): Path<String>,
) -> ApiResult<Response> {
    let safe_name = sanitize_single_filename(&filename)
        .ok_or_else(|| api_err(StatusCode::BAD_REQUEST, "invalid filename"))?;
    let full = user_files_dir(&state).join(&safe_name);
    let bytes = tokio::fs::read(&full)
        .await
        .map_err(|_| api_err(StatusCode::NOT_FOUND, "user file not found"))?;
    let lower = safe_name.to_ascii_lowercase();
    let mime = if lower.ends_with(".json") {
        "application/json; charset=utf-8"
    } else if lower.ends_with(".txt") || lower.ends_with(".md") {
        "text/plain; charset=utf-8"
    } else if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else {
        "application/octet-stream"
    };
    let mut resp = Response::new(Body::from(bytes));
    *resp.status_mut() = StatusCode::OK;
    resp.headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
    Ok(resp)
}

pub async fn legacy_avatars_upload(
    State(state): State<AppState>,
    Json(payload): Json<LegacyFileUploadPayload>,
) -> ApiResult<Json<Value>> {
    let safe_name = sanitize_single_filename(&payload.name)
        .ok_or_else(|| api_err(StatusCode::BAD_REQUEST, "invalid avatar name"))?;
    let raw_bytes = if let Some((_, b64)) = payload.data.split_once(";base64,") {
        base64::engine::general_purpose::STANDARD
            .decode(b64)
            .map_err(|e| api_err(StatusCode::BAD_REQUEST, format!("invalid base64: {e}")))?
    } else {
        base64::engine::general_purpose::STANDARD
            .decode(&payload.data)
            .map_err(|e| api_err(StatusCode::BAD_REQUEST, format!("invalid base64: {e}")))?
    };

    let dir = state.paths.avatars_dir();
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(internal_err)?;
    tokio::fs::write(dir.join(&safe_name), raw_bytes)
        .await
        .map_err(internal_err)?;
    Ok(Json(json!({ "path": safe_name })))
}

#[derive(Debug, Deserialize)]
pub struct LegacyAvatarDeletePayload {
    pub avatar: String,
}

pub async fn legacy_avatars_delete(
    State(state): State<AppState>,
    Json(payload): Json<LegacyAvatarDeletePayload>,
) -> ApiResult<Json<Value>> {
    let safe_name = sanitize_single_filename(&payload.avatar)
        .ok_or_else(|| api_err(StatusCode::BAD_REQUEST, "invalid avatar name"))?;
    let target = state.paths.avatars_dir().join(safe_name);
    if target.is_file() {
        let _ = tokio::fs::remove_file(&target).await;
    }
    Ok(Json(json!({ "ok": true })))
}

// -----------------------------------------------------------------------------
// 6. Extensions: POST /api/extensions/version, /install, /update, /delete
// -----------------------------------------------------------------------------

#[derive(Debug, Default, Deserialize)]
pub struct LegacyExtNamePayload {
    #[serde(default, alias = "extensionName")]
    pub extension_name: String,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub branch: Option<String>,
}

fn normalize_ext_id(raw: &str) -> String {
    raw.trim()
        .trim_start_matches("third-party/")
        .trim_matches('/')
        .to_string()
}

pub async fn legacy_extensions_version(
    State(state): State<AppState>,
    Json(payload): Json<LegacyExtNamePayload>,
) -> ApiResult<Json<Value>> {
    let id = normalize_ext_id(&payload.extension_name);
    let paths = state.paths.clone();
    let info = tokio::task::spawn_blocking(move || {
        let list = list_installed_extensions(&paths).unwrap_or_default();
        list.into_iter().find(|e| e.id == id)
    })
    .await
    .map_err(internal_err)?;

    Ok(Json(json!({
        "currentBranchName": "main",
        "currentCommitHash": info.as_ref().map(|e| e.version.clone()).unwrap_or_else(|| "local".to_string()),
        "isUpToDate": true,
        "remoteUrl": info.and_then(|e| e.source_url).unwrap_or_default(),
    })))
}

pub async fn legacy_extensions_install_or_update(
    State(state): State<AppState>,
    Json(payload): Json<LegacyExtNamePayload>,
) -> ApiResult<Json<Value>> {
    let url = if let Some(u) = payload.url.filter(|s| !s.trim().is_empty()) {
        u
    } else {
        let id = normalize_ext_id(&payload.extension_name);
        let paths = state.paths.clone();
        let found_url = tokio::task::spawn_blocking(move || {
            list_installed_extensions(&paths)
                .ok()
                .and_then(|list| list.into_iter().find(|e| e.id == id))
                .and_then(|e| e.source_url)
        })
        .await
        .map_err(internal_err)?;
        found_url.ok_or_else(|| api_err(StatusCode::BAD_REQUEST, "extension source url unknown"))?
    };

    let candidates = github_zip_candidates(&url, payload.branch.as_deref());
    let client = rst_llm::build_http_client(
        Some(std::time::Duration::from_secs(60)),
        Some("Rust-SillyTavern/0.1"),
    )
    .map_err(internal_err)?;

    let mut downloaded = None;
    let mut last_err = "failed to download extension archive".to_string();
    for (hint, zip_url) in candidates {
        match client.get(&zip_url).send().await {
            Ok(resp) if resp.status().is_success() => {
                if let Ok(bytes) = resp.bytes().await {
                    downloaded = Some((hint, bytes.to_vec()));
                    break;
                }
            }
            Ok(resp) => last_err = format!("HTTP {}", resp.status().as_u16()),
            Err(e) => last_err = e.to_string(),
        }
    }

    let (hint, zip_bytes) = downloaded.ok_or_else(|| api_err(StatusCode::BAD_GATEWAY, last_err))?;
    let paths = state.paths.clone();
    let ext = tokio::task::spawn_blocking(move || {
        install_extension_from_zip(&paths, &hint, Some(url), &zip_bytes)
    })
    .await
    .map_err(internal_err)?
    .map_err(|m| api_err(StatusCode::BAD_REQUEST, m))?;

    Ok(Json(json!({
        "isUpToDate": false,
        "version": ext.version,
        "extensionPath": format!("third-party/{}", ext.id),
    })))
}

pub async fn legacy_extensions_delete(
    State(state): State<AppState>,
    Json(payload): Json<LegacyExtNamePayload>,
) -> ApiResult<Json<Value>> {
    let id = normalize_ext_id(&payload.extension_name);
    let _ = safe_ext_dir(&state.paths, &id).map_err(|m| api_err(StatusCode::BAD_REQUEST, m))?;
    let paths = state.paths.clone();
    let removed = tokio::task::spawn_blocking(move || uninstall_extension(&paths, &id))
        .await
        .map_err(internal_err)?
        .map_err(|m| api_err(StatusCode::BAD_REQUEST, m))?;
    Ok(Json(json!({ "ok": removed })))
}
