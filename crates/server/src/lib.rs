//! In-process loopback Axum HTTP server with one-time session token protection,
//! SillyTavern-compatible API routing, and optional frontend static serving.
#![forbid(unsafe_code)]

pub mod auth;
pub mod error;
pub mod extensions;
pub mod routes;

use std::borrow::Cow;
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::Body;
use axum::extract::Path as AxumPath;
use axum::response::{IntoResponse, Response};
use http::{HeaderValue, StatusCode, header};
use tokio::net::TcpListener;
use tokio::sync::{oneshot, watch};
use tower_http::services::{ServeDir, ServeFile};
use tracing::info;

use rst_core::{AppPaths, SecretsStore};
use rst_storage::Storage;

pub use auth::{SessionToken, generate_session_token};
pub use error::{ServerError, ServerResult};

/// Embedded asset provider (used by Tauri `.exe`/`.apk` builds to serve `frontend/dist` from memory).
pub trait EmbeddedAssets: Send + Sync + 'static {
    fn get(&self, path: &str) -> Option<(Cow<'static, [u8]>, String)>;
}

/// Registry of in-flight LLM generations allowing immediate user cancellation via `/api/chat/abort`.
pub type ActiveGenerations = Arc<Mutex<HashMap<String, watch::Sender<bool>>>>;

/// Shared application state accessible from all Axum handlers.
#[derive(Clone)]
pub struct AppState {
    pub paths: AppPaths,
    pub storage: Storage,
    pub secrets: SecretsStore,
    pub active_generations: ActiveGenerations,
    pub lan_sync: routes::m5_sync::LanSyncHandle,
    pub app_update: routes::app_update::AppUpdateHandle,
    pub session_token: SessionToken,
    pub bound_origin: Arc<String>,
    pub version: &'static str,
}

/// Optional configuration for launching the embedded loopback server.
#[derive(Default)]
pub struct ServerConfig {
    /// Port to bind on `127.0.0.1` (`0` = OS ephemeral random port).
    pub port: u16,
    /// Optional built frontend `dist/` directory on disk to serve as SPA fallback.
    pub frontend_dist: Option<PathBuf>,
    /// Optional in-memory embedded frontend assets (takes precedence when `frontend_dist` is `None`).
    pub embedded_assets: Option<Arc<dyn EmbeddedAssets>>,
    /// Optional fixed session token (defaults to a freshly generated 256-bit token).
    pub session_token: Option<SessionToken>,
}

/// Running loopback server handle; dropping or calling `shutdown()` stops the server cleanly.
pub struct RunningServer {
    pub addr: SocketAddr,
    pub session_token: SessionToken,
    shutdown_tx: Option<oneshot::Sender<()>>,
    join_handle: Option<tokio::task::JoinHandle<()>>,
}

impl RunningServer {
    /// Returns `http://127.0.0.1:<port>`.
    pub fn base_url(&self) -> String {
        format!("http://127.0.0.1:{}", self.addr.port())
    }

    /// Returns the authenticated bootstrap URL that sets the `HttpOnly; SameSite=Strict` session cookie
    /// and redirects to `/`.
    pub fn bootstrap_url(&self) -> String {
        format!(
            "{}/__rst_auth?token={}",
            self.base_url(),
            self.session_token.as_str()
        )
    }

    /// Gracefully shuts down the loopback Axum server.
    pub async fn shutdown(mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
        if let Some(handle) = self.join_handle.take() {
            let _ = handle.await;
        }
    }
}

impl Drop for RunningServer {
    fn drop(&mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
    }
}

fn serve_embedded_path(assets: &dyn EmbeddedAssets, raw_path: &str) -> Response {
    let trimmed = raw_path.trim_start_matches('/');
    let lookup = if trimmed.is_empty() {
        "index.html"
    } else {
        trimmed
    };

    let found = assets.get(lookup).or_else(|| assets.get("index.html"));

    match found {
        Some((bytes, mime)) => {
            let mut resp = Response::new(Body::from(bytes.into_owned()));
            *resp.status_mut() = StatusCode::OK;
            if let Ok(val) = HeaderValue::from_str(&mime) {
                resp.headers_mut().insert(header::CONTENT_TYPE, val);
            }
            resp
        }
        None => (StatusCode::NOT_FOUND, "frontend asset not found").into_response(),
    }
}

async fn serve_compat_version() -> axum::Json<serde_json::Value> {
    axum::Json(serde_json::json!({
        "pkgVersion": "1.19.1",
        "gitBranch": "release",
        "gitRevision": "rust-sillytavern",
        "commitDate": "2026-12-20",
        "isLatest": true,
    }))
}

/// Builds the Axum router with auth middleware, `/api/*` endpoints, and optional SPA static fallback.
pub fn build_router(
    state: AppState,
    frontend_dist: Option<PathBuf>,
    embedded_assets: Option<Arc<dyn EmbeddedAssets>>,
) -> Router {
    let api_router = routes::api_router().layer(axum::middleware::from_fn_with_state(
        state.clone(),
        auth::require_session_auth,
    ));

    let mut router = Router::new()
        .route("/__rst_auth", axum::routing::get(auth::bootstrap_session))
        .route("/version", axum::routing::get(serve_compat_version))
        .route(
            "/lib.js",
            axum::routing::get(routes::m3_api::serve_root_lib_js),
        )
        .route(
            "/script.js",
            axum::routing::get(routes::m3_api::serve_root_script_js),
        )
        .route(
            "/compat/st-shim/{module}",
            axum::routing::get(routes::m3_api::serve_compat_module),
        )
        .route(
            "/scripts/extensions/third-party/{ext_id}/{*file}",
            axum::routing::get(routes::m3_api::serve_third_party_extension_file),
        )
        .route(
            "/scripts/{*module_path}",
            axum::routing::get(routes::m3_api::serve_direct_st_script),
        )
        .route(
            "/user/files/{filename}",
            axum::routing::get(routes::st_legacy_api::serve_user_file),
        )
        .nest("/api", api_router)
        .with_state(state);

    if let Some(dist_dir) = frontend_dist {
        let index_file = dist_dir.join("index.html");
        let serve_dir = ServeDir::new(dist_dir).not_found_service(ServeFile::new(index_file));
        router = router.fallback_service(serve_dir);
    } else if let Some(assets) = embedded_assets {
        let assets_root = Arc::clone(&assets);
        let assets_any = Arc::clone(&assets);
        router = router
            .route(
                "/",
                axum::routing::get(move || {
                    let a = Arc::clone(&assets_root);
                    async move { serve_embedded_path(a.as_ref(), "index.html") }
                }),
            )
            .route(
                "/{*path}",
                axum::routing::get(move |AxumPath(path): AxumPath<String>| {
                    let a = Arc::clone(&assets_any);
                    async move { serve_embedded_path(a.as_ref(), &path) }
                }),
            );
    }

    router
}

/// Spawns the loopback Axum server bound strictly to `127.0.0.1`.
pub async fn spawn_loopback(
    paths: AppPaths,
    storage: Storage,
    config: ServerConfig,
) -> ServerResult<RunningServer> {
    let bind_addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), config.port);
    let listener = TcpListener::bind(bind_addr)
        .await
        .map_err(ServerError::Bind)?;
    let addr = listener.local_addr().map_err(ServerError::Bind)?;

    let session_token = config.session_token.unwrap_or_else(generate_session_token);
    let bound_origin = Arc::new(format!("http://127.0.0.1:{}", addr.port()));
    let secrets = SecretsStore::open(&paths).map_err(ServerError::Core)?;

    let state = AppState {
        paths,
        storage,
        secrets,
        active_generations: Arc::new(Mutex::new(HashMap::new())),
        lan_sync: Arc::new(Mutex::new(None)),
        app_update: routes::app_update::new_app_update_handle(),
        session_token: session_token.clone(),
        bound_origin,
        version: env!("CARGO_PKG_VERSION"),
    };

    let app = build_router(state, config.frontend_dist, config.embedded_assets);
    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();

    info!(addr = %addr, "Loopback HTTP server listening");

    let join_handle = tokio::spawn(async move {
        let server = axum::serve(listener, app).with_graceful_shutdown(async move {
            let _ = shutdown_rx.await;
        });
        if let Err(err) = server.await {
            tracing::error!(error = %err, "Loopback HTTP server terminated with error");
        }
    });

    Ok(RunningServer {
        addr,
        session_token,
        shutdown_tx: Some(shutdown_tx),
        join_handle: Some(join_handle),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use http::{Request, StatusCode, header};
    use tower::ServiceExt;

    fn test_app() -> (Router, SessionToken, String) {
        let base = std::env::temp_dir().join(format!("rst_srv_test_{}", uuid::Uuid::new_v4()));
        let paths = AppPaths::new(&base);
        let storage = Storage::open_in_memory().expect("in-memory storage");
        let secrets = SecretsStore::open(&paths).expect("secrets");
        let token = generate_session_token();
        let origin = "http://127.0.0.1:43210".to_string();
        let state = AppState {
            paths,
            storage,
            secrets,
            active_generations: Arc::new(Mutex::new(HashMap::new())),
            lan_sync: Arc::new(Mutex::new(None)),
            app_update: routes::app_update::new_app_update_handle(),
            session_token: token.clone(),
            bound_origin: Arc::new(origin.clone()),
            version: "0.1.0-test",
        };
        (build_router(state, None, None), token, origin)
    }

    #[tokio::test]
    async fn health_rejects_missing_token_with_401() {
        let (app, _token, _origin) = test_app();
        let resp = app
            .oneshot(
                Request::builder()
                    .uri("/api/health")
                    .body(Body::empty())
                    .expect("request"),
            )
            .await
            .expect("response");
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn health_rejects_foreign_origin_with_403() {
        let (app, token, _origin) = test_app();
        let resp = app
            .oneshot(
                Request::builder()
                    .uri("/api/health")
                    .header("x-rst-token", token.as_str())
                    .header(header::ORIGIN, "https://evil.example.com")
                    .body(Body::empty())
                    .expect("request"),
            )
            .await
            .expect("response");
        assert_eq!(resp.status(), StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn health_accepts_valid_header_token() {
        let (app, token, origin) = test_app();
        let resp = app
            .oneshot(
                Request::builder()
                    .uri("/api/health")
                    .header("x-rst-token", token.as_str())
                    .header(header::ORIGIN, origin)
                    .body(Body::empty())
                    .expect("request"),
            )
            .await
            .expect("response");
        assert_eq!(resp.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn bootstrap_sets_httponly_cookie_and_allows_api_calls() {
        let (app, token, _origin) = test_app();

        // 1. Call /__rst_auth?token=<valid>
        let boot_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!("/__rst_auth?token={}", token.as_str()))
                    .body(Body::empty())
                    .expect("request"),
            )
            .await
            .expect("response");
        assert_eq!(boot_resp.status(), StatusCode::SEE_OTHER);
        let set_cookie = boot_resp
            .headers()
            .get(header::SET_COOKIE)
            .expect("Set-Cookie header")
            .to_str()
            .expect("utf8 cookie");
        assert!(set_cookie.contains("HttpOnly"));
        assert!(set_cookie.contains("SameSite=Strict"));
        let cookie_pair = set_cookie.split(';').next().expect("cookie pair");

        // 2. Subsequent /api/health call using that cookie succeeds
        let api_resp = app
            .oneshot(
                Request::builder()
                    .uri("/api/health")
                    .header(header::COOKIE, cookie_pair)
                    .body(Body::empty())
                    .expect("request"),
            )
            .await
            .expect("response");
        assert_eq!(api_resp.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn spawn_loopback_binds_ephemeral_port_and_responds() {
        let base = std::env::temp_dir().join(format!("rst_live_srv_{}", uuid::Uuid::new_v4()));
        let paths = AppPaths::new(&base);
        let storage = Storage::open(&paths).expect("storage");
        let server = spawn_loopback(paths, storage, ServerConfig::default())
            .await
            .expect("server should start");

        assert!(server.addr.port() > 0);
        let client = reqwest::Client::new();

        // Unauthenticated -> 401
        let unauth = client
            .get(format!("{}/api/health", server.base_url()))
            .send()
            .await
            .expect("unauth request");
        assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);

        // Authenticated -> 200
        let ok = client
            .get(format!("{}/api/health", server.base_url()))
            .header("x-rst-token", server.session_token.as_str())
            .send()
            .await
            .expect("auth request");
        assert_eq!(ok.status(), StatusCode::OK);

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&base);
    }

    struct DummyAssets;
    impl EmbeddedAssets for DummyAssets {
        fn get(&self, path: &str) -> Option<(Cow<'static, [u8]>, String)> {
            match path {
                "index.html" => Some((
                    Cow::Borrowed(b"<!doctype html><html><body>OK</body></html>"),
                    "text/html".to_string(),
                )),
                "assets/app.js" => Some((
                    Cow::Borrowed(b"console.log('ok');"),
                    "text/javascript".to_string(),
                )),
                _ => None,
            }
        }
    }

    #[tokio::test]
    async fn embedded_assets_serve_root_asset_and_spa_fallback() {
        let base = std::env::temp_dir().join(format!("rst_embed_test_{}", uuid::Uuid::new_v4()));
        let paths = AppPaths::new(&base);
        let storage = Storage::open_in_memory().expect("storage");
        let secrets = SecretsStore::open(&paths).expect("secrets");
        let state = AppState {
            paths,
            storage,
            secrets,
            active_generations: Arc::new(Mutex::new(HashMap::new())),
            lan_sync: Arc::new(Mutex::new(None)),
            app_update: routes::app_update::new_app_update_handle(),
            session_token: generate_session_token(),
            bound_origin: Arc::new("http://127.0.0.1:43210".to_string()),
            version: "0.1.0-test",
        };
        let app = build_router(state, None, Some(Arc::new(DummyAssets)));

        let root_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/")
                    .body(Body::empty())
                    .expect("req"),
            )
            .await
            .expect("resp");
        assert_eq!(root_resp.status(), StatusCode::OK);
        assert_eq!(
            root_resp
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()),
            Some("text/html")
        );

        let js_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/assets/app.js")
                    .body(Body::empty())
                    .expect("req"),
            )
            .await
            .expect("resp");
        assert_eq!(js_resp.status(), StatusCode::OK);
        assert_eq!(
            js_resp
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()),
            Some("text/javascript")
        );

        let spa_resp = app
            .oneshot(
                Request::builder()
                    .uri("/some/client/route")
                    .body(Body::empty())
                    .expect("req"),
            )
            .await
            .expect("resp");
        assert_eq!(spa_resp.status(), StatusCode::OK);
        assert_eq!(
            spa_resp
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()),
            Some("text/html")
        );
    }
}
