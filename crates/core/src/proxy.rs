//! Cross-platform system proxy detection (zero `unsafe` code).
//!
//! `reqwest` reads `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY` environment variables by default,
//! but on Windows desktop most users configure proxy tools (Clash, Mihomo, v2rayN, etc.)
//! via the Windows System Proxy in `HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings`.
//! This module reads those registry settings cleanly when environment variables are absent.

use std::net::IpAddr;

/// Normalized proxy configuration discovered from the OS.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct SystemProxyConfig {
    pub http_proxy: Option<String>,
    pub https_proxy: Option<String>,
    pub all_proxy: Option<String>,
    pub bypass_list: Vec<String>,
    pub bypass_local: bool,
}

impl SystemProxyConfig {
    pub fn is_empty(&self) -> bool {
        self.http_proxy.is_none() && self.https_proxy.is_none() && self.all_proxy.is_none()
    }

    /// Resolves which proxy URL (if any) should be used for a given target `scheme` & `host`.
    /// Always bypasses loopback addresses (`localhost`, `127.0.0.1`, `::1`) and matching override entries.
    pub fn proxy_for(&self, scheme: &str, host: &str) -> Option<&str> {
        if should_bypass_host(host, &self.bypass_list, self.bypass_local) {
            return None;
        }
        match scheme.to_ascii_lowercase().as_str() {
            "https" | "wss" => self.https_proxy.as_deref().or(self.all_proxy.as_deref()),
            "http" | "ws" => self.http_proxy.as_deref().or(self.all_proxy.as_deref()),
            _ => self.all_proxy.as_deref(),
        }
    }
}

/// Normalizes a proxy endpoint string (e.g. `127.0.0.1:7897` -> `http://127.0.0.1:7897`).
/// Returns `None` for empty entries or unsupported non-HTTP schemes when `default_scheme` is `http`.
fn normalize_proxy_url(raw: &str, default_scheme: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.contains("://") {
        let lower = trimmed.to_ascii_lowercase();
        if lower.starts_with("http://") || lower.starts_with("https://") {
            return Some(trimmed.to_string());
        }
        // reqwest without the optional `socks` feature only accepts http/https proxy schemes
        return None;
    }
    if default_scheme == "http" || default_scheme == "https" {
        Some(format!("{default_scheme}://{trimmed}"))
    } else {
        None
    }
}

/// Parses Windows Registry `ProxyServer` & `ProxyOverride` values.
///
/// Supports both:
/// - Unified host:port (`127.0.0.1:7897` or `http://127.0.0.1:7897`)
/// - Per-protocol pairs (`http=127.0.0.1:7897;https=127.0.0.1:7897;socks=127.0.0.1:7898`)
pub fn parse_windows_proxy_server(
    proxy_server: &str,
    proxy_override: Option<&str>,
) -> SystemProxyConfig {
    let mut cfg = SystemProxyConfig::default();
    let trimmed = proxy_server.trim();
    if trimmed.is_empty() {
        return cfg;
    }

    if trimmed.contains('=') {
        for segment in trimmed.split(';').map(str::trim).filter(|s| !s.is_empty()) {
            let Some((proto, addr)) = segment.split_once('=') else {
                continue;
            };
            match proto.trim().to_ascii_lowercase().as_str() {
                "http" => {
                    if let Some(url) = normalize_proxy_url(addr, "http") {
                        cfg.http_proxy = Some(url);
                    }
                }
                "https" => {
                    if let Some(url) = normalize_proxy_url(addr, "http") {
                        cfg.https_proxy = Some(url);
                    }
                }
                _ => {}
            }
        }
    } else if let Some(url) = normalize_proxy_url(trimmed, "http") {
        cfg.all_proxy = Some(url);
    }

    if let Some(raw_override) = proxy_override {
        for item in raw_override
            .split([';', ','])
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            if item.eq_ignore_ascii_case("<local>") {
                cfg.bypass_local = true;
            } else {
                cfg.bypass_list.push(item.to_ascii_lowercase());
            }
        }
    }

    cfg
}

fn should_bypass_host(host: &str, bypass_list: &[String], bypass_local: bool) -> bool {
    let clean = host
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_ascii_lowercase();
    if clean.is_empty() || clean == "localhost" || clean.ends_with(".localhost") {
        return true;
    }

    if let Ok(ip) = clean.parse::<IpAddr>() {
        if ip.is_loopback() {
            return true;
        }
        if bypass_local {
            match ip {
                IpAddr::V4(v4) if v4.is_private() || v4.is_link_local() => return true,
                IpAddr::V6(v6) if v6.is_unique_local() || v6.is_unicast_link_local() => {
                    return true;
                }
                _ => {}
            }
        }
    } else if bypass_local && !clean.contains('.') {
        // Single-label intranet hostnames
        return true;
    }

    for pattern in bypass_list {
        if pattern == &clean {
            return true;
        }
        if let Some(suffix) = pattern.strip_prefix("*.") {
            if clean == suffix || clean.ends_with(&format!(".{suffix}")) {
                return true;
            }
        } else if let Some(prefix) = pattern.strip_suffix('*') {
            if !prefix.is_empty() && clean.starts_with(prefix) {
                return true;
            }
        } else if let Some(suffix) = pattern.strip_prefix('.')
            && (clean == suffix || clean.ends_with(pattern.as_str()))
        {
            return true;
        }
    }

    false
}

fn has_env_proxy() -> bool {
    [
        "HTTP_PROXY",
        "http_proxy",
        "HTTPS_PROXY",
        "https_proxy",
        "ALL_PROXY",
        "all_proxy",
    ]
    .iter()
    .any(|k| {
        std::env::var(k)
            .map(|v| !v.trim().is_empty())
            .unwrap_or(false)
    })
}

/// Detects an active OS-level HTTP/HTTPS system proxy when no explicit proxy env vars are set.
pub fn detect_system_proxy() -> Option<SystemProxyConfig> {
    if has_env_proxy() {
        return None;
    }
    detect_os_proxy()
}

#[cfg(windows)]
fn detect_os_proxy() -> Option<SystemProxyConfig> {
    use winreg::RegKey;
    use winreg::enums::HKEY_CURRENT_USER;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let key = hkcu
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings")
        .ok()?;
    let enabled: u32 = key.get_value("ProxyEnable").unwrap_or(0);
    if enabled == 0 {
        return None;
    }
    let server: String = key.get_value("ProxyServer").ok()?;
    let override_str: Option<String> = key.get_value("ProxyOverride").ok();
    let cfg = parse_windows_proxy_server(&server, override_str.as_deref());
    if cfg.is_empty() { None } else { Some(cfg) }
}

#[cfg(not(windows))]
fn detect_os_proxy() -> Option<SystemProxyConfig> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_unified_clash_system_proxy_and_bypasses_loopback() {
        let cfg = parse_windows_proxy_server(
            "127.0.0.1:7897",
            Some("localhost;127.*;10.*;192.168.*;<local>"),
        );
        assert_eq!(cfg.all_proxy.as_deref(), Some("http://127.0.0.1:7897"));
        assert_eq!(
            cfg.proxy_for("https", "raw.githubusercontent.com"),
            Some("http://127.0.0.1:7897")
        );
        assert_eq!(cfg.proxy_for("http", "127.0.0.1"), None);
        assert_eq!(cfg.proxy_for("http", "localhost"), None);
        assert_eq!(cfg.proxy_for("http", "192.168.1.25"), None);
    }

    #[test]
    fn parses_per_scheme_windows_proxy_server() {
        let cfg = parse_windows_proxy_server(
            "http=127.0.0.1:8080;https=127.0.0.1:8443;socks=127.0.0.1:1080",
            Some("*.internal.local;<local>"),
        );
        assert_eq!(
            cfg.proxy_for("http", "example.com"),
            Some("http://127.0.0.1:8080")
        );
        assert_eq!(
            cfg.proxy_for("https", "api.github.com"),
            Some("http://127.0.0.1:8443")
        );
        assert_eq!(cfg.proxy_for("https", "app.internal.local"), None);
    }

    #[test]
    fn ignores_empty_proxy_config() {
        let cfg = parse_windows_proxy_server("   ", None);
        assert!(cfg.is_empty());
        assert_eq!(cfg.proxy_for("https", "github.com"), None);
    }
}
