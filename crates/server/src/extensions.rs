use std::io::Cursor;
use std::path::{Component, Path, PathBuf};
use std::sync::OnceLock;

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use rst_core::AppPaths;

/// Standard SillyTavern third-party extension `manifest.json`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ExtensionManifest {
    #[serde(default)]
    pub display_name: String,
    #[serde(default)]
    pub loading_order: i32,
    #[serde(default)]
    pub requires: Vec<String>,
    #[serde(default)]
    pub optional: Vec<String>,
    #[serde(default)]
    pub js: String,
    #[serde(default)]
    pub css: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub version: String,
    #[serde(default, rename = "homePage")]
    pub home_page: String,
    #[serde(default)]
    pub auto_update: bool,
    #[serde(flatten)]
    pub extra_fields: Map<String, Value>,
}

/// Metadata stored per installed third-party extension in `data/extensions/third-party/<id>/.rst-ext.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstalledExtension {
    pub id: String,
    pub display_name: String,
    pub enabled: bool,
    pub source_url: Option<String>,
    pub version: String,
    pub author: String,
    pub js_entry: Option<String>,
    pub css_entry: Option<String>,
    pub loading_order: i32,
    pub installed_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ExtInstallMeta {
    pub enabled: bool,
    pub source_url: Option<String>,
    pub installed_at: i64,
}

fn import_specifier_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        // Matches ES module `from '...'`, `import '...'`, and `import('...')` specifiers.
        Regex::new(r#"(?P<prefix>\b(?:from\s+|import\s*\(\s*|import\s+))(?P<quote>['"])(?P<spec>[^'"]+)(?P<endquote>['"])"#)
            .expect("valid import rewrite regex")
    })
}

/// Rewrites legacy SillyTavern relative ES module imports (e.g. `../../../../script.js`,
/// `../../../extensions.js`, `../../../../scripts/world-info.js`) to `/compat/st-shim/<module>.js`
/// so unmodified third-party ST extensions load cleanly in modern browsers & WebViews.
pub fn rewrite_legacy_st_imports(source: &str) -> String {
    import_specifier_regex()
        .replace_all(source, |caps: &regex::Captures<'_>| {
            let prefix = &caps["prefix"];
            let quote = &caps["quote"];
            let spec = &caps["spec"];
            let endquote = &caps["endquote"];

            if let Some(mapped) = map_legacy_specifier(spec) {
                format!("{prefix}{quote}{mapped}{endquote}")
            } else {
                caps[0].to_string()
            }
        })
        .into_owned()
}

fn map_legacy_specifier(spec: &str) -> Option<&'static str> {
    // Only rewrite root-relative or parent-traversal (`../`) SillyTavern core module paths,
    // leaving intra-extension `./helper.js` imports untouched.
    if !spec.starts_with("../") && !spec.starts_with('/') {
        return None;
    }
    let normalized = spec.trim_end_matches(".js");
    let file_stem = normalized.rsplit('/').next()?;

    match file_stem {
        "script" => Some("/compat/st-shim/script.js"),
        "extensions" => Some("/compat/st-shim/extensions.js"),
        "world-info" => Some("/compat/st-shim/world-info.js"),
        "slash-commands" | "SlashCommandParser" | "SlashCommand" | "SlashCommandArgument" => {
            Some("/compat/st-shim/slash-commands.js")
        }
        "power-user" => Some("/compat/st-shim/power-user.js"),
        "utils" => Some("/compat/st-shim/utils.js"),
        "st-context" => Some("/compat/st-shim/st-context.js"),
        "events" => Some("/compat/st-shim/events.js"),
        "popup" => Some("/compat/st-shim/popup.js"),
        "openai" => Some("/compat/st-shim/openai.js"),
        "RossAscends-mods" => Some("/compat/st-shim/utils.js"),
        _ => None,
    }
}

/// Returns browser-executable ES module source for `/compat/st-shim/<name>.js`.
/// Each module delegates live bindings to `window.__RST_ST_SHIM__` registered by our TS runtime.
pub fn serve_st_shim_module(module_name: &str) -> Option<&'static str> {
    let stem = module_name.trim_end_matches(".js");
    match stem {
        "script" => Some(
            r#"const S = () => window.__RST_ST_SHIM__ || {};
export const eventSource = new Proxy({}, { get: (_, k) => { const es = S().eventSource; const v = es?.[k]; return typeof v === 'function' ? v.bind(es) : v; } });
export const event_types = new Proxy({}, { get: (_, k) => S().event_types?.[k] });
export const getContext = (...a) => S().getContext?.(...a);
export const saveSettingsDebounced = (...a) => S().saveSettingsDebounced?.(...a);
export const setExtensionPrompt = (...a) => S().setExtensionPrompt?.(...a);
export const substituteParams = (...a) => S().substituteParams?.(...a) ?? a[0];
export const substituteParamsExtended = (...a) => S().substituteParams?.(...a) ?? a[0];
export const getRequestHeaders = (...a) => S().getRequestHeaders?.(...a) ?? { 'Content-Type': 'application/json' };
export const sendMessageAsUser = (...a) => S().sendMessageAsUser?.(...a);
export const Generate = (...a) => S().Generate?.(...a);
export const reloadCurrentChat = (...a) => S().reloadCurrentChat?.(...a);
export const saveChatConditional = (...a) => S().saveChatConditional?.(...a);
export const extension_prompt_types = { NONE: -1, IN_PROMPT: 0, IN_CHAT: 1, BEFORE_PROMPT: 2 };
export const extension_prompt_roles = { SYSTEM: 0, USER: 1, ASSISTANT: 2 };
export const chat = new Proxy([], { get: (_, k) => { const c = S().getContext?.()?.chat ?? []; const v = c[k]; return typeof v === 'function' ? v.bind(c) : v; } });
export const characters = new Proxy([], { get: (_, k) => { const c = S().getContext?.()?.characters ?? []; const v = c[k]; return typeof v === 'function' ? v.bind(c) : v; } });
export const this_chid = 0;
export const name1 = 'User';
export const name2 = 'Assistant';
export default { eventSource, event_types, getContext, saveSettingsDebounced, setExtensionPrompt, substituteParams, getRequestHeaders };
"#,
        ),
        "extensions" => Some(
            r#"const S = () => window.__RST_ST_SHIM__ || {};
export const extension_settings = new Proxy({}, {
  get: (_, k) => S().extension_settings?.[k],
  set: (_, k, v) => { if (S().extension_settings) S().extension_settings[k] = v; return true; },
  has: (_, k) => !!(S().extension_settings && k in S().extension_settings),
  ownKeys: () => Reflect.ownKeys(S().extension_settings || {}),
  getOwnPropertyDescriptor: (_, k) => Object.getOwnPropertyDescriptor(S().extension_settings || {}, k),
});
export const getContext = (...a) => S().getContext?.(...a);
export const renderExtensionTemplateAsync = async (extPath, tplName) => {
  const res = await fetch(`/scripts/extensions/${extPath}/${tplName}.html`, { credentials: 'same-origin' });
  return res.ok ? await res.text() : '';
};
export const writeExtensionField = async () => {};
export default { extension_settings, getContext, renderExtensionTemplateAsync };
"#,
        ),
        "st-context" => Some(
            r#"const S = () => window.__RST_ST_SHIM__ || {};
export const getContext = (...a) => S().getContext?.(...a);
export default { getContext };
"#,
        ),
        "events" => Some(
            r#"const S = () => window.__RST_ST_SHIM__ || {};
export const eventSource = new Proxy({}, { get: (_, k) => { const es = S().eventSource; const v = es?.[k]; return typeof v === 'function' ? v.bind(es) : v; } });
export const event_types = new Proxy({}, { get: (_, k) => S().event_types?.[k] });
export default { eventSource, event_types };
"#,
        ),
        "slash-commands" => Some(
            r#"const S = () => window.__RST_ST_SHIM__ || {};
export const registerSlashCommand = (...a) => S().registerSlashCommand?.(...a);
export const executeSlashCommands = (...a) => S().executeSlashCommands?.(...a);
export const executeSlashCommandsWithOptions = (...a) => S().executeSlashCommands?.(...a);
export const SlashCommandParser = { addCommandObject: (obj) => S().registerSlashCommandObj?.(obj) };
export class SlashCommand { static fromProps(p) { return p; } }
export class SlashCommandArgument { static fromProps(p) { return p; } }
export class SlashCommandNamedArgument { static fromProps(p) { return p; } }
export const ARGUMENT_TYPE = { STRING: 'string', NUMBER: 'number', BOOLEAN: 'boolean', LIST: 'list', DICTIONARY: 'dictionary' };
export default { registerSlashCommand, executeSlashCommands, SlashCommandParser, SlashCommand };
"#,
        ),
        "popup" => Some(
            r#"const S = () => window.__RST_ST_SHIM__ || {};
export const POPUP_TYPE = { TEXT: 1, CONFIRM: 2, INPUT: 3, DISPLAY: 4 };
export const POPUP_RESULT = { AFFIRMATIVE: 1, NEGATIVE: 0, CANCELLED: null };
export const callGenericPopup = (...a) => S().callGenericPopup?.(...a);
export class Popup {
  constructor(content, type, inputValue, options) { this.content = content; this.type = type; this.inputValue = inputValue; this.options = options; }
  async show() { return S().callGenericPopup?.(this.content, this.type, this.inputValue, this.options); }
}
export default { callGenericPopup, Popup, POPUP_TYPE, POPUP_RESULT };
"#,
        ),
        "world-info" | "power-user" | "utils" | "openai" => Some(
            r#"const S = () => window.__RST_ST_SHIM__ || {};
export const getContext = (...a) => S().getContext?.(...a);
export const power_user = new Proxy({}, { get: (_, k) => S().power_user?.[k] });
export const saveSettingsDebounced = (...a) => S().saveSettingsDebounced?.(...a);
export const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const delay = (ms) => new Promise((r) => setTimeout(r, ms));
export const uuidv4 = () => (crypto?.randomUUID ? crypto.randomUUID() : String(Date.now()));
export const regexFromString = (raw) => { try { const m = /^\/(.+)\/([gimsuy]*)$/.exec(String(raw)); return m ? new RegExp(m[1], m[2]) : new RegExp(String(raw), 'g'); } catch { return null; } };
export default { getContext, power_user, debounce, delay, uuidv4, regexFromString };
"#,
        ),
        _ => None,
    }
}

/// Lists all installed third-party extensions under `paths.third_party_extensions_dir()`.
pub fn list_installed_extensions(paths: &AppPaths) -> Result<Vec<InstalledExtension>, String> {
    let dir = paths.third_party_extensions_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut out = Vec::new();

    for entry in std::fs::read_dir(&dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        if !entry.file_type().map_err(|e| e.to_string())?.is_dir() {
            continue;
        }
        let id = entry.file_name().to_string_lossy().into_owned();
        if let Some(ext) = read_extension_dir(&entry.path(), &id) {
            out.push(ext);
        }
    }
    out.sort_by(|a, b| {
        a.loading_order
            .cmp(&b.loading_order)
            .then(a.display_name.cmp(&b.display_name))
    });
    Ok(out)
}

fn read_extension_dir(dir: &Path, id: &str) -> Option<InstalledExtension> {
    let manifest_path = dir.join("manifest.json");
    let manifest: ExtensionManifest = if manifest_path.is_file() {
        let raw = std::fs::read_to_string(&manifest_path).ok()?;
        serde_json::from_str(&raw).unwrap_or_default()
    } else {
        ExtensionManifest::default()
    };

    let meta_path = dir.join(".rst-ext.json");
    let meta: ExtInstallMeta = if meta_path.is_file() {
        std::fs::read_to_string(&meta_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or(ExtInstallMeta {
                enabled: true,
                source_url: None,
                installed_at: 0,
            })
    } else {
        ExtInstallMeta {
            enabled: true,
            source_url: None,
            installed_at: 0,
        }
    };

    let js_rel = if !manifest.js.trim().is_empty() {
        Some(manifest.js.trim().to_string())
    } else if dir.join("index.js").is_file() {
        Some("index.js".to_string())
    } else {
        None
    };

    let css_rel = if !manifest.css.trim().is_empty() {
        Some(manifest.css.trim().to_string())
    } else if dir.join("style.css").is_file() {
        Some("style.css".to_string())
    } else {
        None
    };

    let display_name = if manifest.display_name.trim().is_empty() {
        id.to_string()
    } else {
        manifest.display_name
    };

    Some(InstalledExtension {
        id: id.to_string(),
        display_name,
        enabled: meta.enabled,
        source_url: meta.source_url,
        version: manifest.version,
        author: manifest.author,
        js_entry: js_rel.map(|f| format!("/scripts/extensions/third-party/{id}/{f}")),
        css_entry: css_rel.map(|f| format!("/scripts/extensions/third-party/{id}/{f}")),
        loading_order: manifest.loading_order,
        installed_at: meta.installed_at,
    })
}

/// Extracts a ZIP archive (e.g. GitHub repo archive or local extension ZIP) into
/// `paths.third_party_extensions_dir()/<ext_id>`, automatically stripping a single top-level wrapper folder.
pub fn install_extension_from_zip(
    paths: &AppPaths,
    ext_id_hint: &str,
    source_url: Option<String>,
    zip_bytes: &[u8],
) -> Result<InstalledExtension, String> {
    let safe_id: String = ext_id_hint
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect::<String>()
        .trim_matches('-')
        .to_string();
    let ext_id = if safe_id.is_empty() {
        format!("ext-{}", &uuid::Uuid::new_v4().to_string()[..8])
    } else {
        safe_id
    };

    let mut archive = zip::ZipArchive::new(Cursor::new(zip_bytes))
        .map_err(|e| format!("invalid zip archive: {e}"))?;

    // Detect if all entries share one common root directory (standard for GitHub repo ZIPs).
    let mut common_root: Option<String> = None;
    let mut has_common_root = true;
    for i in 0..archive.len() {
        let file = archive.by_index(i).map_err(|e| e.to_string())?;
        let name = file.name().replace('\\', "/");
        if let Some((first, _)) = name.split_once('/') {
            match &common_root {
                None => common_root = Some(first.to_string()),
                Some(prev) if prev != first => {
                    has_common_root = false;
                    break;
                }
                _ => {}
            }
        } else {
            has_common_root = false;
            break;
        }
    }
    let strip_prefix = if has_common_root { common_root } else { None };

    let target_dir = paths.third_party_extensions_dir().join(&ext_id);
    if target_dir.exists() {
        std::fs::remove_dir_all(&target_dir).map_err(|e| e.to_string())?;
    }
    std::fs::create_dir_all(&target_dir).map_err(|e| e.to_string())?;

    for i in 0..archive.len() {
        let mut file = archive.by_index(i).map_err(|e| e.to_string())?;
        let raw_name = file.name().replace('\\', "/");
        let rel_str = match &strip_prefix {
            Some(prefix) => raw_name
                .strip_prefix(&format!("{prefix}/"))
                .unwrap_or(&raw_name),
            None => raw_name.as_str(),
        };
        if rel_str.is_empty() || rel_str.ends_with('/') {
            continue;
        }

        // Guard strictly against Zip Slip path traversal
        let rel_path = Path::new(rel_str);
        if rel_path.components().any(|c| {
            matches!(
                c,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            )
        }) {
            continue;
        }

        let out_path = target_dir.join(rel_path);
        if let Some(parent) = out_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut out_file = std::fs::File::create(&out_path).map_err(|e| e.to_string())?;
        std::io::copy(&mut file, &mut out_file).map_err(|e| e.to_string())?;
    }

    let meta = ExtInstallMeta {
        enabled: true,
        source_url,
        installed_at: chrono::Utc::now().timestamp(),
    };
    let meta_json = serde_json::to_string_pretty(&meta).map_err(|e| e.to_string())?;
    std::fs::write(target_dir.join(".rst-ext.json"), meta_json).map_err(|e| e.to_string())?;

    read_extension_dir(&target_dir, &ext_id)
        .ok_or_else(|| "failed to read installed extension metadata".to_string())
}

pub fn set_extension_enabled(
    paths: &AppPaths,
    id: &str,
    enabled: bool,
) -> Result<InstalledExtension, String> {
    let dir = safe_ext_dir(paths, id)?;
    let meta_path = dir.join(".rst-ext.json");
    let mut meta: ExtInstallMeta = if meta_path.is_file() {
        serde_json::from_str(&std::fs::read_to_string(&meta_path).unwrap_or_default()).unwrap_or(
            ExtInstallMeta {
                enabled,
                source_url: None,
                installed_at: chrono::Utc::now().timestamp(),
            },
        )
    } else {
        ExtInstallMeta {
            enabled,
            source_url: None,
            installed_at: chrono::Utc::now().timestamp(),
        }
    };
    meta.enabled = enabled;
    let json = serde_json::to_string_pretty(&meta).map_err(|e| e.to_string())?;
    std::fs::write(&meta_path, json).map_err(|e| e.to_string())?;
    read_extension_dir(&dir, id).ok_or_else(|| "extension not found".to_string())
}

pub fn uninstall_extension(paths: &AppPaths, id: &str) -> Result<bool, String> {
    let dir = safe_ext_dir(paths, id)?;
    if dir.is_dir() {
        std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
        Ok(true)
    } else {
        Ok(false)
    }
}

pub fn safe_ext_dir(paths: &AppPaths, id: &str) -> Result<PathBuf, String> {
    if id.is_empty() || id.contains("..") || id.contains('/') || id.contains('\\') {
        return Err("invalid extension id".to_string());
    }
    Ok(paths.third_party_extensions_dir().join(id))
}

/// Converts a GitHub repo URL (e.g. `https://github.com/owner/repo`) into downloadable ZIP archive candidates.
pub fn github_zip_candidates(repo_url: &str, branch: Option<&str>) -> Vec<(String, String)> {
    let cleaned = repo_url
        .trim()
        .trim_end_matches('/')
        .trim_end_matches(".git");
    if cleaned.ends_with(".zip") {
        let hint = cleaned
            .rsplit('/')
            .next()
            .unwrap_or("extension")
            .trim_end_matches(".zip")
            .to_string();
        return vec![(hint, cleaned.to_string())];
    }

    let parts: Vec<&str> = cleaned.split('/').collect();
    if cleaned.contains("github.com") && parts.len() >= 5 {
        let owner = parts[parts.len() - 2];
        let repo = parts[parts.len() - 1];
        if let Some(b) = branch.filter(|s| !s.trim().is_empty()) {
            return vec![(
                repo.to_string(),
                format!("https://github.com/{owner}/{repo}/archive/refs/heads/{b}.zip"),
            )];
        }
        return vec![
            (
                repo.to_string(),
                format!("https://github.com/{owner}/{repo}/archive/refs/heads/main.zip"),
            ),
            (
                repo.to_string(),
                format!("https://github.com/{owner}/{repo}/archive/refs/heads/master.zip"),
            ),
        ];
    }

    vec![("extension".to_string(), cleaned.to_string())]
}

#[cfg(test)]
mod tests {
    use super::rewrite_legacy_st_imports;

    #[test]
    fn rewrites_legacy_sillytavern_imports_and_keeps_local_imports() {
        let src = r#"
import { eventSource, event_types, setExtensionPrompt } from '../../../../script.js';
import { extension_settings, getContext } from '../../../extensions.js';
import { registerSlashCommand } from '../../../../scripts/slash-commands.js';
import { helper } from './local-helper.js';
"#;
        let out = rewrite_legacy_st_imports(src);
        assert!(out.contains("from '/compat/st-shim/script.js'"));
        assert!(out.contains("from '/compat/st-shim/extensions.js'"));
        assert!(out.contains("from '/compat/st-shim/slash-commands.js'"));
        assert!(out.contains("from './local-helper.js'"));
    }
}
