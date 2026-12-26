//! In-app GitHub self-update checker, streaming downloader, SHA-256 verifier,
//! Windows portable `.exe` self-replacer, and Android `.apk` installer staging.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::Json;
use axum::extract::State;
use chrono::Utc;
use http::StatusCode;
use regex::Regex;
use serde::{Deserialize, Serialize};
use tokio::io::AsyncWriteExt;
use tracing::{info, warn};

use crate::AppState;
use crate::extensions::version_is_newer;
use crate::routes::{ApiResult, api_err, internal_err};

const GITHUB_OWNER: &str = "luxu1999";
const GITHUB_REPO: &str = "Rust-SillyTavern";
const GITHUB_BRANCH: &str = "main";
const GITHUB_REPO_URL: &str = "https://github.com/luxu1999/Rust-SillyTavern";

#[derive(Debug, Clone, Serialize, Default)]
pub struct AppUpdateProgress {
    /// `idle` | `downloading` | `verifying` | `ready` | `applying` | `error`
    pub phase: String,
    pub target_version: Option<String>,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: Option<u8>,
    pub downloaded_path: Option<String>,
    pub message: String,
    pub error: Option<String>,
    pub updated_at: i64,
}

impl AppUpdateProgress {
    pub fn idle() -> Self {
        Self {
            phase: "idle".to_string(),
            target_version: None,
            downloaded_bytes: 0,
            total_bytes: None,
            percent: None,
            downloaded_path: None,
            message: String::new(),
            error: None,
            updated_at: Utc::now().timestamp(),
        }
    }
}

pub type AppUpdateHandle = Arc<Mutex<AppUpdateProgress>>;

pub fn new_app_update_handle() -> AppUpdateHandle {
    Arc::new(Mutex::new(AppUpdateProgress::idle()))
}

#[derive(Debug, Clone, Serialize)]
pub struct AppUpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub platform: &'static str,
    pub binary_name: &'static str,
    pub has_update: bool,
    pub release_date: Option<String>,
    pub release_notes: String,
    pub expected_sha256: Option<String>,
    pub download_url: String,
    pub repo_url: &'static str,
    pub checked_at: i64,
    pub source: String,
}

#[derive(Debug, Deserialize)]
pub struct StartAppUpdatePayload {
    pub target_version: String,
    #[serde(default)]
    pub expected_sha256: Option<String>,
    #[serde(default)]
    pub download_url: Option<String>,
}

fn current_platform_info() -> (&'static str, &'static str, &'static str) {
    #[cfg(target_os = "windows")]
    {
        (
            "windows",
            "Rust-SillyTavern-Setup.exe",
            "dist-win/Rust-SillyTavern-Setup.exe",
        )
    }
    #[cfg(target_os = "android")]
    {
        (
            "android",
            "Rust-SillyTavern-arm64.apk",
            "dist-android/Rust-SillyTavern-arm64.apk",
        )
    }
    #[cfg(not(any(target_os = "windows", target_os = "android")))]
    {
        (
            "other",
            "Rust-SillyTavern-Setup.exe",
            "dist-win/Rust-SillyTavern-Setup.exe",
        )
    }
}

/// Pure-Rust, zero-dependency, `#![forbid(unsafe_code)]` FIPS 180-4 SHA-256 streaming hasher.
struct Sha256Hasher {
    state: [u32; 8],
    buf: [u8; 64],
    buf_len: usize,
    total_bits: u64,
}

impl Sha256Hasher {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];

    fn new() -> Self {
        Self {
            state: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
                0x1f83d9ab, 0x5be0cd19,
            ],
            buf: [0u8; 64],
            buf_len: 0,
            total_bits: 0,
        }
    }

    fn compress(&mut self, block: &[u8; 64]) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            let j = i * 4;
            w[i] = u32::from_be_bytes([block[j], block[j + 1], block[j + 2], block[j + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = self.state;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = h
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(Self::K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        self.state[0] = self.state[0].wrapping_add(a);
        self.state[1] = self.state[1].wrapping_add(b);
        self.state[2] = self.state[2].wrapping_add(c);
        self.state[3] = self.state[3].wrapping_add(d);
        self.state[4] = self.state[4].wrapping_add(e);
        self.state[5] = self.state[5].wrapping_add(f);
        self.state[6] = self.state[6].wrapping_add(g);
        self.state[7] = self.state[7].wrapping_add(h);
    }

    fn update(&mut self, data: &[u8]) {
        self.total_bits = self.total_bits.wrapping_add((data.len() as u64) * 8);
        let mut offset = 0;
        if self.buf_len > 0 {
            let need = 64 - self.buf_len;
            let take = need.min(data.len());
            self.buf[self.buf_len..self.buf_len + take].copy_from_slice(&data[..take]);
            self.buf_len += take;
            offset += take;
            if self.buf_len == 64 {
                let block = self.buf;
                self.compress(&block);
                self.buf_len = 0;
            }
        }
        while offset + 64 <= data.len() {
            let mut block = [0u8; 64];
            block.copy_from_slice(&data[offset..offset + 64]);
            self.compress(&block);
            offset += 64;
        }
        if offset < data.len() {
            let rem = data.len() - offset;
            self.buf[..rem].copy_from_slice(&data[offset..]);
            self.buf_len = rem;
        }
    }

    fn finalize_hex(mut self) -> String {
        let total_bits = self.total_bits;
        self.buf[self.buf_len] = 0x80;
        self.buf_len += 1;
        if self.buf_len > 56 {
            for b in &mut self.buf[self.buf_len..64] {
                *b = 0;
            }
            let block = self.buf;
            self.compress(&block);
            self.buf_len = 0;
        }
        for b in &mut self.buf[self.buf_len..56] {
            *b = 0;
        }
        self.buf[56..64].copy_from_slice(&total_bits.to_be_bytes());
        let block = self.buf;
        self.compress(&block);

        let mut out = String::with_capacity(64);
        for word in self.state {
            use std::fmt::Write as _;
            let _ = write!(&mut out, "{word:08x}");
        }
        out
    }
}

#[derive(Debug, Default)]
struct ParsedChangelogSection {
    release_date: Option<String>,
    notes: String,
    expected_sha256: Option<String>,
}

/// Extracts release date, human-readable notes, and the expected SHA-256 for the target binary
/// from `CHANGELOG.md`'s matching `## [vX.Y.Z]` section (or top section if version matches).
fn parse_changelog_release(
    changelog_md: &str,
    target_version: &str,
    binary_rel_path: &str,
) -> ParsedChangelogSection {
    let clean_ver = target_version.trim().trim_start_matches(['v', 'V']);
    let header_re =
        Regex::new(r"(?m)^##\s+\[?v?([0-9]+\.[0-9]+\.[0-9]+)\]?(?:\s*[-—]\s*([0-9]{4}-[0-9]{2}-[0-9]{2}))?")
            .ok();
    let Some(re) = header_re else {
        return ParsedChangelogSection::default();
    };

    let matches: Vec<_> = re.captures_iter(changelog_md).collect();
    let mut section_slice: Option<(&str, Option<String>)> = None;

    for (idx, cap) in matches.iter().enumerate() {
        let ver = cap.get(1).map(|m| m.as_str()).unwrap_or("");
        if ver == clean_ver || (idx == 0 && section_slice.is_none()) {
            let full = cap.get(0).expect("full match");
            let start = full.end();
            let end = matches
                .get(idx + 1)
                .and_then(|next| next.get(0))
                .map(|m| m.start())
                .unwrap_or(changelog_md.len());
            let date = cap.get(2).map(|m| m.as_str().to_string());
            section_slice = Some((&changelog_md[start..end], date));
            if ver == clean_ver {
                break;
            }
        }
    }

    let Some((raw_section, release_date)) = section_slice else {
        return ParsedChangelogSection::default();
    };

    // Extract SHA-256 matching our binary filename / path from the release table
    let mut expected_sha256: Option<String> = None;
    let bin_file = binary_rel_path.rsplit('/').next().unwrap_or(binary_rel_path);
    let sha_re = Regex::new(r"`([0-9a-fA-F]{64})`").ok();
    if let Some(sre) = sha_re {
        for line in raw_section.lines() {
            if line.contains(bin_file)
                && let Some(c) = sre.captures(line)
                && let Some(hex) = c.get(1)
            {
                expected_sha256 = Some(hex.as_str().to_ascii_lowercase());
                break;
            }
        }
    }

    // Build clean concise release notes (strip binary download table & trailing `---`)
    let mut note_lines: Vec<String> = Vec::new();
    let mut in_table_section = false;
    for line in raw_section.lines() {
        let trimmed = line.trim();
        if trimmed == "---" {
            break;
        }
        if trimmed.starts_with("### ") && trimmed.contains("安装包") {
            in_table_section = true;
            continue;
        }
        if in_table_section {
            if trimmed.starts_with("### ") {
                in_table_section = false;
            } else {
                continue;
            }
        }
        if !trimmed.is_empty() || !note_lines.is_empty() {
            note_lines.push(line.to_string());
        }
    }
    let notes = note_lines.join("\n").trim().to_string();

    ParsedChangelogSection {
        release_date,
        notes,
        expected_sha256,
    }
}

async fn fetch_text_with_fallbacks(
    client: &reqwest::Client,
    urls: &[(&str, String)],
) -> Result<(String, String), String> {
    let mut last_err = "no candidate URLs".to_string();
    for (source, url) in urls {
        match client.get(url).send().await {
            Ok(resp) if resp.status().is_success() => match resp.text().await {
                Ok(text) if !text.trim().is_empty() => return Ok(((*source).to_string(), text)),
                Ok(_) => last_err = format!("empty response from {source}"),
                Err(e) => last_err = e.to_string(),
            },
            Ok(resp) => {
                last_err = format!("HTTP {} from {source}", resp.status().as_u16());
            }
            Err(e) => {
                last_err = format!("{source}: {e}");
            }
        }
    }
    Err(last_err)
}

fn parse_version_from_tauri_conf(raw: &str) -> Option<String> {
    let val: serde_json::Value = serde_json::from_str(raw).ok()?;
    let ver = val.get("version")?.as_str()?.trim();
    if ver.is_empty() {
        None
    } else {
        Some(ver.trim_start_matches(['v', 'V']).to_string())
    }
}

fn parse_latest_version_from_github_tags(raw: &str) -> Option<String> {
    let arr: Vec<serde_json::Value> = serde_json::from_str(raw).ok()?;
    let mut best: Option<String> = None;
    for item in arr {
        let Some(name) = item.get("name").and_then(|v| v.as_str()) else {
            continue;
        };
        let clean = name.trim().trim_start_matches(['v', 'V']);
        if clean.split('.').count() < 2 {
            continue;
        }
        if best
            .as_ref()
            .is_none_or(|cur| version_is_newer(clean, cur))
        {
            best = Some(clean.to_string());
        }
    }
    best
}

pub async fn check_app_update(
    State(state): State<AppState>,
) -> ApiResult<Json<AppUpdateCheckResult>> {
    let client = rst_llm::build_http_client(
        Some(Duration::from_secs(15)),
        Some("Rust-SillyTavern-Updater/1.0"),
    )
    .map_err(internal_err)?;

    let (platform, binary_name, binary_rel_path) = current_platform_info();

    // 1. Fetch latest version from GitHub `src-tauri/tauri.conf.json` (zero API rate-limit!)
    //    with jsDelivr CDN and GitHub Tags API fallbacks.
    let conf_urls = vec![
        (
            "raw.githubusercontent.com",
            format!(
                "https://raw.githubusercontent.com/{GITHUB_OWNER}/{GITHUB_REPO}/{GITHUB_BRANCH}/src-tauri/tauri.conf.json"
            ),
        ),
        (
            "cdn.jsdelivr.net",
            format!(
                "https://cdn.jsdelivr.net/gh/{GITHUB_OWNER}/{GITHUB_REPO}@{GITHUB_BRANCH}/src-tauri/tauri.conf.json"
            ),
        ),
    ];

    let (source, latest_version) = match fetch_text_with_fallbacks(&client, &conf_urls).await {
        Ok((src, text)) => match parse_version_from_tauri_conf(&text) {
            Some(v) => (src, v),
            None => {
                // Fallback to GitHub Tags API
                let tags_url = vec![(
                    "api.github.com",
                    format!(
                        "https://api.github.com/repos/{GITHUB_OWNER}/{GITHUB_REPO}/tags?per_page=10"
                    ),
                )];
                let (tag_src, tag_body) = fetch_text_with_fallbacks(&client, &tags_url)
                    .await
                    .map_err(|e| api_err(StatusCode::BAD_GATEWAY, format!("检查更新失败：{e}")))?;
                let v = parse_latest_version_from_github_tags(&tag_body).ok_or_else(|| {
                    api_err(StatusCode::BAD_GATEWAY, "无法解析远端版本号")
                })?;
                (tag_src, v)
            }
        },
        Err(first_err) => {
            let tags_url = vec![(
                "api.github.com",
                format!(
                    "https://api.github.com/repos/{GITHUB_OWNER}/{GITHUB_REPO}/tags?per_page=10"
                ),
            )];
            let (tag_src, tag_body) = fetch_text_with_fallbacks(&client, &tags_url)
                .await
                .map_err(|e| {
                    api_err(
                        StatusCode::BAD_GATEWAY,
                        format!("连接 GitHub 检查更新失败：{first_err} / {e}"),
                    )
                })?;
            let v = parse_latest_version_from_github_tags(&tag_body)
                .ok_or_else(|| api_err(StatusCode::BAD_GATEWAY, "无法解析 GitHub 标签版本号"))?;
            (tag_src, v)
        }
    };

    let current_version = state.version.trim_start_matches(['v', 'V']).to_string();
    let has_update = version_is_newer(&latest_version, &current_version);

    // 2. Best-effort fetch CHANGELOG.md for release notes & official SHA-256 verification digest
    let changelog_urls = vec![
        (
            "raw.githubusercontent.com",
            format!(
                "https://raw.githubusercontent.com/{GITHUB_OWNER}/{GITHUB_REPO}/{GITHUB_BRANCH}/CHANGELOG.md"
            ),
        ),
        (
            "cdn.jsdelivr.net",
            format!(
                "https://cdn.jsdelivr.net/gh/{GITHUB_OWNER}/{GITHUB_REPO}@{GITHUB_BRANCH}/CHANGELOG.md"
            ),
        ),
    ];
    let parsed_log = match fetch_text_with_fallbacks(&client, &changelog_urls).await {
        Ok((_, md)) => parse_changelog_release(&md, &latest_version, binary_rel_path),
        Err(_) => ParsedChangelogSection::default(),
    };

    let download_url = format!(
        "https://github.com/{GITHUB_OWNER}/{GITHUB_REPO}/releases/latest/download/{binary_name}"
    );

    Ok(Json(AppUpdateCheckResult {
        current_version,
        latest_version,
        platform,
        binary_name,
        has_update,
        release_date: parsed_log.release_date,
        release_notes: parsed_log.notes,
        expected_sha256: parsed_log.expected_sha256,
        download_url,
        repo_url: GITHUB_REPO_URL,
        checked_at: Utc::now().timestamp(),
        source,
    }))
}

pub async fn get_app_update_status(
    State(state): State<AppState>,
) -> ApiResult<Json<AppUpdateProgress>> {
    let snap = state
        .app_update
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| AppUpdateProgress::idle());
    Ok(Json(snap))
}

fn update_progress(handle: &AppUpdateHandle, f: impl FnOnce(&mut AppUpdateProgress)) {
    if let Ok(mut guard) = handle.lock() {
        f(&mut guard);
        guard.updated_at = Utc::now().timestamp();
    }
}

#[cfg(target_os = "windows")]
fn spawn_windows_self_replace(
    downloaded_exe: &std::path::Path,
    updates_dir: &std::path::Path,
) -> Result<bool, String> {
    use std::os::windows::process::CommandExt;

    let current_exe = std::env::current_exe().map_err(|e| format!("无法获取当前程序路径: {e}"))?;
    let exe_str = current_exe.to_string_lossy();
    // Safety guard: never overwrite `target\debug\` during developer `cargo run`
    if exe_str.to_ascii_lowercase().contains("\\target\\debug\\") {
        return Ok(false);
    }

    let pid = std::process::id();
    let script_path = updates_dir.join("apply-update.cmd");
    let src = downloaded_exe.to_string_lossy();
    let is_installer = downloaded_exe
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n.to_ascii_lowercase().contains("setup"));

    let script = if is_installer {
        // Standard NSIS installer wizard: wait for our PID to exit cleanly, then launch Setup wizard
        format!(
            "@echo off\r\n\
             chcp 65001 >nul\r\n\
             set \"PID={pid}\"\r\n\
             set \"INSTALLER={src}\"\r\n\
             for /L %%i in (1,1,30) do (\r\n\
               tasklist /FI \"PID eq %PID%\" 2>nul | find \"%PID%\" >nul\r\n\
               if errorlevel 1 goto :launch\r\n\
               ping 127.0.0.1 -n 2 >nul\r\n\
             )\r\n\
             :launch\r\n\
             start \"\" \"%INSTALLER%\"\r\n\
             del /F /Q \"%~f0\" >nul 2>&1\r\n"
        )
    } else {
        // Legacy portable `.exe` in-place replacement
        let dst = current_exe.to_string_lossy();
        let bak = format!("{dst}.old.bak");
        format!(
            "@echo off\r\n\
             chcp 65001 >nul\r\n\
             set \"PID={pid}\"\r\n\
             set \"SRC={src}\"\r\n\
             set \"DST={dst}\"\r\n\
             set \"BAK={bak}\"\r\n\
             for /L %%i in (1,1,30) do (\r\n\
               tasklist /FI \"PID eq %PID%\" 2>nul | find \"%PID%\" >nul\r\n\
               if errorlevel 1 goto :apply\r\n\
               ping 127.0.0.1 -n 2 >nul\r\n\
             )\r\n\
             :apply\r\n\
             if exist \"%BAK%\" del /F /Q \"%BAK%\" >nul 2>&1\r\n\
             move /Y \"%DST%\" \"%BAK%\" >nul 2>&1\r\n\
             copy /Y \"%SRC%\" \"%DST%\" >nul 2>&1\r\n\
             if errorlevel 1 (\r\n\
               if exist \"%BAK%\" move /Y \"%BAK%\" \"%DST%\" >nul 2>&1\r\n\
               exit /b 1\r\n\
             )\r\n\
             del /F /Q \"%BAK%\" >nul 2>&1\r\n\
             start \"\" \"%DST%\"\r\n\
             del /F /Q \"%~f0\" >nul 2>&1\r\n"
        )
    };

    std::fs::write(&script_path, script).map_err(|e| format!("无法写入更新脚本: {e}"))?;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    std::process::Command::new("cmd")
        .args(["/C", &script_path.to_string_lossy()])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("无法启动更新程序: {e}"))?;

    Ok(true)
}

pub async fn start_app_update_install(
    State(state): State<AppState>,
    Json(payload): Json<StartAppUpdatePayload>,
) -> ApiResult<Json<AppUpdateProgress>> {
    // Reject concurrent downloads
    {
        let guard = state.app_update.lock().map_err(internal_err)?;
        if guard.phase == "downloading" || guard.phase == "verifying" || guard.phase == "applying" {
            return Ok(Json(guard.clone()));
        }
    }

    let (platform, binary_name, binary_rel_path) = current_platform_info();
    let target_version = payload.target_version.trim().trim_start_matches(['v', 'V']).to_string();
    if target_version.is_empty() {
        return Err(api_err(StatusCode::BAD_REQUEST, "target_version is required"));
    }

    // Security: strictly pin download URLs to official GitHub repository only
    let mut download_candidates: Vec<String> = Vec::new();
    if let Some(ref custom) = payload.download_url {
        let trimmed = custom.trim();
        if trimmed.starts_with(&format!(
            "https://raw.githubusercontent.com/{GITHUB_OWNER}/{GITHUB_REPO}/"
        )) || trimmed.starts_with(&format!(
            "https://github.com/{GITHUB_OWNER}/{GITHUB_REPO}/"
        )) {
            download_candidates.push(trimmed.to_string());
        }
    }
    let default_release = format!(
        "https://github.com/{GITHUB_OWNER}/{GITHUB_REPO}/releases/latest/download/{binary_name}"
    );
    let default_raw = format!(
        "https://raw.githubusercontent.com/{GITHUB_OWNER}/{GITHUB_REPO}/{GITHUB_BRANCH}/{binary_rel_path}"
    );
    let default_github_raw = format!(
        "https://github.com/{GITHUB_OWNER}/{GITHUB_REPO}/raw/{GITHUB_BRANCH}/{binary_rel_path}"
    );
    if !download_candidates.contains(&default_release) {
        download_candidates.push(default_release);
    }
    if !download_candidates.contains(&default_raw) {
        download_candidates.push(default_raw);
    }
    if !download_candidates.contains(&default_github_raw) {
        download_candidates.push(default_github_raw);
    }

    let expected_sha = payload
        .expected_sha256
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit()));

    let updates_dir: PathBuf = state.paths.data_root().join("updates");
    let handle = state.app_update.clone();

    update_progress(&handle, |p| {
        p.phase = "downloading".to_string();
        p.target_version = Some(target_version.clone());
        p.downloaded_bytes = 0;
        p.total_bytes = None;
        p.percent = Some(0);
        p.downloaded_path = None;
        p.message = format!("正在连接 GitHub 下载 v{target_version}…");
        p.error = None;
    });

    let initial_snapshot = handle
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| AppUpdateProgress::idle());

    tokio::spawn(async move {
        if let Err(e) = tokio::fs::create_dir_all(&updates_dir).await {
            update_progress(&handle, |p| {
                p.phase = "error".to_string();
                p.error = Some(format!("无法创建更新缓存目录：{e}"));
                p.message = "更新失败".to_string();
            });
            return;
        }

        let client = match rst_llm::build_http_client(
            Some(Duration::from_secs(300)),
            Some("Rust-SillyTavern-Updater/1.0"),
        ) {
            Ok(c) => c,
            Err(e) => {
                update_progress(&handle, |p| {
                    p.phase = "error".to_string();
                    p.error = Some(format!("初始化下载客户端失败：{e}"));
                    p.message = "更新失败".to_string();
                });
                return;
            }
        };

        let part_path = updates_dir.join(format!("{binary_name}.part"));
        let final_path = updates_dir.join(binary_name);
        let mut download_ok = false;
        let mut actual_sha = String::new();
        let mut last_err = String::from("下载失败");

        for url in &download_candidates {
            info!(url = %url, version = %target_version, "Downloading Rust-SillyTavern update");
            match client.get(url).send().await {
                Ok(mut resp) if resp.status().is_success() => {
                    let total = resp.content_length();
                    update_progress(&handle, |p| {
                        p.total_bytes = total;
                        p.downloaded_bytes = 0;
                        p.percent = Some(0);
                        p.message = format!("正在下载 v{target_version} 安装包…");
                    });

                    let mut file = match tokio::fs::File::create(&part_path).await {
                        Ok(f) => f,
                        Err(e) => {
                            last_err = format!("创建临时文件失败：{e}");
                            continue;
                        }
                    };
                    let mut hasher = Sha256Hasher::new();
                    let mut downloaded: u64 = 0;
                    let mut chunk_err: Option<String> = None;

                    loop {
                        match resp.chunk().await {
                            Ok(Some(chunk)) => {
                                if let Err(e) = file.write_all(&chunk).await {
                                    chunk_err = Some(format!("写入磁盘失败：{e}"));
                                    break;
                                }
                                hasher.update(&chunk);
                                downloaded += chunk.len() as u64;
                                let pct = total.map(|t| {
                                    if t > 0 {
                                        ((downloaded.saturating_mul(100)) / t).min(100) as u8
                                    } else {
                                        0
                                    }
                                });
                                update_progress(&handle, |p| {
                                    p.downloaded_bytes = downloaded;
                                    p.total_bytes = total;
                                    p.percent = pct;
                                });
                            }
                            Ok(None) => break,
                            Err(e) => {
                                chunk_err = Some(format!("网络中断：{e}"));
                                break;
                            }
                        }
                    }

                    if let Some(err_msg) = chunk_err {
                        last_err = err_msg;
                        let _ = tokio::fs::remove_file(&part_path).await;
                        continue;
                    }
                    if let Err(e) = file.flush().await {
                        last_err = format!("刷新缓存失败：{e}");
                        let _ = tokio::fs::remove_file(&part_path).await;
                        continue;
                    }
                    drop(file);

                    // Sanity check: genuine .exe/.apk is always > 5 MB
                    if downloaded < 5 * 1024 * 1024 {
                        last_err = format!(
                            "下载文件异常偏小（仅 {} KB），可能网络返回了错误页面",
                            downloaded / 1024
                        );
                        let _ = tokio::fs::remove_file(&part_path).await;
                        continue;
                    }

                    update_progress(&handle, |p| {
                        p.phase = "verifying".to_string();
                        p.percent = Some(100);
                        p.message = "正在校验 SHA-256 文件完整性…".to_string();
                    });
                    actual_sha = hasher.finalize_hex();
                    download_ok = true;
                    break;
                }
                Ok(resp) => {
                    last_err = format!("HTTP {} ({url})", resp.status().as_u16());
                }
                Err(e) => {
                    last_err = e.to_string();
                }
            }
        }

        if !download_ok {
            warn!(error = %last_err, "App update download failed");
            update_progress(&handle, |p| {
                p.phase = "error".to_string();
                p.error = Some(last_err);
                p.message = "下载失败，请检查网络或代理后重试".to_string();
            });
            return;
        }

        if let Some(ref expected) = expected_sha
            && &actual_sha != expected
        {
            let _ = tokio::fs::remove_file(&part_path).await;
            update_progress(&handle, |p| {
                p.phase = "error".to_string();
                p.error = Some(format!(
                    "SHA-256 校验不匹配（预期 {}…，实际 {}…），已自动中止保护当前版本",
                    &expected[..12],
                    &actual_sha[..12]
                ));
                p.message = "文件完整性校验失败".to_string();
            });
            return;
        }

        if tokio::fs::try_exists(&final_path).await.unwrap_or(false) {
            let _ = tokio::fs::remove_file(&final_path).await;
        }
        if let Err(e) = tokio::fs::rename(&part_path, &final_path).await {
            update_progress(&handle, |p| {
                p.phase = "error".to_string();
                p.error = Some(format!("保存安装包失败：{e}"));
                p.message = "更新失败".to_string();
            });
            return;
        }

        let final_str = final_path.to_string_lossy().to_string();
        info!(path = %final_str, platform = %platform, sha256 = %actual_sha, "App update verified and ready");

        #[cfg(target_os = "windows")]
        {
            match spawn_windows_self_replace(&final_path, &updates_dir) {
                Ok(true) => {
                    update_progress(&handle, |p| {
                        p.phase = "applying".to_string();
                        p.downloaded_path = Some(final_str.clone());
                        p.message = format!(
                            "校验通过！正在启动 v{target_version} 安装向导，请按提示完成升级…"
                        );
                    });
                    // Allow frontend polling to observe `applying` state before exiting cleanly
                    tokio::time::sleep(Duration::from_millis(900)).await;
                    std::process::exit(0);
                }
                Ok(false) => {
                    update_progress(&handle, |p| {
                        p.phase = "ready".to_string();
                        p.downloaded_path = Some(final_str.clone());
                        p.message = format!(
                            "当前为开发调试模式，新版 v{target_version} 已下载并校验完毕：{final_str}"
                        );
                    });
                }
                Err(e) => {
                    update_progress(&handle, |p| {
                        p.phase = "ready".to_string();
                        p.downloaded_path = Some(final_str.clone());
                        p.error = Some(e);
                        p.message = format!(
                            "安装包已下载并校验完毕（{final_str}），自动替换受阻，请关闭程序后手动覆盖。"
                        );
                    });
                }
            }
        }

        #[cfg(not(target_os = "windows"))]
        {
            update_progress(&handle, |p| {
                p.phase = "ready".to_string();
                p.downloaded_path = Some(final_str.clone());
                p.message = format!(
                    "v{target_version} 安装包下载并校验完毕，正在调起系统安装界面…"
                );
            });
        }
    });

    Ok(Json(initial_snapshot))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_matches_nist_vectors() {
        assert_eq!(
            Sha256Hasher::new().finalize_hex(),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        let mut h = Sha256Hasher::new();
        h.update(b"abc");
        assert_eq!(
            h.finalize_hex(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        let mut h2 = Sha256Hasher::new();
        h2.update(b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq");
        assert_eq!(
            h2.finalize_hex(),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );
    }

    #[test]
    fn parse_changelog_extracts_notes_and_platform_sha256() {
        let md = r#"# 更新记录
---

## [v0.6.0] - 2026-12-26

### 📦 预编译纯净版安装包 / Prebuilt Clean Releases

| 平台 | 文件 | 大小 | 版本 | SHA-256 |
| :--- | :--- | ---: | :--- | :--- |
| **Windows** | [`dist-win/Rust-SillyTavern.exe`](./dist-win/Rust-SillyTavern.exe) | 34.11 MB | `0.6.0` | `1D828620E07120E49FFD104207B1230F4D43964D487C3093A5D40CDA4FE3545A` |
| **Android** | [`dist-android/Rust-SillyTavern-arm64.apk`](./dist-android/Rust-SillyTavern-arm64.apk) | 33.70 MB | `0.6.0` | `F2E971DC617FD09695790A30250CADA1C042E08A8CE9F778C2FFF6E510169F41` |

### ✨ 新增 / Added
- 自动检查更新模块

---

## [v0.5.9] - 2026-12-26
- 旧版本
"#;
        let win = parse_changelog_release(md, "0.6.0", "dist-win/Rust-SillyTavern.exe");
        assert_eq!(win.release_date.as_deref(), Some("2026-12-26"));
        assert_eq!(
            win.expected_sha256.as_deref(),
            Some("1d828620e07120e49ffd104207b1230f4d43964d487c3093a5d40cda4fe3545a")
        );
        assert!(win.notes.contains("自动检查更新模块"));
        assert!(!win.notes.contains("旧版本"));

        let apk = parse_changelog_release(md, "0.6.0", "dist-android/Rust-SillyTavern-arm64.apk");
        assert_eq!(
            apk.expected_sha256.as_deref(),
            Some("f2e971dc617fd09695790a30250cada1c042e08a8ce9f778c2fff6e510169f41")
        );
    }
}
