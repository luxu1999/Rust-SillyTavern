use std::collections::HashSet;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::sync::{Arc, Mutex};

use axum::extract::{DefaultBodyLimit, Query, State};
use axum::response::{Html, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::Utc;
use http::{HeaderValue, StatusCode, header};
use rand::Rng as _;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use subtle::ConstantTimeEq as _;
use tokio::net::TcpListener;
use tokio::sync::oneshot;

use rst_assets::{PersonaRecord, export_chat_jsonl, parse_chat_jsonl};
use rst_storage::{
    QuickReplySet, Storage, StoredCharacter, StoredGroup, StoredPreset, StoredRegexScript,
    StoredTheme, StoredWorldbook,
};

use crate::AppState;
use crate::routes::{ApiResult, api_err, internal_err};

// =============================================================================
// M5-4: Portable Cross-Device Sync Bundle (Secrets strictly excluded!)
// =============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncChatRecord {
    pub id: String,
    pub character_id: Option<String>,
    pub title: String,
    pub jsonl: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncBundle {
    pub version: String,
    pub exported_at: i64,
    pub device_os: String,
    #[serde(default)]
    pub characters: Vec<StoredCharacter>,
    #[serde(default)]
    pub worldbooks: Vec<StoredWorldbook>,
    #[serde(default)]
    pub presets: Vec<StoredPreset>,
    #[serde(default)]
    pub personas: Vec<PersonaRecord>,
    #[serde(default)]
    pub regex_scripts: Vec<StoredRegexScript>,
    #[serde(default)]
    pub themes: Vec<StoredTheme>,
    #[serde(default)]
    pub quick_replies: Vec<QuickReplySet>,
    #[serde(default)]
    pub groups: Vec<StoredGroup>,
    #[serde(default)]
    pub chats: Vec<SyncChatRecord>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SyncImportSummary {
    pub characters: usize,
    pub worldbooks: usize,
    pub presets: usize,
    pub personas: usize,
    pub regex_scripts: usize,
    pub themes: usize,
    pub quick_replies: usize,
    pub groups: usize,
    pub chats_imported: usize,
    pub chats_skipped: usize,
}

pub fn build_sync_bundle(storage: &Storage) -> Result<SyncBundle, String> {
    let char_summaries = storage.list_characters().map_err(|e| e.to_string())?;
    let mut characters = Vec::with_capacity(char_summaries.len());
    for s in char_summaries {
        if let Some(full) = storage.get_character(&s.id).map_err(|e| e.to_string())? {
            characters.push(full);
        }
    }

    let wb_summaries = storage.list_worldbooks().map_err(|e| e.to_string())?;
    let mut worldbooks = Vec::with_capacity(wb_summaries.len());
    for s in wb_summaries {
        if let Some(full) = storage.get_worldbook(&s.id).map_err(|e| e.to_string())? {
            worldbooks.push(full);
        }
    }

    let preset_summaries = storage.list_presets().map_err(|e| e.to_string())?;
    let mut presets = Vec::with_capacity(preset_summaries.len());
    for s in preset_summaries {
        if let Some(full) = storage.get_preset(&s.id).map_err(|e| e.to_string())? {
            presets.push(full);
        }
    }

    let personas = storage.list_personas().map_err(|e| e.to_string())?;
    let regex_scripts = storage.list_regex_scripts().map_err(|e| e.to_string())?;
    let themes = storage.list_themes().map_err(|e| e.to_string())?;
    let quick_replies = storage.list_quick_reply_sets().map_err(|e| e.to_string())?;
    let groups = storage.list_groups().map_err(|e| e.to_string())?;

    let chat_summaries = storage.list_chats(None).map_err(|e| e.to_string())?;
    let mut chats = Vec::with_capacity(chat_summaries.len());
    for cs in chat_summaries {
        if let Some(parsed) = storage
            .export_parsed_chat(&cs.id)
            .map_err(|e| e.to_string())?
            && let Ok(jsonl) = export_chat_jsonl(&parsed)
        {
            chats.push(SyncChatRecord {
                id: cs.id,
                character_id: cs.character_id,
                title: cs.title,
                jsonl,
            });
        }
    }

    Ok(SyncBundle {
        version: "rst-sync-v1".to_string(),
        exported_at: Utc::now().timestamp(),
        device_os: std::env::consts::OS.to_string(),
        characters,
        worldbooks,
        presets,
        personas,
        regex_scripts,
        themes,
        quick_replies,
        groups,
        chats,
    })
}

pub fn apply_sync_bundle(
    storage: &Storage,
    bundle: SyncBundle,
) -> Result<SyncImportSummary, String> {
    let mut summary = SyncImportSummary::default();

    for ch in bundle.characters {
        storage
            .upsert_character(Some(ch.id), &ch.card, &ch.avatar_file, Some(ch.is_favorite))
            .map_err(|e| e.to_string())?;
        summary.characters += 1;
    }

    for wb in bundle.worldbooks {
        storage
            .upsert_worldbook(Some(wb.id), &wb.name, &wb.worldbook)
            .map_err(|e| e.to_string())?;
        summary.worldbooks += 1;
    }

    for pr in bundle.presets {
        storage
            .upsert_preset(Some(pr.id), &pr.name, &pr.kind, &pr.preset)
            .map_err(|e| e.to_string())?;
        summary.presets += 1;
    }

    for persona in bundle.personas {
        storage.upsert_persona(persona).map_err(|e| e.to_string())?;
        summary.personas += 1;
    }

    for rx in bundle.regex_scripts {
        storage
            .upsert_regex_script(Some(rx.id), &rx.scope, Some(rx.sort_order), rx.script)
            .map_err(|e| e.to_string())?;
        summary.regex_scripts += 1;
    }

    for th in bundle.themes {
        storage
            .upsert_theme(Some(th.id), &th.name, &th.theme)
            .map_err(|e| e.to_string())?;
        summary.themes += 1;
    }

    for qr in bundle.quick_replies {
        storage
            .upsert_quick_reply_set(qr)
            .map_err(|e| e.to_string())?;
        summary.quick_replies += 1;
    }

    for g in bundle.groups {
        storage.upsert_group(g).map_err(|e| e.to_string())?;
        summary.groups += 1;
    }

    let existing_chat_titles: HashSet<String> = storage
        .list_chats(None)
        .unwrap_or_default()
        .into_iter()
        .map(|c| format!("{}:{}", c.title, c.message_count))
        .collect();

    for chat in bundle.chats {
        if let Ok(parsed) = parse_chat_jsonl(&chat.jsonl) {
            let sig = format!("{}:{}", chat.title, parsed.messages.len());
            if existing_chat_titles.contains(&sig) {
                summary.chats_skipped += 1;
                continue;
            }
            let valid_char_id = chat
                .character_id
                .filter(|cid| storage.get_character(cid).ok().flatten().is_some());
            storage
                .import_parsed_chat(valid_char_id, &chat.title, &parsed)
                .map_err(|e| e.to_string())?;
            summary.chats_imported += 1;
        }
    }

    Ok(summary)
}

// =============================================================================
// Opt-in LAN Wi-Fi Sync Server (0.0.0.0:<ephemeral> protected by 6-digit PIN)
// =============================================================================

pub struct ActiveLanSync {
    pub lan_ip: String,
    pub port: u16,
    pub pin: String,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

impl ActiveLanSync {
    pub fn stop(&mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
    }
}

impl Drop for ActiveLanSync {
    fn drop(&mut self) {
        self.stop();
    }
}

pub type LanSyncHandle = Arc<Mutex<Option<ActiveLanSync>>>;

#[derive(Debug, Clone, Serialize)]
pub struct LanSyncStatus {
    pub running: bool,
    pub lan_ip: Option<String>,
    pub port: Option<u16>,
    pub url: Option<String>,
    pub pin: Option<String>,
}

fn detect_lan_ipv4() -> String {
    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0")
        && sock.connect("8.8.8.8:80").is_ok()
        && let Ok(local) = sock.local_addr()
        && let IpAddr::V4(v4) = local.ip()
        && !v4.is_loopback()
    {
        return v4.to_string();
    }
    "127.0.0.1".to_string()
}

fn generate_pin_6() -> String {
    let mut rng = rand::rng();
    let n: u32 = rng.random_range(100_000..1_000_000);
    n.to_string()
}

#[derive(Clone)]
struct LanPeerState {
    storage: Storage,
    pin: String,
}

#[derive(Debug, Deserialize)]
struct PinQuery {
    #[serde(default)]
    pin: String,
}

fn verify_pin(expected: &str, provided: &str) -> bool {
    expected.len() == provided.len() && bool::from(expected.as_bytes().ct_eq(provided.as_bytes()))
}

async fn lan_portal_page() -> Html<&'static str> {
    Html(
        r#"<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Rust-SillyTavern 局域网互传同步</title>
<style>
  body { font-family: system-ui, sans-serif; background: #0f131d; color: #e5e9f4; margin: 0; padding: 20px; }
  .card { max-width: 480px; margin: 0 auto; background: #191f2e; border: 1px solid #2b354d; border-radius: 14px; padding: 20px; }
  h1 { font-size: 18px; margin-top: 0; color: #7aa2f7; }
  label { display: block; font-size: 13px; color: #94a3b8; margin-top: 14px; }
  input { width: 100%; box-sizing: border-box; margin-top: 6px; padding: 10px; border-radius: 8px; border: 1px solid #334155; background: #0b0e17; color: #fff; font-size: 15px; }
  button { width: 100%; margin-top: 12px; padding: 11px; border: 0; border-radius: 8px; background: #7aa2f7; color: #09101d; font-weight: 700; font-size: 14px; cursor: pointer; }
  button.secondary { background: #263147; color: #e5e9f4; }
  pre { font-size: 12px; color: #86efac; white-space: pre-wrap; margin-top: 12px; }
</style>
</head>
<body>
  <div class="card">
    <h1>Rust-SillyTavern 局域网 Wi-Fi 互传</h1>
    <p style="font-size:13px;color:#94a3b8;">支持 PC ↔ Android 手机一键互传角色卡、世界书、预设、主题、正则与聊天记录（不含 API 密钥）。</p>
    <label>6 位配对码 (PIN)</label>
    <input id="pin" placeholder="输入主机显示的 6 位 PIN" />
    <button onclick="downloadBundle()">下载本机同步包 (.json)</button>
    <label>或上传同步包推送到本机</label>
    <input id="file" type="file" accept=".json" />
    <button class="secondary" onclick="uploadBundle()">推送同步包到本机</button>
    <pre id="out"></pre>
  </div>
<script>
function downloadBundle() {
  const pin = document.getElementById('pin').value.trim();
  window.location.href = '/sync/bundle?pin=' + encodeURIComponent(pin);
}
async function uploadBundle() {
  const pin = document.getElementById('pin').value.trim();
  const f = document.getElementById('file').files[0];
  if (!f) { document.getElementById('out').textContent = '请先选择 .json 同步包'; return; }
  const text = await f.text();
  const res = await fetch('/sync/push?pin=' + encodeURIComponent(pin), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: text
  });
  document.getElementById('out').textContent = await res.text();
}
</script>
</body>
</html>"#,
    )
}

async fn lan_pull_bundle(
    State(peer): State<LanPeerState>,
    Query(q): Query<PinQuery>,
) -> ApiResult<Response> {
    if !verify_pin(&peer.pin, q.pin.trim()) {
        return Err(api_err(
            StatusCode::UNAUTHORIZED,
            "invalid 6-digit sync PIN",
        ));
    }
    let storage = peer.storage.clone();
    let bundle = tokio::task::spawn_blocking(move || build_sync_bundle(&storage))
        .await
        .map_err(internal_err)?
        .map_err(|m| api_err(StatusCode::INTERNAL_SERVER_ERROR, m))?;
    let body = serde_json::to_vec(&bundle).map_err(internal_err)?;
    let mut resp = Response::new(axum::body::Body::from(body));
    *resp.status_mut() = StatusCode::OK;
    resp.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    resp.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_static("attachment; filename=\"rust-sillytavern-sync.json\""),
    );
    Ok(resp)
}

async fn lan_push_bundle(
    State(peer): State<LanPeerState>,
    Query(q): Query<PinQuery>,
    Json(bundle): Json<SyncBundle>,
) -> ApiResult<Json<SyncImportSummary>> {
    if !verify_pin(&peer.pin, q.pin.trim()) {
        return Err(api_err(
            StatusCode::UNAUTHORIZED,
            "invalid 6-digit sync PIN",
        ));
    }
    let storage = peer.storage.clone();
    let summary = tokio::task::spawn_blocking(move || apply_sync_bundle(&storage, bundle))
        .await
        .map_err(internal_err)?
        .map_err(|m| api_err(StatusCode::BAD_REQUEST, m))?;
    Ok(Json(summary))
}

// =============================================================================
// Local Loopback API Handlers (`/api/sync/*`)
// =============================================================================

pub async fn export_sync_bundle_api(State(state): State<AppState>) -> ApiResult<Response> {
    let storage = state.storage.clone();
    let bundle = tokio::task::spawn_blocking(move || build_sync_bundle(&storage))
        .await
        .map_err(internal_err)?
        .map_err(|m| api_err(StatusCode::INTERNAL_SERVER_ERROR, m))?;
    let body = serde_json::to_vec_pretty(&bundle).map_err(internal_err)?;
    let mut resp = Response::new(axum::body::Body::from(body));
    *resp.status_mut() = StatusCode::OK;
    resp.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    resp.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_static("attachment; filename=\"rust-sillytavern-sync.json\""),
    );
    Ok(resp)
}

pub async fn import_sync_bundle_api(
    State(state): State<AppState>,
    Json(bundle): Json<SyncBundle>,
) -> ApiResult<Json<SyncImportSummary>> {
    let storage = state.storage.clone();
    let summary = tokio::task::spawn_blocking(move || apply_sync_bundle(&storage, bundle))
        .await
        .map_err(internal_err)?
        .map_err(|m| api_err(StatusCode::BAD_REQUEST, m))?;
    Ok(Json(summary))
}

pub async fn lan_sync_status(State(state): State<AppState>) -> ApiResult<Json<LanSyncStatus>> {
    let guard = state
        .lan_sync
        .lock()
        .map_err(|_| internal_err("lock poisoned"))?;
    let status = match guard.as_ref() {
        Some(active) => LanSyncStatus {
            running: true,
            lan_ip: Some(active.lan_ip.clone()),
            port: Some(active.port),
            url: Some(format!("http://{}:{}", active.lan_ip, active.port)),
            pin: Some(active.pin.clone()),
        },
        None => LanSyncStatus {
            running: false,
            lan_ip: None,
            port: None,
            url: None,
            pin: None,
        },
    };
    Ok(Json(status))
}

pub async fn start_lan_sync(State(state): State<AppState>) -> ApiResult<Json<LanSyncStatus>> {
    {
        let guard = state
            .lan_sync
            .lock()
            .map_err(|_| internal_err("lock poisoned"))?;
        if let Some(active) = guard.as_ref() {
            return Ok(Json(LanSyncStatus {
                running: true,
                lan_ip: Some(active.lan_ip.clone()),
                port: Some(active.port),
                url: Some(format!("http://{}:{}", active.lan_ip, active.port)),
                pin: Some(active.pin.clone()),
            }));
        }
    }

    let listener = TcpListener::bind(SocketAddr::new(IpAddr::V4(Ipv4Addr::UNSPECIFIED), 0))
        .await
        .map_err(internal_err)?;
    let port = listener.local_addr().map_err(internal_err)?.port();
    let lan_ip = detect_lan_ipv4();
    let pin = generate_pin_6();

    let peer_state = LanPeerState {
        storage: state.storage.clone(),
        pin: pin.clone(),
    };

    let router = Router::new()
        .route("/", get(lan_portal_page))
        .route("/sync/bundle", get(lan_pull_bundle))
        .route("/sync/push", post(lan_push_bundle))
        .layer(DefaultBodyLimit::max(64 * 1024 * 1024))
        .with_state(peer_state);

    let (tx, rx) = oneshot::channel::<()>();
    tokio::spawn(async move {
        let _ = axum::serve(listener, router)
            .with_graceful_shutdown(async move {
                let _ = rx.await;
            })
            .await;
    });

    let status = LanSyncStatus {
        running: true,
        lan_ip: Some(lan_ip.clone()),
        port: Some(port),
        url: Some(format!("http://{lan_ip}:{port}")),
        pin: Some(pin.clone()),
    };

    if let Ok(mut guard) = state.lan_sync.lock() {
        *guard = Some(ActiveLanSync {
            lan_ip,
            port,
            pin,
            shutdown_tx: Some(tx),
        });
    }

    Ok(Json(status))
}

pub async fn stop_lan_sync(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let mut stopped = false;
    if let Ok(mut guard) = state.lan_sync.lock()
        && let Some(mut active) = guard.take()
    {
        active.stop();
        stopped = true;
    }
    Ok(Json(json!({ "stopped": stopped })))
}

#[derive(Debug, Deserialize)]
pub struct PullRemotePayload {
    pub peer_url: String,
    pub pin: String,
}

pub async fn pull_from_remote_peer(
    State(state): State<AppState>,
    Json(payload): Json<PullRemotePayload>,
) -> ApiResult<Json<SyncImportSummary>> {
    let base = payload.peer_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err(api_err(StatusCode::BAD_REQUEST, "peer_url is required"));
    }
    let url = format!("{base}/sync/bundle?pin={}", payload.pin.trim());
    let resp = reqwest::Client::new()
        .get(&url)
        .send()
        .await
        .map_err(|e| api_err(StatusCode::BAD_GATEWAY, e.to_string()))?;
    if !resp.status().is_success() {
        return Err(api_err(
            StatusCode::BAD_GATEWAY,
            format!(
                "Peer HTTP {}: {}",
                resp.status(),
                resp.text().await.unwrap_or_default()
            ),
        ));
    }
    let bundle: SyncBundle = resp
        .json()
        .await
        .map_err(|e| api_err(StatusCode::BAD_GATEWAY, format!("invalid sync bundle: {e}")))?;

    let storage = state.storage.clone();
    let summary = tokio::task::spawn_blocking(move || apply_sync_bundle(&storage, bundle))
        .await
        .map_err(internal_err)?
        .map_err(|m| api_err(StatusCode::BAD_REQUEST, m))?;
    Ok(Json(summary))
}
