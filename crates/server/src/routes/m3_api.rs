use axum::Json;
use axum::body::Body;
use axum::extract::{Multipart, Path, Query, State};
use axum::response::Response;
use http::{HeaderValue, StatusCode, header};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use rst_assets::{export_chat_jsonl, parse_chat_jsonl};
use rst_llm::{LlmChunk, stream_chat_completion};
use rst_prompt::{PromptMessage, PromptRole, TokenBreakdown, TokenizerKind, tokenize_with_slices};
use rst_storage::{ChatSummaryData, StoredChatDetail, StoredChatSummary, StoredGroup};

use crate::AppState;
use crate::extensions::{
    InstalledExtension, github_zip_candidates, install_extension_from_zip,
    list_installed_extensions, map_direct_st_script_path, rewrite_legacy_st_imports_for_file,
    safe_ext_dir, serve_st_shim_module_with_needs, set_extension_enabled, uninstall_extension,
};
use crate::routes::generate::{LlmConnectionInput, resolve_llm_config_public};
use crate::routes::{ApiResult, api_err, internal_err};

// -----------------------------------------------------------------------------
// M3-1: Virtual ST-Compat ES Modules & Rewritten Third-Party Extension Files
// -----------------------------------------------------------------------------

#[derive(Debug, Default, Deserialize)]
pub struct CompatShimQuery {
    #[serde(default)]
    pub need: Option<String>,
}

pub async fn serve_compat_module(
    Path(module_name): Path<String>,
    Query(query): Query<CompatShimQuery>,
) -> ApiResult<Response> {
    let needs: Vec<String> = query
        .need
        .unwrap_or_default()
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    let source = serve_st_shim_module_with_needs(&module_name, &needs)
        .ok_or_else(|| api_err(StatusCode::NOT_FOUND, "unknown compat shim module"))?;
    let mut resp = Response::new(Body::from(source));
    *resp.status_mut() = StatusCode::OK;
    resp.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/javascript; charset=utf-8"),
    );
    Ok(resp)
}

pub async fn serve_root_lib_js(Query(query): Query<CompatShimQuery>) -> ApiResult<Response> {
    serve_compat_module(Path("lib.js".to_string()), Query(query)).await
}

pub async fn serve_root_script_js(Query(query): Query<CompatShimQuery>) -> ApiResult<Response> {
    serve_compat_module(Path("script.js".to_string()), Query(query)).await
}

pub async fn serve_direct_st_script(
    Path(module_path): Path<String>,
    Query(query): Query<CompatShimQuery>,
) -> ApiResult<Response> {
    let slug = map_direct_st_script_path(&module_path);
    serve_compat_module(Path(format!("{slug}.js")), Query(query)).await
}

pub async fn serve_third_party_extension_file(
    State(state): State<AppState>,
    Path((ext_id, file_path)): Path<(String, String)>,
) -> ApiResult<Response> {
    let ext_dir =
        safe_ext_dir(&state.paths, &ext_id).map_err(|m| api_err(StatusCode::BAD_REQUEST, m))?;
    if file_path.contains("..") || file_path.starts_with('/') || file_path.starts_with('\\') {
        return Err(api_err(
            StatusCode::BAD_REQUEST,
            "invalid extension file path",
        ));
    }
    let full = ext_dir.join(&file_path);
    let raw_bytes = tokio::fs::read(&full)
        .await
        .map_err(|_| api_err(StatusCode::NOT_FOUND, "extension asset not found"))?;

    let lower = file_path.to_ascii_lowercase();
    if lower.ends_with(".js") || lower.ends_with(".mjs") {
        let text = String::from_utf8_lossy(&raw_bytes);
        let rewritten = rewrite_legacy_st_imports_for_file(&text, &file_path);
        let mut resp = Response::new(Body::from(rewritten));
        *resp.status_mut() = StatusCode::OK;
        resp.headers_mut().insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/javascript; charset=utf-8"),
        );
        return Ok(resp);
    }

    let content_type = if lower.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if lower.ends_with(".html") || lower.ends_with(".htm") {
        "text/html; charset=utf-8"
    } else if lower.ends_with(".json") {
        "application/json; charset=utf-8"
    } else if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".svg") {
        "image/svg+xml"
    } else {
        "application/octet-stream"
    };

    let mut resp = Response::new(Body::from(raw_bytes));
    *resp.status_mut() = StatusCode::OK;
    resp.headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
    Ok(resp)
}

// -----------------------------------------------------------------------------
// M3-2: Git-free Third-Party Extension Manager (GitHub ZIP / Local ZIP)
// -----------------------------------------------------------------------------

pub async fn list_extensions(
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<InstalledExtension>>> {
    let paths = state.paths.clone();
    let list = tokio::task::spawn_blocking(move || list_installed_extensions(&paths))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(list))
}

#[derive(Debug, Deserialize)]
pub struct InstallExtensionUrlPayload {
    pub url: String,
    #[serde(default)]
    pub branch: Option<String>,
}

pub async fn install_extension_url(
    State(state): State<AppState>,
    Json(payload): Json<InstallExtensionUrlPayload>,
) -> ApiResult<Json<InstalledExtension>> {
    let candidates = github_zip_candidates(&payload.url, payload.branch.as_deref());
    let client = reqwest::Client::builder()
        .user_agent("Rust-SillyTavern/0.1")
        .build()
        .map_err(internal_err)?;

    let mut last_err = "no candidate download URLs".to_string();
    let mut downloaded: Option<(String, Vec<u8>)> = None;

    for (hint, zip_url) in candidates {
        match client.get(&zip_url).send().await {
            Ok(resp) if resp.status().is_success() => {
                if let Ok(bytes) = resp.bytes().await {
                    downloaded = Some((hint, bytes.to_vec()));
                    break;
                }
            }
            Ok(resp) => {
                last_err = format!("HTTP {} from {}", resp.status().as_u16(), zip_url);
            }
            Err(err) => {
                last_err = err.to_string();
            }
        }
    }

    let (hint, zip_bytes) = downloaded.ok_or_else(|| api_err(StatusCode::BAD_GATEWAY, last_err))?;
    let paths = state.paths.clone();
    let source_url = Some(payload.url);

    let ext = tokio::task::spawn_blocking(move || {
        install_extension_from_zip(&paths, &hint, source_url, &zip_bytes)
    })
    .await
    .map_err(internal_err)?
    .map_err(|m| api_err(StatusCode::BAD_REQUEST, m))?;

    Ok(Json(ext))
}

pub async fn install_extension_zip(
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> ApiResult<Json<InstalledExtension>> {
    let mut file_name = "extension.zip".to_string();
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

    let zip_bytes =
        file_bytes.ok_or_else(|| api_err(StatusCode::BAD_REQUEST, "no zip file uploaded"))?;
    let hint = std::path::Path::new(&file_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("extension")
        .to_string();
    let paths = state.paths.clone();

    let ext = tokio::task::spawn_blocking(move || {
        install_extension_from_zip(&paths, &hint, None, &zip_bytes)
    })
    .await
    .map_err(internal_err)?
    .map_err(|m| api_err(StatusCode::BAD_REQUEST, m))?;

    Ok(Json(ext))
}

#[derive(Debug, Deserialize)]
pub struct ToggleExtensionPayload {
    pub enabled: bool,
}

pub async fn toggle_extension(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(payload): Json<ToggleExtensionPayload>,
) -> ApiResult<Json<InstalledExtension>> {
    let paths = state.paths.clone();
    let ext =
        tokio::task::spawn_blocking(move || set_extension_enabled(&paths, &id, payload.enabled))
            .await
            .map_err(internal_err)?
            .map_err(|m| api_err(StatusCode::NOT_FOUND, m))?;
    Ok(Json(ext))
}

pub async fn delete_extension(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let paths = state.paths.clone();
    let deleted = tokio::task::spawn_blocking(move || uninstall_extension(&paths, &id))
        .await
        .map_err(internal_err)?
        .map_err(|m| api_err(StatusCode::BAD_REQUEST, m))?;
    Ok(Json(json!({ "deleted": deleted })))
}

// -----------------------------------------------------------------------------
// M3-4: Group Chats
// -----------------------------------------------------------------------------

pub async fn list_groups(State(state): State<AppState>) -> ApiResult<Json<Vec<StoredGroup>>> {
    let storage = state.storage.clone();
    let list = tokio::task::spawn_blocking(move || storage.list_groups())
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(list))
}

pub async fn upsert_group(
    State(state): State<AppState>,
    Json(group): Json<StoredGroup>,
) -> ApiResult<Json<StoredGroup>> {
    let storage = state.storage.clone();
    let saved = tokio::task::spawn_blocking(move || storage.upsert_group(group))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(saved))
}

pub async fn update_group(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(mut group): Json<StoredGroup>,
) -> ApiResult<Json<StoredGroup>> {
    group.id = id;
    let storage = state.storage.clone();
    let saved = tokio::task::spawn_blocking(move || storage.upsert_group(group))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(saved))
}

pub async fn delete_group(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let storage = state.storage.clone();
    let deleted = tokio::task::spawn_blocking(move || storage.delete_group(&id))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(json!({ "deleted": deleted })))
}

pub async fn list_group_chats(
    State(state): State<AppState>,
    Path(group_id): Path<String>,
) -> ApiResult<Json<Vec<StoredChatSummary>>> {
    let storage = state.storage.clone();
    let list = tokio::task::spawn_blocking(move || storage.list_group_chats(&group_id))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(list))
}

#[derive(Debug, Deserialize)]
pub struct CreateGroupChatPayload {
    #[serde(default = "default_user")]
    pub user_name: String,
}

fn default_user() -> String {
    "User".to_string()
}

pub async fn create_group_chat(
    State(state): State<AppState>,
    Path(group_id): Path<String>,
    Json(payload): Json<CreateGroupChatPayload>,
) -> ApiResult<Json<StoredChatDetail>> {
    let storage = state.storage.clone();
    let detail = tokio::task::spawn_blocking(move || {
        storage.create_group_chat(&group_id, &payload.user_name)
    })
    .await
    .map_err(internal_err)?
    .map_err(|e| api_err(StatusCode::NOT_FOUND, e.to_string()))?;
    Ok(Json(detail))
}

// -----------------------------------------------------------------------------
// M3-5: Token Counter, Memory/Summarize, Automatic Chat Backups
// -----------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct TokenCountPayload {
    pub text: String,
    #[serde(default)]
    pub tokenizer: TokenizerKind,
}

pub async fn count_tokens_api(
    Json(payload): Json<TokenCountPayload>,
) -> ApiResult<Json<TokenBreakdown>> {
    let breakdown =
        tokio::task::spawn_blocking(move || tokenize_with_slices(&payload.text, payload.tokenizer))
            .await
            .map_err(internal_err)?;
    Ok(Json(breakdown))
}

pub async fn get_chat_summary(
    State(state): State<AppState>,
    Path(chat_id): Path<String>,
) -> ApiResult<Json<ChatSummaryData>> {
    let storage = state.storage.clone();
    let data = tokio::task::spawn_blocking(move || storage.get_chat_summary(&chat_id))
        .await
        .map_err(internal_err)?
        .map_err(|e| api_err(StatusCode::NOT_FOUND, e.to_string()))?;
    Ok(Json(data))
}

pub async fn put_chat_summary(
    State(state): State<AppState>,
    Path(chat_id): Path<String>,
    Json(summary): Json<ChatSummaryData>,
) -> ApiResult<Json<ChatSummaryData>> {
    let storage = state.storage.clone();
    let saved = tokio::task::spawn_blocking(move || storage.set_chat_summary(&chat_id, summary))
        .await
        .map_err(internal_err)?
        .map_err(|e| api_err(StatusCode::NOT_FOUND, e.to_string()))?;
    Ok(Json(saved))
}

#[derive(Debug, Deserialize)]
pub struct SummarizeChatPayload {
    pub llm: LlmConnectionInput,
    #[serde(default)]
    pub prompt: Option<String>,
    #[serde(default = "default_summary_depth")]
    pub depth: u32,
}

fn default_summary_depth() -> u32 {
    2
}

pub async fn summarize_chat(
    State(state): State<AppState>,
    Path(chat_id): Path<String>,
    Json(payload): Json<SummarizeChatPayload>,
) -> ApiResult<Json<ChatSummaryData>> {
    let storage = state.storage.clone();
    let chat_id_read = chat_id.clone();
    let transcript = tokio::task::spawn_blocking(move || -> Result<String, String> {
        let chat = storage
            .get_chat(&chat_id_read)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "chat not found".to_string())?;
        let recent = chat
            .messages
            .iter()
            .filter(|m| !m.is_hidden)
            .rev()
            .take(40)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .map(|m| format!("{}: {}", m.name, m.content))
            .collect::<Vec<_>>()
            .join("\n\n");
        Ok(recent)
    })
    .await
    .map_err(internal_err)?
    .map_err(|m| api_err(StatusCode::NOT_FOUND, m))?;

    let instruction = payload.prompt.unwrap_or_else(|| {
        "Summarize the key plot events, relationships, current location, and unresolved goals of this roleplay conversation concisely in the same language as the conversation.".to_string()
    });

    let mut cfg = resolve_llm_config_public(&state, &payload.llm);
    cfg.max_tokens = Some(cfg.max_tokens.unwrap_or(512).min(1024));
    let wire = vec![
        PromptMessage {
            role: PromptRole::System,
            content: instruction,
            name: None,
            images: Vec::new(),
        },
        PromptMessage {
            role: PromptRole::User,
            content: transcript,
            name: None,
            images: Vec::new(),
        },
    ];

    let mut rx = stream_chat_completion(cfg, wire)
        .await
        .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
    let mut text = String::new();
    while let Some(chunk) = rx.recv().await {
        match chunk {
            Ok(LlmChunk::TextDelta(t)) => text.push_str(&t),
            Ok(LlmChunk::Done { .. }) => break,
            Ok(LlmChunk::ReasoningDelta(_))
            | Ok(LlmChunk::ToolCall(_))
            | Ok(LlmChunk::Logprobs(_)) => {}
            Err(err) => return Err(api_err(StatusCode::BAD_GATEWAY, err.to_string())),
        }
    }

    let summary = ChatSummaryData {
        text: text.trim().to_string(),
        depth: payload.depth,
        enabled: true,
    };
    let storage = state.storage.clone();
    let saved = tokio::task::spawn_blocking(move || storage.set_chat_summary(&chat_id, summary))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;
    Ok(Json(saved))
}

#[derive(Debug, Serialize)]
pub struct BackupFileEntry {
    pub filename: String,
    pub size: u64,
    pub modified_at: i64,
}

pub async fn list_backups(State(state): State<AppState>) -> ApiResult<Json<Vec<BackupFileEntry>>> {
    let dir = state.paths.backups_dir();
    let list = tokio::task::spawn_blocking(move || -> std::io::Result<Vec<BackupFileEntry>> {
        std::fs::create_dir_all(&dir)?;
        let mut out = Vec::new();
        for entry in std::fs::read_dir(&dir)? {
            let entry = entry?;
            let meta = entry.metadata()?;
            if meta.is_file() {
                let modified_at = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_secs() as i64)
                    .unwrap_or(0);
                out.push(BackupFileEntry {
                    filename: entry.file_name().to_string_lossy().into_owned(),
                    size: meta.len(),
                    modified_at,
                });
            }
        }
        out.sort_by_key(|a| std::cmp::Reverse(a.modified_at));
        Ok(out)
    })
    .await
    .map_err(internal_err)?
    .map_err(internal_err)?;
    Ok(Json(list))
}

#[derive(Debug, Deserialize)]
pub struct CreateBackupPayload {
    pub chat_id: String,
}

pub async fn create_chat_backup(
    State(state): State<AppState>,
    Json(payload): Json<CreateBackupPayload>,
) -> ApiResult<Json<BackupFileEntry>> {
    let storage = state.storage.clone();
    let dir = state.paths.backups_dir();
    let entry = tokio::task::spawn_blocking(move || -> Result<BackupFileEntry, String> {
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let parsed = storage
            .export_parsed_chat(&payload.chat_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "chat not found".to_string())?;
        let jsonl = export_chat_jsonl(&parsed).map_err(|e| e.to_string())?;
        let safe_name: String = parsed
            .header
            .character_name
            .chars()
            .map(|c| {
                if c.is_alphanumeric() || c == '-' || c == '_' {
                    c
                } else {
                    '_'
                }
            })
            .take(30)
            .collect();
        let stamp = chrono::Local::now().format("%Y%m%d_%H%M%S");
        let filename = format!(
            "backup_{}_{}.jsonl",
            if safe_name.is_empty() {
                "chat"
            } else {
                &safe_name
            },
            stamp
        );
        let full = dir.join(&filename);
        std::fs::write(&full, jsonl.as_bytes()).map_err(|e| e.to_string())?;
        Ok(BackupFileEntry {
            filename,
            size: jsonl.len() as u64,
            modified_at: chrono::Utc::now().timestamp(),
        })
    })
    .await
    .map_err(internal_err)?
    .map_err(|m| api_err(StatusCode::NOT_FOUND, m))?;
    Ok(Json(entry))
}

pub async fn restore_backup(
    State(state): State<AppState>,
    Path(filename): Path<String>,
) -> ApiResult<Json<StoredChatDetail>> {
    if filename.contains("..") || filename.contains('/') || filename.contains('\\') {
        return Err(api_err(StatusCode::BAD_REQUEST, "invalid backup filename"));
    }
    let full = state.paths.backups_dir().join(&filename);
    let storage = state.storage.clone();
    let detail = tokio::task::spawn_blocking(move || -> Result<StoredChatDetail, String> {
        let raw = std::fs::read_to_string(&full).map_err(|e| e.to_string())?;
        let parsed = parse_chat_jsonl(&raw).map_err(|e| e.to_string())?;
        let title = format!("Restored ({filename})");
        storage
            .import_parsed_chat(None, &title, &parsed)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(internal_err)?
    .map_err(|m| api_err(StatusCode::BAD_REQUEST, m))?;
    Ok(Json(detail))
}

pub async fn delete_backup(
    State(state): State<AppState>,
    Path(filename): Path<String>,
) -> ApiResult<Json<Value>> {
    if filename.contains("..") || filename.contains('/') || filename.contains('\\') {
        return Err(api_err(StatusCode::BAD_REQUEST, "invalid backup filename"));
    }
    let deleted = tokio::fs::remove_file(state.paths.backups_dir().join(&filename))
        .await
        .is_ok();
    Ok(Json(json!({ "deleted": deleted })))
}
