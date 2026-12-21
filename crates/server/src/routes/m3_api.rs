use std::time::Duration;

use axum::Json;
use axum::body::Body;
use axum::extract::{Multipart, Path, Query, State};
use axum::response::Response;
use futures_util::future::join_all;
use http::{HeaderValue, StatusCode, header};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use rst_assets::{export_chat_jsonl, parse_chat_jsonl};
use rst_llm::{LlmChunk, stream_chat_completion};
use rst_prompt::{PromptMessage, PromptRole, TokenBreakdown, TokenizerKind, tokenize_with_slices};
use rst_storage::{ChatSummaryData, StoredChatDetail, StoredChatSummary, StoredGroup};

use crate::AppState;
use crate::extensions::{
    BatchUpdateResult, ExtensionManifest, ExtensionUpdateFailure, ExtensionUpdateStatus,
    InstalledExtension, get_installed_extension, install_extension_from_zip,
    install_extension_from_zip_with_meta, list_installed_extensions, map_direct_st_script_path,
    remote_manifest_candidates, repo_zip_candidates, rewrite_legacy_st_imports_for_file,
    safe_ext_dir, serve_st_shim_module_with_needs, set_extension_enabled, uninstall_extension,
    version_is_newer,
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
    resp.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-store, no-cache, must-revalidate"),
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
        resp.headers_mut().insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-store, no-cache, must-revalidate"),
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
    resp.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-store, no-cache, must-revalidate"),
    );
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

async fn fetch_remote_commit_sha(client: &reqwest::Client, sha_url: &str) -> Option<String> {
    let resp = client
        .get(sha_url)
        .header("Accept", "application/vnd.github.sha")
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let text = resp.text().await.ok()?;
    let trimmed = text.trim();
    if trimmed.len() >= 7 && trimmed.len() <= 64 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        Some(trimmed.to_string())
    } else {
        None
    }
}

async fn check_single_extension_update(
    client: &reqwest::Client,
    ext: InstalledExtension,
) -> ExtensionUpdateStatus {
    let Some(source_url) = ext.source_url.clone().filter(|s| !s.trim().is_empty()) else {
        return ExtensionUpdateStatus {
            id: ext.id,
            display_name: ext.display_name,
            local_version: ext.version,
            remote_version: None,
            local_commit: ext.commit_sha,
            remote_commit: None,
            branch: ext.branch,
            source_url: None,
            has_update: false,
            can_update: false,
            status: "no_source".to_string(),
            error: None,
        };
    };

    let candidates = remote_manifest_candidates(&source_url, ext.branch.as_deref());
    if candidates.is_empty() {
        return ExtensionUpdateStatus {
            id: ext.id,
            display_name: ext.display_name,
            local_version: ext.version,
            remote_version: None,
            local_commit: ext.commit_sha,
            remote_commit: None,
            branch: ext.branch,
            source_url: Some(source_url),
            has_update: false,
            can_update: false,
            status: "no_source".to_string(),
            error: None,
        };
    }

    let mut last_err = "failed to fetch remote manifest.json".to_string();
    for (branch_opt, manifest_url, sha_api_opt) in candidates {
        let mut req = client.get(&manifest_url);
        if manifest_url.contains("api.github.com/repos/") && manifest_url.contains("/contents/") {
            req = req.header("Accept", "application/vnd.github.raw+json");
        }
        match req.send().await {
            Ok(resp) if resp.status().is_success() => {
                let raw = match resp.text().await {
                    Ok(t) => t,
                    Err(e) => {
                        last_err = e.to_string();
                        continue;
                    }
                };
                let remote_manifest: ExtensionManifest = match serde_json::from_str(&raw) {
                    Ok(m) => m,
                    Err(e) => {
                        last_err = format!("invalid remote manifest.json: {e}");
                        continue;
                    }
                };
                let remote_commit = match sha_api_opt {
                    Some(ref sha_url) => fetch_remote_commit_sha(client, sha_url).await,
                    None => None,
                };
                let remote_ver = remote_manifest.version.trim().to_string();
                let ver_newer = version_is_newer(&remote_ver, &ext.version);
                let commit_newer = match (&remote_commit, &ext.commit_sha) {
                    (Some(rc), Some(lc)) if !rc.is_empty() && !lc.is_empty() => rc != lc,
                    _ => false,
                };
                let has_update = ver_newer || commit_newer;

                return ExtensionUpdateStatus {
                    id: ext.id,
                    display_name: ext.display_name,
                    local_version: ext.version,
                    remote_version: if remote_ver.is_empty() {
                        None
                    } else {
                        Some(remote_ver)
                    },
                    local_commit: ext.commit_sha,
                    remote_commit,
                    branch: branch_opt.or(ext.branch),
                    source_url: Some(source_url),
                    has_update,
                    can_update: true,
                    status: if has_update {
                        "update_available".to_string()
                    } else {
                        "up_to_date".to_string()
                    },
                    error: None,
                };
            }
            Ok(resp) => {
                last_err = format!("HTTP {} from {}", resp.status().as_u16(), manifest_url);
            }
            Err(err) => {
                last_err = err.to_string();
            }
        }
    }

    ExtensionUpdateStatus {
        id: ext.id,
        display_name: ext.display_name,
        local_version: ext.version,
        remote_version: None,
        local_commit: ext.commit_sha,
        remote_commit: None,
        branch: ext.branch,
        source_url: Some(source_url),
        has_update: false,
        can_update: true,
        status: "error".to_string(),
        error: Some(last_err),
    }
}

async fn perform_extension_update_by_id(
    state: &AppState,
    client: &reqwest::Client,
    id: &str,
) -> Result<InstalledExtension, String> {
    let paths_read = state.paths.clone();
    let id_read = id.to_string();
    let existing =
        tokio::task::spawn_blocking(move || get_installed_extension(&paths_read, &id_read))
            .await
            .map_err(|e| e.to_string())??
            .ok_or_else(|| format!("extension '{id}' not found"))?;

    let source_url = existing
        .source_url
        .clone()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| {
            format!(
                "extension '{}' has no remote source URL",
                existing.display_name
            )
        })?;

    let candidates = repo_zip_candidates(&source_url, existing.branch.as_deref());
    let mut last_err = "no candidate download URLs".to_string();
    let mut downloaded: Option<(Option<String>, Vec<u8>)> = None;

    for (_hint, branch_opt, zip_url) in candidates {
        match client.get(&zip_url).send().await {
            Ok(resp) if resp.status().is_success() => {
                if let Ok(bytes) = resp.bytes().await {
                    downloaded = Some((branch_opt, bytes.to_vec()));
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

    let (resolved_branch, zip_bytes) = downloaded.ok_or(last_err)?;

    // Best-effort capture of remote commit SHA for GitHub repos so future checks detect untagged commits too
    let remote_sha = if let Some((_, _, Some(sha_url))) =
        remote_manifest_candidates(&source_url, resolved_branch.as_deref())
            .into_iter()
            .next()
    {
        fetch_remote_commit_sha(client, &sha_url).await
    } else {
        None
    };

    let paths_write = state.paths.clone();
    let id_write = existing.id.clone();
    let enabled = existing.enabled;
    tokio::task::spawn_blocking(move || {
        install_extension_from_zip_with_meta(
            &paths_write,
            &id_write,
            Some(source_url),
            resolved_branch,
            remote_sha,
            Some(enabled),
            &zip_bytes,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

pub async fn install_extension_url(
    State(state): State<AppState>,
    Json(payload): Json<InstallExtensionUrlPayload>,
) -> ApiResult<Json<InstalledExtension>> {
    let candidates = repo_zip_candidates(&payload.url, payload.branch.as_deref());
    let client =
        rst_llm::build_http_client(Some(Duration::from_secs(60)), Some("Rust-SillyTavern/0.1"))
            .map_err(internal_err)?;

    let mut last_err = "no candidate download URLs".to_string();
    let mut downloaded: Option<(String, Option<String>, Vec<u8>)> = None;

    for (hint, branch_opt, zip_url) in candidates {
        match client.get(&zip_url).send().await {
            Ok(resp) if resp.status().is_success() => {
                if let Ok(bytes) = resp.bytes().await {
                    downloaded = Some((hint, branch_opt, bytes.to_vec()));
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

    let (hint, resolved_branch, zip_bytes) =
        downloaded.ok_or_else(|| api_err(StatusCode::BAD_GATEWAY, last_err))?;
    let remote_sha = if let Some((_, _, Some(sha_url))) =
        remote_manifest_candidates(&payload.url, resolved_branch.as_deref())
            .into_iter()
            .next()
    {
        fetch_remote_commit_sha(&client, &sha_url).await
    } else {
        None
    };

    let paths = state.paths.clone();
    let source_url = Some(payload.url);

    let ext = tokio::task::spawn_blocking(move || {
        install_extension_from_zip_with_meta(
            &paths,
            &hint,
            source_url,
            resolved_branch,
            remote_sha,
            None,
            &zip_bytes,
        )
    })
    .await
    .map_err(internal_err)?
    .map_err(|m| api_err(StatusCode::BAD_REQUEST, m))?;

    Ok(Json(ext))
}

pub async fn check_extensions_updates(
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<ExtensionUpdateStatus>>> {
    let paths = state.paths.clone();
    let list = tokio::task::spawn_blocking(move || list_installed_extensions(&paths))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;

    let client =
        rst_llm::build_http_client(Some(Duration::from_secs(12)), Some("Rust-SillyTavern/0.1"))
            .map_err(internal_err)?;

    let checks = list
        .into_iter()
        .map(|ext| check_single_extension_update(&client, ext));
    let statuses = join_all(checks).await;
    Ok(Json(statuses))
}

pub async fn update_single_extension(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<InstalledExtension>> {
    let client =
        rst_llm::build_http_client(Some(Duration::from_secs(60)), Some("Rust-SillyTavern/0.1"))
            .map_err(internal_err)?;

    let updated = perform_extension_update_by_id(&state, &client, &id)
        .await
        .map_err(|m| api_err(StatusCode::BAD_GATEWAY, m))?;
    Ok(Json(updated))
}

#[derive(Debug, Default, Deserialize)]
pub struct BatchUpdatePayload {
    #[serde(default)]
    pub ids: Vec<String>,
}

pub async fn update_all_extensions(
    State(state): State<AppState>,
    payload: Option<Json<BatchUpdatePayload>>,
) -> ApiResult<Json<BatchUpdateResult>> {
    let requested_ids = payload.map(|p| p.0.ids).unwrap_or_default();
    let paths = state.paths.clone();
    let installed = tokio::task::spawn_blocking(move || list_installed_extensions(&paths))
        .await
        .map_err(internal_err)?
        .map_err(internal_err)?;

    let client =
        rst_llm::build_http_client(Some(Duration::from_secs(60)), Some("Rust-SillyTavern/0.1"))
            .map_err(internal_err)?;

    let mut target_ids: Vec<String> = Vec::new();
    let mut skipped: Vec<String> = Vec::new();

    if !requested_ids.is_empty() {
        target_ids = requested_ids;
    } else {
        // Check all installed extensions first and only update those with available updates
        let check_client =
            rst_llm::build_http_client(Some(Duration::from_secs(12)), Some("Rust-SillyTavern/0.1"))
                .map_err(internal_err)?;
        let statuses = join_all(
            installed
                .into_iter()
                .map(|ext| check_single_extension_update(&check_client, ext)),
        )
        .await;
        for st in statuses {
            if st.has_update && st.can_update {
                target_ids.push(st.id);
            } else {
                skipped.push(st.id);
            }
        }
    }

    let mut updated = Vec::new();
    let mut failed = Vec::new();
    for id in target_ids {
        match perform_extension_update_by_id(&state, &client, &id).await {
            Ok(ext) => updated.push(ext),
            Err(error) => failed.push(ExtensionUpdateFailure { id, error }),
        }
    }

    Ok(Json(BatchUpdateResult {
        updated,
        skipped,
        failed,
    }))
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
