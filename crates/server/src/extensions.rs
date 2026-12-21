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
    #[serde(default)]
    pub branch: Option<String>,
    #[serde(default)]
    pub commit_sha: Option<String>,
    pub version: String,
    pub author: String,
    pub js_entry: Option<String>,
    pub css_entry: Option<String>,
    pub loading_order: i32,
    pub installed_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExtensionUpdateStatus {
    pub id: String,
    pub display_name: String,
    pub local_version: String,
    pub remote_version: Option<String>,
    pub local_commit: Option<String>,
    pub remote_commit: Option<String>,
    pub branch: Option<String>,
    pub source_url: Option<String>,
    pub has_update: bool,
    pub can_update: bool,
    /// `update_available` | `up_to_date` | `no_source` | `error`
    pub status: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExtensionUpdateFailure {
    pub id: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatchUpdateResult {
    pub updated: Vec<InstalledExtension>,
    pub skipped: Vec<String>,
    pub failed: Vec<ExtensionUpdateFailure>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ExtInstallMeta {
    pub enabled: bool,
    pub source_url: Option<String>,
    #[serde(default)]
    pub branch: Option<String>,
    #[serde(default)]
    pub commit_sha: Option<String>,
    pub installed_at: i64,
}

fn static_import_clause_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        // Matches both spaced (`import { a } from '...'`) and minified (`import{a as b}from"..."`)
        // static ES module import statements so we can rewrite the specifier AND capture needed exports.
        Regex::new(
            r#"(?P<head>\bimport\s*(?:\{(?P<named>[^}]*)\}|\*\s*as\s+[A-Za-z_$][\w$]*|[A-Za-z_$][\w$]*(?:\s*,\s*(?:\{(?P<named2>[^}]*)\}|\*\s*as\s+[A-Za-z_$][\w$]*))?)\s*from\s*)(?P<quote>['"])(?P<spec>[^'"\r\n]+)(?P<endquote>['"])"#,
        )
        .expect("valid static import clause regex")
    })
}

fn fallback_specifier_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        // Handles dynamic `import("...")`, side-effect `import"..."`, and `export ... from"..."`
        // including zero-whitespace minified forms emitted by Vite / Rollup / esbuild.
        Regex::new(
            r#"(?P<prefix>\b(?:from\s*|import\s*\(\s*|import\s*))(?P<quote>['"])(?P<spec>(?:\.\./|/)(?:[^'"\r\n]+))(?P<endquote>['"])"#,
        )
        .expect("valid fallback import rewrite regex")
    })
}

fn extract_named_exports(named_clause: &str) -> Vec<String> {
    let mut out = Vec::new();
    for part in named_clause.split(',') {
        let trimmed = part.trim();
        if trimmed.is_empty() {
            continue;
        }
        let orig = trimmed.split_whitespace().next().unwrap_or("");
        if orig == "default" || orig.is_empty() {
            continue;
        }
        if is_valid_js_ident(orig) && !out.iter().any(|x| x == orig) {
            out.push(orig.to_string());
        }
    }
    out
}

fn is_valid_js_ident(s: &str) -> bool {
    let mut chars = s.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !(first.is_ascii_alphabetic() || first == '_' || first == '$') {
        return false;
    }
    chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$')
}

/// Rewrites legacy SillyTavern ES module imports (both unminified and Vite/Rollup minified)
/// assuming the file lives at the extension root (`index.js`).
pub fn rewrite_legacy_st_imports(source: &str) -> String {
    rewrite_legacy_st_imports_for_file(source, "index.js")
}

/// Depth-aware ES module import rewriter for third-party SillyTavern extensions.
/// Preserves intra-extension relative imports (e.g. `../lib/jsoneditor.js` from `dist/index.js`)
/// while rewriting any SillyTavern root/core imports (e.g. `../../../../../script.js`)
/// to `/compat/st-shim/<module>.js` (appending `?need=...` only for unrecognized symbols).
pub fn rewrite_legacy_st_imports_for_file(source: &str, file_path: &str) -> String {
    let normalized_file = file_path.replace('\\', "/");
    let file_depth = normalized_file.trim_start_matches('/').matches('/').count();

    // Pass 1: rewrite static `import ... from "..."` statements with exact symbol inspection
    let pass1 = static_import_clause_regex().replace_all(source, |caps: &regex::Captures<'_>| {
        let quote = &caps["quote"];
        let endquote = &caps["endquote"];
        if quote != endquote {
            return caps[0].to_string();
        }
        let spec = &caps["spec"];
        let Some(module_slug) = map_legacy_specifier_for_depth(spec, file_depth) else {
            return caps[0].to_string();
        };

        let head = &caps["head"];
        let named_raw = caps
            .name("named")
            .or_else(|| caps.name("named2"))
            .map(|m| m.as_str())
            .unwrap_or("");
        let needed = extract_named_exports(named_raw);
        let target = build_shim_url(module_slug, &needed);
        format!("{head}{quote}{target}{endquote}")
    });

    // Pass 2: catch dynamic `import("...")`, side-effect `import"..."`, and `export ... from"..."`
    fallback_specifier_regex()
        .replace_all(&pass1, |caps: &regex::Captures<'_>| {
            let quote = &caps["quote"];
            let endquote = &caps["endquote"];
            if quote != endquote {
                return caps[0].to_string();
            }
            let spec = &caps["spec"];
            if spec.starts_with("/compat/st-shim/") {
                return caps[0].to_string();
            }
            if let Some(module_slug) = map_legacy_specifier_for_depth(spec, file_depth) {
                let prefix = &caps["prefix"];
                format!("{prefix}{quote}/compat/st-shim/{module_slug}.js{endquote}")
            } else {
                caps[0].to_string()
            }
        })
        .into_owned()
}

fn build_shim_url(module_slug: &str, needed: &[String]) -> String {
    if needed.is_empty() {
        return format!("/compat/st-shim/{module_slug}.js");
    }
    let base_src = serve_st_shim_module(module_slug).unwrap_or("");
    let missing: Vec<&str> = needed
        .iter()
        .map(String::as_str)
        .filter(|sym| !shim_source_exports_symbol(base_src, sym))
        .collect();
    if missing.is_empty() {
        format!("/compat/st-shim/{module_slug}.js")
    } else {
        format!(
            "/compat/st-shim/{module_slug}.js?need={}",
            missing.join(",")
        )
    }
}

fn shim_source_exports_symbol(src: &str, sym: &str) -> bool {
    let patterns = [
        format!("export const {sym} "),
        format!("export const {sym}="),
        format!("export let {sym} "),
        format!("export let {sym}="),
        format!("export function {sym}("),
        format!("export async function {sym}("),
        format!("export class {sym} "),
        format!("export class {sym}{{"),
    ];
    patterns.iter().any(|p| src.contains(p))
}

fn map_legacy_specifier_for_depth(spec: &str, file_depth: usize) -> Option<&'static str> {
    if spec.starts_with("/compat/") || spec.starts_with("/scripts/extensions/third-party/") {
        return None;
    }

    let core_rel: &str = if let Some(rest) = spec.strip_prefix('/') {
        // Absolute root path: intercept SillyTavern top-level `/script.js`, `/lib.js`, and `/scripts/...`
        if rest == "script.js" || rest == "lib.js" || rest.starts_with("scripts/") {
            rest
        } else {
            return None;
        }
    } else if spec.starts_with("../") {
        // Count parent traversals; if `up_count <= file_depth`, the target is still INSIDE the
        // extension directory (e.g. `../lib/jsoneditor.js` from `dist/index.js`) — leave untouched!
        let mut up_count = 0usize;
        let mut rest = spec;
        while let Some(next) = rest.strip_prefix("../") {
            up_count += 1;
            rest = next;
        }
        if up_count <= file_depth {
            return None;
        }
        // If `up_count >= file_depth + 3`, the specifier escaped `scripts/extensions/third-party/<id>`
        // into SillyTavern's `scripts/` or root `/` — map known modules or fall back to `"generic"`.
        let escaped_into_st_core = up_count >= file_depth + 3;
        return map_core_rel_to_slug(rest).or(escaped_into_st_core.then_some("generic"));
    } else {
        return None;
    };

    map_core_rel_to_slug(core_rel)
}

/// Maps a direct `/scripts/<module_path>` request to its ST-Compat shim slug.
pub fn map_direct_st_script_path(module_path: &str) -> &'static str {
    let prefixed = format!("scripts/{}", module_path.trim_start_matches('/'));
    map_core_rel_to_slug(&prefixed).unwrap_or("generic")
}

fn map_core_rel_to_slug(core_rel: &str) -> Option<&'static str> {
    let without_query = core_rel.split('?').next().unwrap_or(core_rel);
    let trimmed_ext = without_query
        .trim_end_matches(".mjs")
        .trim_end_matches(".js");
    let no_scripts = trimmed_ext.strip_prefix("scripts/").unwrap_or(trimmed_ext);

    if no_scripts == "extensions/regex/engine" {
        return Some("regex-engine");
    }
    if no_scripts == "slash-commands" || no_scripts.starts_with("slash-commands/") {
        return Some("slash-commands");
    }

    let file_stem = no_scripts.rsplit('/').next()?;
    let mapped = match file_stem {
        "script" => "script",
        "lib" => "lib",
        "extensions" => "extensions",
        "world-info" => "world-info",
        "group-chats" => "group-chats",
        "f-localStorage" => "f-localStorage",
        "slash-commands"
        | "SlashCommandParser"
        | "SlashCommand"
        | "SlashCommandArgument"
        | "SlashCommandCommonEnumsProvider"
        | "SlashCommandEnumValue" => "slash-commands",
        "power-user" => "power-user",
        "utils" => "utils",
        "i18n" => "i18n",
        "st-context" => "st-context",
        "events" => "events",
        "popup" => "popup",
        "openai" => "openai",
        "preset-manager" => "preset-manager",
        "macros" => "macros",
        "RossAscends-mods" => "RossAscends-mods",
        "user" => "user",
        "authors-note" => "authors-note",
        "PromptManager" => "PromptManager",
        "reasoning" => "reasoning",
        "sse-stream" => "sse-stream",
        "personas" => "personas",
        "tokenizers" => "tokenizers",
        "secrets" => "secrets",
        "chats" => "chats",
        "textgen-settings" => "textgen-settings",
        // Catch-all for any other SillyTavern core module escaping the extension folder
        _ if trimmed_ext.starts_with("scripts/") => "generic",
        _ => return None,
    };
    Some(mapped)
}

/// Returns browser-executable ES module source for `/compat/st-shim/<name>.js`,
/// optionally appending safe fallback exports for any `?need=` symbols not already present.
pub fn serve_st_shim_module_with_needs(module_name: &str, needs: &[String]) -> Option<String> {
    let base = serve_st_shim_module(module_name)?;
    let mut out = String::from(base);
    for raw in needs {
        let sym = raw.trim();
        if !is_valid_js_ident(sym) || shim_source_exports_symbol(&out, sym) {
            continue;
        }
        // Safe callable Proxy stub so unexpected ST symbols never fail ES module linking or throw on read
        out.push_str(&format!(
            "\nexport const {sym} = new Proxy(function () {{ return undefined; }}, {{ get: (t, k) => (k in t ? t[k] : undefined) }});"
        ));
    }
    Some(out)
}

/// Returns browser-executable ES module source for `/compat/st-shim/<name>.js`.
/// Each module delegates live bindings to `window.__RST_ST_SHIM__` registered by our TS runtime.
pub fn serve_st_shim_module(module_name: &str) -> Option<&'static str> {
    let stem = module_name.trim_end_matches(".js");
    match stem {
        "script" => Some(
            r#"const S = () => window.__RST_ST_SHIM__ || {};
export const eventSource = new Proxy({}, { get: (_, k) => { const es = S().eventSource; const v = es?.[k]; return typeof v === 'function' ? v.bind(es) : v; } });
export const event_types = new Proxy({}, {
  get: (_, k) => S().event_types?.[k] ?? String(k).toLowerCase(),
  has: (_, k) => !!(S().event_types && k in S().event_types),
  ownKeys: () => Reflect.ownKeys(S().event_types || {}),
  getOwnPropertyDescriptor: (_, k) => Object.getOwnPropertyDescriptor(S().event_types || {}, k),
});
export const getContext = (...a) => S().getContext?.(...a);
export const saveSettingsDebounced = (...a) => S().saveSettingsDebounced?.(...a);
export const saveSettings = async (...a) => S().saveSettingsDebounced?.(...a);
export const saveMetadata = async (...a) => S().saveMetadata?.(...a);
export const saveCharacterDebounced = (...a) => S().saveSettingsDebounced?.(...a);
export const setExtensionPrompt = (...a) => S().setExtensionPrompt?.(...a);
export const substituteParams = (...a) => S().substituteParams?.(...a) ?? a[0];
export const substituteParamsExtended = (...a) => S().substituteParams?.(...a) ?? a[0];
export const getRequestHeaders = (...a) => S().getRequestHeaders?.(...a) ?? { 'Content-Type': 'application/json' };
export const sendMessageAsUser = (...a) => S().sendMessageAsUser?.(...a);
export const Generate = (...a) => S().Generate?.(...a);
export const generateRaw = (...a) => S().generateRaw?.(...a);
export const generateQuietPrompt = (...a) => S().generateQuietPrompt?.(...a);
export const stopGeneration = (...a) => S().stopGeneration?.(...a);
export const reloadCurrentChat = (...a) => S().reloadCurrentChat?.(...a);
export const saveChat = async (...a) => S().saveChat?.(...a);
export const saveChatConditional = async (...a) => S().saveChatConditional?.(...a);
export const getSlideToggleOptions = () => S().getSlideToggleOptions?.() ?? { duration: 200, easing: 'swing' };
export const doNavbarIconClick = function (...a) { return S().doNavbarIconClick?.apply(this, a); };
export const sendNarratorMessage = (...a) => S().sendNarratorMessage?.(...a);
export const extension_prompt_types = { NONE: -1, IN_PROMPT: 0, IN_CHAT: 1, BEFORE_PROMPT: 2 };
export const extension_prompt_roles = { SYSTEM: 0, USER: 1, ASSISTANT: 2 };
export const extension_prompts = new Proxy({}, {
  get: (_, k) => S().extension_prompts?.[k],
  set: (_, k, v) => { if (S().extension_prompts) S().extension_prompts[k] = v; return true; },
  ownKeys: () => Reflect.ownKeys(S().extension_prompts || {}),
  getOwnPropertyDescriptor: (_, k) => Object.getOwnPropertyDescriptor(S().extension_prompts || {}, k),
});
export const chat_metadata = new Proxy({}, {
  get: (_, k) => S().chat_metadata?.[k],
  set: (_, k, v) => { if (S().chat_metadata) S().chat_metadata[k] = v; return true; },
  deleteProperty: (_, k) => { if (S().chat_metadata) delete S().chat_metadata[k]; return true; },
  ownKeys: () => Reflect.ownKeys(S().chat_metadata || {}),
  getOwnPropertyDescriptor: (_, k) => Object.getOwnPropertyDescriptor(S().chat_metadata || {}, k),
});
export const chat = new Proxy([], {
  get: (_, k) => { const c = S().getContext?.()?.chat ?? []; const v = c[k]; return typeof v === 'function' ? v.bind(c) : v; },
  set: (_, k, v) => { const c = S().getContext?.()?.chat; if (c) c[k] = v; return true; },
  has: (_, k) => k in (S().getContext?.()?.chat ?? []),
  ownKeys: () => Reflect.ownKeys(S().getContext?.()?.chat ?? []),
  getOwnPropertyDescriptor: (_, k) => Object.getOwnPropertyDescriptor(S().getContext?.()?.chat ?? [], k),
});
export const characters = new Proxy([], {
  get: (_, k) => { const c = S().getContext?.()?.characters ?? []; const v = c[k]; return typeof v === 'function' ? v.bind(c) : v; },
  has: (_, k) => k in (S().getContext?.()?.characters ?? []),
  ownKeys: () => Reflect.ownKeys(S().getContext?.()?.characters ?? []),
  getOwnPropertyDescriptor: (_, k) => Object.getOwnPropertyDescriptor(S().getContext?.()?.characters ?? [], k),
});
export const MAX_INJECTION_DEPTH = 9999;
export const this_chid = 0;
export const name1 = 'User';
export const name2 = 'Assistant';
export const main_api = 'openai';
export const online_status = 'connected';
export const is_send_press = false;
export const default_avatar = '/img/ai4.png';
export const default_user_avatar = '/img/user-default.png';
export const system_avatar = '/img/five.png';
export const user_avatar = '';
export const system_message_types = { GENERIC: 'generic', WELCOME: 'welcome', HELP: 'help', NARRATOR: 'narrator' };
export const activateSendButtons = () => {};
export const deactivateSendButtons = () => {};
export const addOneMessage = (...a) => S().addOneMessage?.(...a);
export const baseChatReplace = (v) => String(v ?? '');
export const cleanUpMessage = (v) => String(v ?? '');
export const clearChat = async () => {};
export const countOccurrences = (str, sub) => (sub ? String(str ?? '').split(String(sub)).length - 1 : 0);
export const deleteCharacter = async () => {};
export const getBiasStrings = () => ({});
export const getCharacterCardFields = () => S().getCharacterCardFields?.() ?? {};
export const getCharacters = async () => S().getContext?.()?.characters ?? [];
export const getCurrentChatId = () => S().getContext?.()?.chatId ?? undefined;
export const getExtensionPromptRoleByName = (r) => ({ system: 0, user: 1, assistant: 2 }[String(r).toLowerCase()] ?? 0);
export const getMaxContextSize = () => S().getMaxContextSize?.() ?? 32768;
export const getOneCharacter = async (id) => (S().getContext?.()?.characters ?? [])[Number(id)];
export const getPastCharacterChats = async () => [];
export const getThumbnailUrl = (_type, file) => (file ? `/api/avatars/${encodeURIComponent(file)}` : '');
export const isOdd = (n) => Math.abs(Number(n)) % 2 === 1;
export const messageFormatting = (...a) => S().messageFormatting?.(...a) ?? String(a[0] ?? '');
export const parseMesExamples = (s) => (s ? String(s).split('<START>').filter(Boolean) : []);
export const printCharacters = async () => {};
export const printMessages = async (...a) => S().printMessages?.(...a);
export const reloadMarkdownProcessor = (...a) => S().reloadMarkdownProcessor?.(...a) ?? { makeHtml: (s) => String(s ?? '') };
export const scrollChatToBottom = (...a) => S().scrollChatToBottom?.(...a);
export const selectCharacterById = async () => {};
export const setGenerationProgress = () => {};
export const setUserName = () => {};
export const showSwipeButtons = () => {};
export const unshallowCharacter = async () => {};
export default { eventSource, event_types, getContext, saveSettingsDebounced, setExtensionPrompt, substituteParams, getRequestHeaders };
"#,
        ),
        "extensions" => Some(
            r#"const S = () => window.__RST_ST_SHIM__ || {};
export const extensionTypes = { GLOBAL: 'global', LOCAL: 'local', SYSTEM: 'system' };
export const extension_settings = new Proxy({}, {
  get: (_, k) => S().extension_settings?.[k],
  set: (_, k, v) => { if (S().extension_settings) S().extension_settings[k] = v; return true; },
  has: (_, k) => !!(S().extension_settings && k in S().extension_settings),
  ownKeys: () => Reflect.ownKeys(S().extension_settings || {}),
  getOwnPropertyDescriptor: (_, k) => Object.getOwnPropertyDescriptor(S().extension_settings || {}, k),
});
export const getContext = (...a) => S().getContext?.(...a);
export const saveMetadataDebounced = (...a) => S().saveMetadata?.(...a);
export const renderExtensionTemplateAsync = async (extPath, tplName, tplData) => {
  const cleanExt = String(extPath ?? '').replace(/^\/+|\/+$/g, '');
  const cleanTpl = String(tplName ?? '').replace(/^\/+/, '').replace(/\.html$/i, '');
  const res = await fetch(`/scripts/extensions/${cleanExt}/${cleanTpl}.html`, { credentials: 'same-origin' });
  if (!res.ok) return '';
  let html = await res.text();
  if (tplData && window.Handlebars?.compile) {
    try { html = window.Handlebars.compile(html)(tplData); } catch { /* fallback to raw */ }
  }
  return html.replace(/^\s*(?:<!--[\s\S]*?-->\s*)+/, '').trim();
};
export const writeExtensionField = async () => {};
export const modules = [];
export const getApiUrl = () => '';
export const doExtrasFetch = async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
export default { extensionTypes, extension_settings, getContext, renderExtensionTemplateAsync, saveMetadataDebounced, modules, getApiUrl, doExtrasFetch };
"#,
        ),
        "i18n" => Some(
            r#"const S = () => window.__RST_ST_SHIM__ || {};
export const getCurrentLocale = () => S().getCurrentLocale?.() ?? 'zh-CN';
export function t(strings, ...values) {
  if (Array.isArray(strings)) {
    return strings.reduce((acc, part, idx) => acc + part + (idx < values.length ? String(values[idx] ?? '') : ''), '');
  }
  return String(strings ?? '');
}
export default { getCurrentLocale, t };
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
export const event_types = new Proxy({}, {
  get: (_, k) => S().event_types?.[k] ?? String(k).toLowerCase(),
  has: (_, k) => !!(S().event_types && k in S().event_types),
  ownKeys: () => Reflect.ownKeys(S().event_types || {}),
  getOwnPropertyDescriptor: (_, k) => Object.getOwnPropertyDescriptor(S().event_types || {}, k),
});
export default { eventSource, event_types };
"#,
        ),
        "slash-commands" => Some(
            r#"const S = () => window.__RST_ST_SHIM__ || {};
export const registerSlashCommand = (...a) => S().registerSlashCommand?.(...a);
export const executeSlashCommands = (...a) => S().executeSlashCommands?.(...a);
export const executeSlashCommandsWithOptions = (...a) => S().executeSlashCommands?.(...a);
export const SlashCommandParser = {
  commands: {},
  addCommandObject: (obj) => {
    if (obj?.name) SlashCommandParser.commands[obj.name] = obj;
    return S().registerSlashCommandObj?.(obj);
  },
};
export class SlashCommand { static fromProps(p) { return p; } }
export class SlashCommandArgument { static fromProps(p) { return p; } }
export class SlashCommandNamedArgument { static fromProps(p) { return p; } }
export class SlashCommandEnumValue {
  constructor(value, description = '', type = 'enum', icon = '') {
    this.value = value; this.description = description; this.type = type; this.icon = icon;
  }
}
export const enumTypes = { command: 'command', enum: 'enum', name: 'name', number: 'number', macro: 'macro', variable: 'variable' };
export const enumIcons = new Proxy({ file: 'fa-file', preset: 'fa-sliders', world: 'fa-book', character: 'fa-user' }, { get: (t, k) => (k in t ? t[k] : '') });
export const commonEnumProviders = new Proxy({
  boolean: () => () => [
    new SlashCommandEnumValue('true', '', 'enum'),
    new SlashCommandEnumValue('false', '', 'enum'),
  ],
}, {
  get: (t, k) => (k in t ? t[k] : () => []),
});
export const ARGUMENT_TYPE = { STRING: 'string', NUMBER: 'number', BOOLEAN: 'boolean', LIST: 'list', DICTIONARY: 'dictionary', SUBCOMMAND: 'subcommand', RANGE: 'range' };
export default { registerSlashCommand, executeSlashCommands, executeSlashCommandsWithOptions, SlashCommandParser, SlashCommand, SlashCommandArgument, SlashCommandNamedArgument, SlashCommandEnumValue, commonEnumProviders, enumTypes, enumIcons, ARGUMENT_TYPE };
"#,
        ),
        "popup" => Some(
            r#"const S = () => window.__RST_ST_SHIM__ || {};
export const POPUP_TYPE = { TEXT: 1, CONFIRM: 2, INPUT: 3, DISPLAY: 4 };
export const POPUP_RESULT = { AFFIRMATIVE: 1, NEGATIVE: 0, CANCELLED: null };
export const callGenericPopup = (...a) => S().callGenericPopup?.(...a);
export class Popup {
  constructor(content, type = POPUP_TYPE.TEXT, inputValue = '', options = {}) {
    this.content = content;
    this.type = type;
    this.inputValue = inputValue;
    this.options = options || {};
    this.result = undefined;
    this.value = undefined;
    this.dlg = null;
    this._ctrl = null;
  }
  async show() {
    const create = S().createPopupController;
    if (typeof create === 'function') {
      this._ctrl = create(this.content, this.type, this.inputValue, this.options, this);
      this.dlg = this._ctrl?.dlg ?? null;
      const res = await this._ctrl.promise;
      this.result = res;
      this.value = res;
      return res;
    }
    const res = await S().callGenericPopup?.(this.content, this.type, this.inputValue, this.options);
    this.result = res;
    this.value = res;
    return res;
  }
  async complete(value) { return this._ctrl?.complete?.(value); }
  async completeAffirmative() { return this.complete(POPUP_RESULT.AFFIRMATIVE); }
  async completeNegative() { return this.complete(POPUP_RESULT.NEGATIVE); }
  async completeCancelled() { return this.complete(POPUP_RESULT.CANCELLED); }
}
export default { callGenericPopup, Popup, POPUP_TYPE, POPUP_RESULT };
"#,
        ),
        "utils" => Some(
            r#"const S = () => window.__RST_ST_SHIM__ || {};
export const getContext = (...a) => S().getContext?.(...a);
export const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const delay = (ms) => new Promise((r) => setTimeout(r, ms));
export const uuidv4 = () => (crypto?.randomUUID ? crypto.randomUUID() : String(Date.now()));
export const regexFromString = (raw) => { try { const m = /^\/(.+)\/([gimsuy]*)$/.exec(String(raw)); return m ? new RegExp(m[1], m[2]) : new RegExp(String(raw), 'g'); } catch { return null; } };
export class Stopwatch {
  constructor() { this._start = performance.now(); }
  start() { this._start = performance.now(); return this; }
  stop() { return performance.now() - this._start; }
  get elapsed() { return performance.now() - this._start; }
}
export const download = (content, fileName, contentType = 'application/octet-stream') => {
  const blob = content instanceof Blob ? content : new Blob([content], { type: contentType });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fileName || 'download.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
export const ensureImageFormatSupported = async (file) => file;
export const getBase64Async = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result ?? ''));
  reader.onerror = reject;
  reader.readAsDataURL(file);
});
export const getCharaFilename = (_chid, opts) => opts?.manualAvatarKey || '';
export const getImageSizeFromDataURL = (url) => new Promise((resolve) => {
  const img = new Image();
  img.onload = () => resolve({ width: img.naturalWidth || 512, height: img.naturalHeight || 512 });
  img.onerror = () => resolve({ width: 512, height: 512 });
  img.src = url;
});
export const getSanitizedFilename = (name) => String(name ?? '').replace(/[<>:"/\\|?*]+/g, '_');
export const getStringHash = (str) => {
  let h = 0; const s = String(str ?? '');
  for (let i = 0; i < s.length; i++) { h = ((h << 5) - h + s.charCodeAt(i)) | 0; }
  return h;
};
export const isDataURL = (s) => /^data:[^;]+;base64,/i.test(String(s ?? ''));
export const isTrueBoolean = (v) => v === true || String(v).toLowerCase() === 'true';
export const isFalseBoolean = (v) => v === false || String(v).toLowerCase() === 'false';
export const onlyUnique = (val, idx, arr) => arr.indexOf(val) === idx;
export const extractTextFromHTML = (html) => {
  try { const d = new DOMParser().parseFromString(String(html ?? ''), 'text/html'); return d.body?.textContent ?? ''; } catch { return String(html ?? ''); }
};
export const trimToEndSentence = (s) => String(s ?? '');
export const trimToStartSentence = (s) => String(s ?? '');
export const bufferToBase64 = (buf) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
};
export const saveBase64AsFile = async () => '';
export const showFontAwesomePicker = async () => null;
export default { Stopwatch, debounce, delay, download, ensureImageFormatSupported, extractTextFromHTML, getBase64Async, getCharaFilename, getImageSizeFromDataURL, getSanitizedFilename, getStringHash, isDataURL, isTrueBoolean, isFalseBoolean, onlyUnique, trimToEndSentence, trimToStartSentence, bufferToBase64, saveBase64AsFile, showFontAwesomePicker, uuidv4, regexFromString };
"#,
        ),
        "world-info" => Some(
            r#"const S = () => window.__RST_ST_SHIM__ || {};
export const DEFAULT_DEPTH = 4;
export const DEFAULT_WEIGHT = 100;
export const METADATA_KEY = 'world_info';
export const wi_anchor_position = { before: 0, after: 1 };
export const world_info_logic = { AND_ANY: 0, NOT_ALL: 1, NOT_ANY: 2, AND_ALL: 3 };
export const world_info_position = { before: 0, after: 1, ANTop: 2, ANBottom: 3, atDepth: 4, EMTop: 5, EMBottom: 6, outlet: 7 };
export const world_info_include_names = true;
export const world_info = {};
export const selected_world_info = [];
export const world_names = new Proxy([], {
  get: (_, k) => { const w = S().world_names ?? []; const v = w[k]; return typeof v === 'function' ? v.bind(w) : v; },
});
export const parseRegexFromString = (raw) => { try { const m = /^\/(.+)\/([gimsuy]*)$/.exec(String(raw)); return m ? new RegExp(m[1], m[2]) : null; } catch { return null; } };
export const newWorldInfoEntryTemplate = () => ({ uid: 0, key: [], keysecondary: [], comment: '', content: '', constant: false, selective: true, order: 100, position: 0, disable: false, probability: 100, useProbability: true, depth: 4 });
export const loadWorldInfo = async () => ({ entries: {} });
export const saveWorldInfo = async () => {};
export const createNewWorldInfo = async () => true;
export const deleteWorldInfo = async () => true;
export const getWorldInfoPrompt = async () => ({ worldInfoString: '', worldInfoBefore: '', worldInfoAfter: '', worldInfoExamples: [], worldInfoDepth: [] });
export const getWorldInfoSettings = () => ({});
export const convertCharacterBook = (book) => book || { entries: {} };
export const setWorldInfoButtonClass = () => {};
export default { DEFAULT_DEPTH, DEFAULT_WEIGHT, METADATA_KEY, selected_world_info, world_names, world_info, loadWorldInfo, saveWorldInfo, createNewWorldInfo, deleteWorldInfo, getWorldInfoPrompt, getWorldInfoSettings, newWorldInfoEntryTemplate, parseRegexFromString };
"#,
        ),
        "openai" => Some(
            r#"const S = () => window.__RST_ST_SHIM__ || {};
export const oai_settings = new Proxy({}, {
  get: (_, k) => S().oai_settings?.[k],
  set: (_, k, v) => { if (S().oai_settings) S().oai_settings[k] = v; return true; },
  ownKeys: () => Reflect.ownKeys(S().oai_settings || {}),
  getOwnPropertyDescriptor: (_, k) => Object.getOwnPropertyDescriptor(S().oai_settings || {}, k),
});
export const proxies = [];
export class Message { constructor(role = 'user', content = '', identifier = '') { this.role = role; this.content = content; this.identifier = identifier; } }
export class MessageCollection { constructor() { this.collection = []; } add(m) { this.collection.push(m); } getChat() { return this.collection; } }
export class ChatCompletion { constructor() { this.messages = new MessageCollection(); } }
export const promptManager = {
  getPromptCollection: () => ({ collection: [] }),
  getPromptById: () => undefined,
  getPromptOrderForCharacter: () => [],
  serviceSettings: oai_settings,
};
export const getChatCompletionModel = () => S().getChatCompletionModel?.() ?? '';
export const getStreamingReply = async () => '';
export const isImageInliningSupported = () => true;
export const prepareOpenAIMessages = async () => [];
export const sendOpenAIRequest = async () => ({});
export const setOpenAIMessageExamples = () => {};
export const setOpenAIMessages = () => {};
export const setupChatCompletionPromptManager = () => promptManager;
export const tryParseStreamingError = () => null;
export default { oai_settings, promptManager, proxies, ChatCompletion, Message, MessageCollection, getChatCompletionModel, sendOpenAIRequest };
"#,
        ),
        "power-user" => Some(
            r#"const S = () => window.__RST_ST_SHIM__ || {};
export const power_user = new Proxy({}, {
  get: (_, k) => S().power_user?.[k],
  set: (_, k, v) => { if (S().power_user) S().power_user[k] = v; return true; },
  ownKeys: () => Reflect.ownKeys(S().power_user || {}),
  getOwnPropertyDescriptor: (_, k) => Object.getOwnPropertyDescriptor(S().power_user || {}, k),
});
export const persona_description_positions = { IN_PROMPT: 0, TOP_AN: 2, BOTTOM_AN: 3, AT_DEPTH: 4, NONE: 9 };
export const flushEphemeralStoppingStrings = () => {};
export const applyPowerUserSettings = () => {};
export const getContextSettings = () => ({ story_string: '', example_separator: '***', chat_start: '***' });
export const loadPowerUserSettings = () => power_user;
export const registerDebugFunction = () => {};
export default { power_user, persona_description_positions, flushEphemeralStoppingStrings, applyPowerUserSettings, getContextSettings, loadPowerUserSettings, registerDebugFunction };
"#,
        ),
        "lib" => Some(
            r#"const L = () => window.__RST_ST_LIB__ || {};
export const lodash = new Proxy(function (...a) { return L().lodash?.(...a); }, { get: (_, k) => L().lodash?.[k] });
export const Fuse = new Proxy(function (...a) { return L().Fuse ? new (L().Fuse)(...a) : null; }, {
  construct: (_, a) => new (L().Fuse)(...a),
  get: (_, k) => L().Fuse?.[k],
});
export const DOMPurify = new Proxy({}, { get: (_, k) => { const d = L().DOMPurify; const v = d?.[k]; return typeof v === 'function' ? v.bind(d) : v; } });
export const hljs = new Proxy({}, { get: (_, k) => { const h = L().hljs || window.hljs; const v = h?.[k]; return typeof v === 'function' ? v.bind(h) : v; } });
export const localforage = new Proxy({}, { get: (_, k) => { const lf = L().localforage; const v = lf?.[k]; return typeof v === 'function' ? v.bind(lf) : v; } });
export const Handlebars = new Proxy({}, { get: (_, k) => { const hb = L().Handlebars; const v = hb?.[k]; return typeof v === 'function' ? v.bind(hb) : v; } });
export const Bowser = new Proxy({}, { get: (_, k) => { const b = L().Bowser; const v = b?.[k]; return typeof v === 'function' ? v.bind(b) : v; } });
export const DiffMatchPatch = new Proxy(function () {}, { construct: (_, a) => new (L().DiffMatchPatch)(...a), get: (_, k) => L().DiffMatchPatch?.[k] });
export const showdown = new Proxy({}, { get: (_, k) => L().showdown?.[k] });
export const moment = new Proxy(function (...a) { return L().moment?.(...a); }, { get: (_, k) => L().moment?.[k] });
export const seedrandom = (...a) => L().seedrandom?.(...a);
export const Popper = new Proxy({}, { get: (_, k) => L().Popper?.[k] });
export const morphdom = (...a) => L().morphdom?.(...a);
export const slideToggle = (...a) => L().slideToggle?.(...a);
export const yaml = new Proxy({}, { get: (_, k) => { const y = L().yaml; const v = y?.[k]; return typeof v === 'function' ? v.bind(y) : v; } });
export const gzipSync = (...a) => L().gzipSync?.(...a);
export const gzip = (...a) => L().gzip?.(...a);
export const sha256 = new Proxy(function (...a) { return L().sha256?.(...a); }, { get: (_, k) => L().sha256?.[k] });
export const css = { parse: () => ({ stylesheet: { rules: [] } }), stringify: () => '' };
export const isProbablyReaderable = () => false;
export class Readability { constructor(doc) { this.doc = doc; } parse() { return null; } }
export const SVGInject = async () => {};
export const droll = { roll: () => ({ total: 1, rolls: [1], modifier: 0 }) };
export const chalk = new Proxy((s) => String(s ?? ''), { get: () => (s) => String(s ?? '') });
export const chevrotain = {};
export default { lodash, Fuse, DOMPurify, hljs, localforage, Handlebars, css, Bowser, DiffMatchPatch, Readability, isProbablyReaderable, SVGInject, showdown, moment, seedrandom, Popper, droll, morphdom, slideToggle, chalk, yaml, chevrotain, gzipSync, gzip, sha256 };
"#,
        ),
        "f-localStorage" => Some(
            r#"export const LoadLocal = (key) => { try { return window.localStorage.getItem(String(key)); } catch { return null; } };
export const SaveLocal = (key, val) => { try { window.localStorage.setItem(String(key), String(val)); } catch {} };
export const LoadLocalBool = (key) => LoadLocal(key) === 'true';
export const LoadLocalInt = (key) => { const n = parseInt(LoadLocal(key) ?? '', 10); return Number.isNaN(n) ? 0 : n; };
export const LoadLocalFloat = (key) => { const n = parseFloat(LoadLocal(key) ?? ''); return Number.isNaN(n) ? 0 : n; };
export const DeleteLocal = (key) => { try { window.localStorage.removeItem(String(key)); } catch {} };
export default { LoadLocal, SaveLocal, LoadLocalBool, LoadLocalInt, LoadLocalFloat, DeleteLocal };
"#,
        ),
        "group-chats" => Some(
            r#"const S = () => window.__RST_ST_SHIM__ || {};
export let selected_group = null;
export const groups = new Proxy([], {
  get: (_, k) => { const g = S().groups ?? []; const v = g[k]; return typeof v === 'function' ? v.bind(g) : v; },
  has: (_, k) => k in (S().groups ?? []),
  ownKeys: () => Reflect.ownKeys(S().groups ?? []),
  getOwnPropertyDescriptor: (_, k) => Object.getOwnPropertyDescriptor(S().groups ?? [], k),
});
export const is_group_generating = false;
export const saveGroupChat = async (...a) => S().saveChat?.(...a);
export const getGroupPastChats = async () => [];
export const getGroupMembers = () => [];
export const openGroupById = async () => {};
export default { selected_group, groups, is_group_generating, saveGroupChat, getGroupPastChats, getGroupMembers, openGroupById };
"#,
        ),
        "regex-engine" => Some(
            r#"const S = () => window.__RST_ST_SHIM__ || {};
export const regex_placement = { MD_DISPLAY: 0, USER_INPUT: 1, AI_OUTPUT: 2, SLASH_COMMAND: 3, WORLD_INFO: 5, REASONING: 6 };
export const getRegexedString = (...a) => S().getRegexedString?.(...a) ?? String(a[0] ?? '');
export default { regex_placement, getRegexedString };
"#,
        ),
        "preset-manager" => Some(
            r#"const S = () => window.__RST_ST_SHIM__ || {};
export const getPresetManager = (apiId = 'openai') => S().getPresetManager?.(apiId) ?? {
  getPresetList: () => ({ presets: [], preset_names: {} }),
  getAllPresets: () => [],
  getSelectedPresetName: () => '',
  getSelectedPreset: () => ({ extensions: {}, prompts: [], prompt_order: [] }),
  findPreset: () => undefined,
  getPresetExtension: () => '.json',
  savePreset: async () => {},
  deletePreset: async () => {},
  selectPreset: async () => {},
  select: async () => {},
};
export default { getPresetManager };
"#,
        ),
        "macros" => Some(
            r#"const S = () => window.__RST_ST_SHIM__ || {};
export const MacrosParser = {
  registerMacro: (key, val) => S().registerMacro?.(key, val),
  unregisterMacro: (key) => S().unregisterMacro?.(key),
  populateEnv: () => ({}),
};
export const getLastMessageId = () => Math.max(-1, (S().getContext?.()?.chat?.length ?? 0) - 1);
export default { MacrosParser, getLastMessageId };
"#,
        ),
        "RossAscends-mods" => Some(
            r#"export const isMobile = () => (typeof window !== 'undefined' ? window.innerWidth < 768 : false);
export const favsToHotswap = () => {};
export default { isMobile, favsToHotswap };
"#,
        ),
        "user" => Some(
            r#"export const isAdmin = () => true;
export default { isAdmin };
"#,
        ),
        "authors-note" => Some(
            r#"export const NOTE_MODULE_NAME = 'note';
export const metadata_keys = { prompt: 'note_prompt', interval: 'note_interval', depth: 'note_depth', position: 'note_position', role: 'note_role' };
export const shouldWIAddPrompt = () => false;
export default { NOTE_MODULE_NAME, metadata_keys, shouldWIAddPrompt };
"#,
        ),
        "PromptManager" => Some(
            r#"export class Prompt { constructor(props = {}) { Object.assign(this, props); } }
export class PromptCollection { constructor(list = []) { this.collection = [...list]; } add(p) { this.collection.push(p); } }
export default { Prompt, PromptCollection };
"#,
        ),
        "reasoning" => Some(
            r#"export const extractReasoningFromData = () => '';
export default { extractReasoningFromData };
"#,
        ),
        "sse-stream" => Some(
            r#"export const getEventSourceStream = () => (typeof TransformStream !== 'undefined' ? new TransformStream() : null);
export default { getEventSourceStream };
"#,
        ),
        "personas" => Some(
            r#"export const user_avatar = '';
export const getUserAvatar = () => '';
export const getUserAvatars = async () => [];
export const setUserAvatar = async () => {};
export default { user_avatar, getUserAvatar, getUserAvatars, setUserAvatar };
"#,
        ),
        "tokenizers" => Some(
            r#"export const getTokenCountAsync = async (text) => Math.ceil(String(text ?? '').length / 3);
export default { getTokenCountAsync };
"#,
        ),
        "secrets" => Some(
            r#"export const SECRET_KEYS = new Proxy({
  OPENAI: 'api_key_openai',
  CLAUDE: 'api_key_claude',
  OPENROUTER: 'api_key_openrouter',
  MAKERSUITE: 'api_key_makersuite',
  SERPAPI: 'api_key_serpapi',
  TAVILY: 'api_key_tavily',
  SERPER: 'api_key_serper',
  CUSTOM: 'api_key_custom',
}, { get: (t, k) => (k in t ? t[k] : `api_key_${String(k).toLowerCase()}`) });
export const secret_state = {};
export const writeSecret = async () => {};
export const findSecret = async () => null;
export const readSecretState = async () => secret_state;
export default { SECRET_KEYS, secret_state, writeSecret, findSecret, readSecretState };
"#,
        ),
        "chats" => Some(
            r#"export const appendFileContent = async () => {};
export const uploadFileAttachment = async () => '';
export default { appendFileContent, uploadFileAttachment };
"#,
        ),
        "textgen-settings" => Some(
            r#"export const textgen_types = { OOBA: 'ooba', KOBOLDCPP: 'koboldcpp', LLAMACPP: 'llamacpp', TABBY: 'tabby', VLLM: 'vllm' };
export const textgenerationwebui_settings = {};
export default { textgen_types, textgenerationwebui_settings };
"#,
        ),
        "generic" => Some(
            r#"const S = () => window.__RST_ST_SHIM__ || {};
export const getContext = (...a) => S().getContext?.(...a);
export default {};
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
                branch: None,
                commit_sha: None,
                installed_at: 0,
            })
    } else {
        ExtInstallMeta {
            enabled: true,
            source_url: None,
            branch: None,
            commit_sha: None,
            installed_at: 0,
        }
    };

    let effective_source_url = meta
        .source_url
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            let hp = manifest.home_page.trim();
            if hp.starts_with("http://") || hp.starts_with("https://") {
                Some(hp.to_string())
            } else {
                None
            }
        });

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
        source_url: effective_source_url,
        branch: meta.branch,
        commit_sha: meta.commit_sha,
        version: manifest.version,
        author: manifest.author,
        js_entry: js_rel.map(|f| format!("/scripts/extensions/third-party/{id}/{f}")),
        css_entry: css_rel.map(|f| format!("/scripts/extensions/third-party/{id}/{f}")),
        loading_order: manifest.loading_order,
        installed_at: meta.installed_at,
    })
}

pub fn get_installed_extension(
    paths: &AppPaths,
    id: &str,
) -> Result<Option<InstalledExtension>, String> {
    let dir = safe_ext_dir(paths, id)?;
    if !dir.is_dir() {
        return Ok(None);
    }
    Ok(read_extension_dir(&dir, id))
}

/// Extracts a ZIP archive (e.g. GitHub repo archive or local extension ZIP) into
/// `paths.third_party_extensions_dir()/<ext_id>`, automatically stripping a single top-level wrapper folder.
pub fn install_extension_from_zip(
    paths: &AppPaths,
    ext_id_hint: &str,
    source_url: Option<String>,
    zip_bytes: &[u8],
) -> Result<InstalledExtension, String> {
    install_extension_from_zip_with_meta(
        paths,
        ext_id_hint,
        source_url,
        None,
        None,
        None,
        zip_bytes,
    )
}

pub fn install_extension_from_zip_with_meta(
    paths: &AppPaths,
    ext_id_hint: &str,
    source_url: Option<String>,
    branch: Option<String>,
    commit_sha: Option<String>,
    preserve_enabled: Option<bool>,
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

    let existing_enabled = if let Some(v) = preserve_enabled {
        v
    } else {
        let old_meta = paths
            .third_party_extensions_dir()
            .join(&ext_id)
            .join(".rst-ext.json");
        std::fs::read_to_string(&old_meta)
            .ok()
            .and_then(|s| serde_json::from_str::<ExtInstallMeta>(&s).ok())
            .map(|m| m.enabled)
            .unwrap_or(true)
    };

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
        enabled: existing_enabled,
        source_url,
        branch,
        commit_sha,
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
                branch: None,
                commit_sha: None,
                installed_at: chrono::Utc::now().timestamp(),
            },
        )
    } else {
        ExtInstallMeta {
            enabled,
            source_url: None,
            branch: None,
            commit_sha: None,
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

/// Converts a GitHub / GitLab repo URL or ZIP URL into `(ext_id_hint, branch_opt, zip_url)` candidates.
pub fn repo_zip_candidates(
    repo_url: &str,
    branch: Option<&str>,
) -> Vec<(String, Option<String>, String)> {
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
        return vec![(
            hint,
            branch
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string),
            cleaned.to_string(),
        )];
    }

    let parts: Vec<&str> = cleaned.split('/').collect();
    if cleaned.contains("github.com") && parts.len() >= 5 {
        let owner = parts[parts.len() - 2];
        let repo = parts[parts.len() - 1];
        if let Some(b) = branch.map(str::trim).filter(|s| !s.is_empty()) {
            return vec![(
                repo.to_string(),
                Some(b.to_string()),
                format!("https://github.com/{owner}/{repo}/archive/refs/heads/{b}.zip"),
            )];
        }
        return vec![
            (
                repo.to_string(),
                Some("main".to_string()),
                format!("https://github.com/{owner}/{repo}/archive/refs/heads/main.zip"),
            ),
            (
                repo.to_string(),
                Some("master".to_string()),
                format!("https://github.com/{owner}/{repo}/archive/refs/heads/master.zip"),
            ),
        ];
    }

    if cleaned.contains("gitlab.com") && parts.len() >= 5 {
        let owner = parts[parts.len() - 2];
        let repo = parts[parts.len() - 1];
        if let Some(b) = branch.map(str::trim).filter(|s| !s.is_empty()) {
            return vec![(
                repo.to_string(),
                Some(b.to_string()),
                format!("https://gitlab.com/{owner}/{repo}/-/archive/{b}/{repo}-{b}.zip"),
            )];
        }
        return vec![
            (
                repo.to_string(),
                Some("main".to_string()),
                format!("https://gitlab.com/{owner}/{repo}/-/archive/main/{repo}-main.zip"),
            ),
            (
                repo.to_string(),
                Some("master".to_string()),
                format!("https://gitlab.com/{owner}/{repo}/-/archive/master/{repo}-master.zip"),
            ),
        ];
    }

    vec![(
        parts.last().copied().unwrap_or("extension").to_string(),
        branch
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string),
        if cleaned.ends_with(".zip") {
            cleaned.to_string()
        } else {
            format!("{cleaned}/archive.zip")
        },
    )]
}

/// Converts a GitHub repo URL into downloadable `(hint, zip_url)` candidates.
pub fn github_zip_candidates(repo_url: &str, branch: Option<&str>) -> Vec<(String, String)> {
    repo_zip_candidates(repo_url, branch)
        .into_iter()
        .map(|(hint, _, url)| (hint, url))
        .collect()
}

/// Returns candidate `(branch_opt, raw_manifest_url, optional_commit_sha_api_url)` tuples
/// for checking whether a remote extension repository has a newer version or commit.
pub fn remote_manifest_candidates(
    repo_url: &str,
    branch: Option<&str>,
) -> Vec<(Option<String>, String, Option<String>)> {
    let cleaned = repo_url
        .trim()
        .trim_end_matches('/')
        .trim_end_matches(".git");
    let parts: Vec<&str> = cleaned.split('/').collect();
    let branches: Vec<&str> = match branch.map(str::trim).filter(|s| !s.is_empty()) {
        Some(b) => vec![b],
        None => vec!["main", "master"],
    };

    if cleaned.contains("github.com") && parts.len() >= 5 {
        let owner = parts[parts.len() - 2];
        let repo = parts[parts.len() - 1];
        let mut out = Vec::new();
        // Order mirror-first across branches: fast path hits raw.githubusercontent.com;
        // if raw.githubusercontent.com is unreachable without a proxy, jsDelivr / github.com /
        // GitHub Contents API automatically serve as fallbacks.
        for b in &branches {
            out.push((
                Some((*b).to_string()),
                format!("https://raw.githubusercontent.com/{owner}/{repo}/{b}/manifest.json"),
                Some(format!(
                    "https://api.github.com/repos/{owner}/{repo}/commits/{b}"
                )),
            ));
        }
        for b in &branches {
            out.push((
                Some((*b).to_string()),
                format!("https://cdn.jsdelivr.net/gh/{owner}/{repo}@{b}/manifest.json"),
                Some(format!(
                    "https://api.github.com/repos/{owner}/{repo}/commits/{b}"
                )),
            ));
        }
        for b in &branches {
            out.push((
                Some((*b).to_string()),
                format!("https://github.com/{owner}/{repo}/raw/refs/heads/{b}/manifest.json"),
                Some(format!(
                    "https://api.github.com/repos/{owner}/{repo}/commits/{b}"
                )),
            ));
        }
        for b in &branches {
            out.push((
                Some((*b).to_string()),
                format!(
                    "https://api.github.com/repos/{owner}/{repo}/contents/manifest.json?ref={b}"
                ),
                Some(format!(
                    "https://api.github.com/repos/{owner}/{repo}/commits/{b}"
                )),
            ));
        }
        return out;
    }

    if cleaned.contains("gitlab.com") && parts.len() >= 5 {
        let owner = parts[parts.len() - 2];
        let repo = parts[parts.len() - 1];
        return branches
            .into_iter()
            .map(|b| {
                (
                    Some(b.to_string()),
                    format!("https://gitlab.com/{owner}/{repo}/-/raw/{b}/manifest.json"),
                    None,
                )
            })
            .collect();
    }

    if cleaned.starts_with("http://") || cleaned.starts_with("https://") {
        // Generic / self-hosted HTTP repository base (also used in E2E tests)
        let manifest_url = if cleaned.ends_with("/manifest.json") {
            cleaned.to_string()
        } else {
            format!("{cleaned}/manifest.json")
        };
        return vec![(
            branch
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string),
            manifest_url,
            None,
        )];
    }

    Vec::new()
}

/// Compares two version strings (`4.13.2` vs `4.13.1`, `v2.10.0` vs `2.2.20`).
/// Returns `true` when `remote` is strictly newer than `local` (or differs when non-numeric).
pub fn version_is_newer(remote: &str, local: &str) -> bool {
    let r = remote.trim().trim_start_matches(['v', 'V']);
    let l = local.trim().trim_start_matches(['v', 'V']);
    if r.is_empty() {
        return false;
    }
    if l.is_empty() {
        return true;
    }
    if r == l {
        return false;
    }

    let parse_nums = |s: &str| -> Option<Vec<u64>> {
        let core = s.split(['-', '+']).next().unwrap_or(s);
        let nums: Option<Vec<u64>> = core.split('.').map(|p| p.parse::<u64>().ok()).collect();
        nums.filter(|v| !v.is_empty())
    };

    if let (Some(rn), Some(ln)) = (parse_nums(r), parse_nums(l)) {
        let max_len = rn.len().max(ln.len());
        for i in 0..max_len {
            let rv = *rn.get(i).unwrap_or(&0);
            let lv = *ln.get(i).unwrap_or(&0);
            if rv != lv {
                return rv > lv;
            }
        }
        return r != l;
    }

    r != l
}

#[cfg(test)]
mod tests {
    use super::{
        rewrite_legacy_st_imports, rewrite_legacy_st_imports_for_file,
        serve_st_shim_module_with_needs,
    };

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

    #[test]
    fn rewrites_minified_vite_imports_and_preserves_intra_extension_parent_imports() {
        let src = r#"import{Stopwatch as e,delay as t,uuidv4 as d}from"../../../../../scripts/utils.js";import{getCurrentLocale as f,t as p}from"../../../../../scripts/i18n.js";import{getRegexedString as r,regex_placement as rp}from"../../../../../scripts/extensions/regex/engine.js";import{Mode as dn,createJSONEditor as pn}from"../lib/jsoneditor.js";import{someBrandNewFutureHelper as x}from"../../../../../scripts/brand-new.js";"#;
        let out = rewrite_legacy_st_imports_for_file(src, "dist/index.js");
        assert!(out.contains(r#"from"/compat/st-shim/utils.js""#));
        assert!(out.contains(r#"from"/compat/st-shim/i18n.js""#));
        assert!(out.contains(r#"from"/compat/st-shim/regex-engine.js""#));
        // `../lib/jsoneditor.js` from `dist/index.js` stays inside the extension directory!
        assert!(out.contains(r#"from"../lib/jsoneditor.js""#));
        // Unknown future ST core module maps to generic shim with `?need=` stubbing
        assert!(out.contains(r#"from"/compat/st-shim/generic.js?need=someBrandNewFutureHelper""#));

        let synth = serve_st_shim_module_with_needs(
            "generic.js",
            &["someBrandNewFutureHelper".to_string()],
        )
        .expect("generic shim");
        assert!(synth.contains("export const someBrandNewFutureHelper ="));
    }

    #[test]
    fn rewrites_root_lib_group_chats_and_local_storage_imports() {
        let src = r#"
import { DOMPurify, Bowser, slideToggle } from '/lib.js';
import { saveGroupChat, selected_group } from '/scripts/group-chats.js';
import { LoadLocal, SaveLocal, LoadLocalBool } from '/scripts/f-localStorage.js';
import { generateRaw, saveChat, getSlideToggleOptions } from '/script.js';
"#;
        let out = rewrite_legacy_st_imports_for_file(src, "services/appFuncManager.js");
        assert!(out.contains("from '/compat/st-shim/lib.js'"));
        assert!(out.contains("from '/compat/st-shim/group-chats.js'"));
        assert!(out.contains("from '/compat/st-shim/f-localStorage.js'"));
        assert!(out.contains("from '/compat/st-shim/script.js'"));
        assert!(!out.contains("?need="));
    }

    #[test]
    fn compares_semver_extension_versions_accurately() {
        use super::version_is_newer;
        assert!(version_is_newer("4.13.2", "4.13.1"));
        assert!(version_is_newer("v2.10.0", "2.2.20"));
        assert!(!version_is_newer("4.13.1", "4.13.1"));
        assert!(!version_is_newer("4.13.0", "4.13.1"));
        assert!(version_is_newer("1.0.0", ""));
    }

    #[test]
    fn generates_multi_mirror_github_manifest_candidates() {
        use super::remote_manifest_candidates;
        let list = remote_manifest_candidates(
            "https://github.com/muyoou/st-memory-enhancement",
            Some("master"),
        );
        assert_eq!(list.len(), 4);
        assert!(list[0].1.starts_with("https://raw.githubusercontent.com/"));
        assert!(list[1].1.starts_with("https://cdn.jsdelivr.net/gh/"));
        assert!(list[2].1.starts_with("https://github.com/"));
        assert!(list[3].1.starts_with("https://api.github.com/repos/"));
    }

    #[test]
    fn rewrites_depth3_st_core_imports_and_unknown_core_modules() {
        let src = r#"
import { SECRET_KEYS, writeSecret } from '../../../secrets.js';
import { uploadFileAttachment } from '../../../chats.js';
import { textgen_types } from '../../../textgen-settings.js';
import { futureCoreHelper } from '../../../future-st-core-module.js';
"#;
        let out = rewrite_legacy_st_imports_for_file(src, "index.js");
        assert!(out.contains("from '/compat/st-shim/secrets.js'"));
        assert!(out.contains("from '/compat/st-shim/chats.js'"));
        assert!(out.contains("from '/compat/st-shim/textgen-settings.js'"));
        assert!(out.contains("from '/compat/st-shim/generic.js?need=futureCoreHelper'"));
    }
}
