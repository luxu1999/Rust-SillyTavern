use axum::Json;
use axum::extract::{Query, Request, State};
use axum::middleware::Next;
use axum::response::{IntoResponse, Redirect, Response};
use http::{HeaderMap, HeaderValue, StatusCode, header};
use rand::RngCore;
use serde::Deserialize;
use serde_json::json;
use subtle::ConstantTimeEq;

use crate::AppState;

pub const SESSION_COOKIE_NAME: &str = "rst_session";
pub const SESSION_HEADER_NAME: &str = "x-rst-token";

/// Cryptographically random 256-bit hex session token scoped to one app launch.
#[derive(Debug, Clone)]
pub struct SessionToken(String);

impl SessionToken {
    pub fn from_raw(value: impl Into<String>) -> Self {
        Self(value.into())
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn matches(&self, candidate: &str) -> bool {
        let a = self.0.as_bytes();
        let b = candidate.as_bytes();
        if a.len() != b.len() {
            return false;
        }
        bool::from(a.ct_eq(b))
    }
}

/// Generates a fresh 256-bit (64 hex chars) random session token.
pub fn generate_session_token() -> SessionToken {
    let mut bytes = [0u8; 32];
    rand::rng().fill_bytes(&mut bytes);
    let mut hex = String::with_capacity(64);
    for byte in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{byte:02x}");
    }
    SessionToken(hex)
}

#[derive(Debug, Deserialize)]
pub struct BootstrapQuery {
    pub token: String,
    #[serde(default)]
    pub next: Option<String>,
}

/// `GET /__rst_auth?token=<token>` sets an `HttpOnly; SameSite=Strict` session cookie and redirects to `/`.
pub async fn bootstrap_session(
    State(state): State<AppState>,
    Query(query): Query<BootstrapQuery>,
) -> Response {
    if !state.session_token.matches(&query.token) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "invalid_session_token" })),
        )
            .into_response();
    }

    let target = query
        .next
        .filter(|path| path.starts_with('/') && !path.starts_with("//"))
        .unwrap_or_else(|| "/".to_string());

    let cookie_value = format!(
        "{}={}; HttpOnly; SameSite=Strict; Path=/",
        SESSION_COOKIE_NAME,
        state.session_token.as_str()
    );

    let mut response = Redirect::to(&target).into_response();
    if let Ok(header_val) = HeaderValue::from_str(&cookie_value) {
        response
            .headers_mut()
            .insert(header::SET_COOKIE, header_val);
    }
    response
}

fn is_allowed_origin(origin: &str, bound_origin: &str) -> bool {
    if origin == bound_origin {
        return true;
    }
    // Allow localhost Vite dev server & Tauri custom origins only on loopback.
    origin.starts_with("http://127.0.0.1:")
        || origin.starts_with("http://localhost:")
        || origin == "tauri://localhost"
        || origin == "http://tauri.localhost"
        || origin == "https://tauri.localhost"
}

fn extract_token(headers: &HeaderMap) -> Option<String> {
    if let Some(val) = headers
        .get(SESSION_HEADER_NAME)
        .and_then(|v| v.to_str().ok())
    {
        return Some(val.trim().to_string());
    }

    if let Some(auth) = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        && let Some(bearer) = auth.strip_prefix("Bearer ")
    {
        return Some(bearer.trim().to_string());
    }

    if let Some(cookie_hdr) = headers.get(header::COOKIE).and_then(|v| v.to_str().ok()) {
        for part in cookie_hdr.split(';') {
            let trimmed = part.trim();
            if let Some(val) = trimmed.strip_prefix(&format!("{SESSION_COOKIE_NAME}=")) {
                return Some(val.trim().to_string());
            }
        }
    }

    None
}

/// Middleware enforcing strict local Origin/Sec-Fetch-Site checks and valid session token.
pub async fn require_session_auth(
    State(state): State<AppState>,
    req: Request,
    next: Next,
) -> Response {
    let headers = req.headers();

    // 1. Block cross-site browser requests explicitly with 403 Forbidden.
    if let Some(origin) = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok())
        && !is_allowed_origin(origin, state.bound_origin.as_str())
    {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "forbidden_origin" })),
        )
            .into_response();
    }

    if let Some(fetch_site) = headers.get("sec-fetch-site").and_then(|v| v.to_str().ok())
        && fetch_site.eq_ignore_ascii_case("cross-site")
    {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "forbidden_cross_site" })),
        )
            .into_response();
    }

    // 2. Verify session token via header, Bearer auth, or HttpOnly cookie.
    match extract_token(headers) {
        Some(candidate) if state.session_token.matches(&candidate) => next.run(req).await,
        _ => (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "unauthorized" })),
        )
            .into_response(),
    }
}
