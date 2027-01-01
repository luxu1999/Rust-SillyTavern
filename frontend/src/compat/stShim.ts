import { api } from '@/api/client';
import type { ExtensionPromptInjection, InstalledExtension } from '@/api/m3Client';
import type { RegexScript } from '@/api/m2Client';
import {
  createSillyTavernMarkdownConverter,
  formatSillyTavernMessageHtml,
} from '@/features/chat/messageFormatting';
import { applyDisplayRegexScripts, REGEX_PLACEMENT } from '@/features/regex/displayRegex';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useM3Store } from '@/stores/m3Store';
import { useUiStore } from '@/stores/uiStore';

export const ST_EVENT_TYPES = {
  APP_INITIALIZED: 'app_initialized',
  APP_READY: 'app_ready',
  EXTRAS_CONNECTED: 'extras_connected',
  MESSAGE_SWIPED: 'message_swiped',
  MESSAGE_SENT: 'message_sent',
  MESSAGE_RECEIVED: 'message_received',
  MESSAGE_EDITED: 'message_edited',
  MESSAGE_DELETED: 'message_deleted',
  MESSAGE_UPDATED: 'message_updated',
  MESSAGE_FILE_EMBEDDED: 'message_file_embedded',
  MESSAGE_REASONING_EDITED: 'message_reasoning_edited',
  MESSAGE_REASONING_DELETED: 'message_reasoning_deleted',
  MESSAGE_SWIPE_DELETED: 'message_swipe_deleted',
  MORE_MESSAGES_LOADED: 'more_messages_loaded',
  IMPERSONATE_READY: 'impersonate_ready',
  CHAT_CHANGED: 'chat_id_changed',
  CHAT_LOADED: 'chatLoaded',
  GENERATION_AFTER_COMMANDS: 'GENERATION_AFTER_COMMANDS',
  GENERATION_STARTED: 'generation_started',
  GENERATION_STOPPED: 'generation_stopped',
  GENERATION_ENDED: 'generation_ended',
  SD_PROMPT_PROCESSING: 'sd_prompt_processing',
  EXTENSIONS_FIRST_LOAD: 'extensions_first_load',
  EXTENSION_SETTINGS_LOADED: 'extension_settings_loaded',
  SETTINGS_LOADED: 'settings_loaded',
  SETTINGS_UPDATED: 'settings_updated',
  GROUP_UPDATED: 'group_updated',
  MOVABLE_PANELS_RESET: 'movable_panels_reset',
  SETTINGS_LOADED_BEFORE: 'settings_loaded_before',
  SETTINGS_LOADED_AFTER: 'settings_loaded_after',
  CHATCOMPLETION_SOURCE_CHANGED: 'chatcompletion_source_changed',
  CHATCOMPLETION_MODEL_CHANGED: 'chatcompletion_model_changed',
  OAI_PRESET_CHANGED_BEFORE: 'oai_preset_changed_before',
  OAI_PRESET_CHANGED_AFTER: 'oai_preset_changed_after',
  OAI_PRESET_EXPORT_READY: 'oai_preset_export_ready',
  OAI_PRESET_IMPORT_READY: 'oai_preset_import_ready',
  WORLDINFO_SETTINGS_UPDATED: 'worldinfo_settings_updated',
  WORLDINFO_UPDATED: 'worldinfo_updated',
  CHARACTER_EDITOR_OPENED: 'character_editor_opened',
  CHARACTER_EDITED: 'character_edited',
  CHARACTER_PAGE_LOADED: 'character_page_loaded',
  CHARACTER_GROUP_OVERLAY_STATE_CHANGE_BEFORE: 'character_group_overlay_state_change_before',
  CHARACTER_GROUP_OVERLAY_STATE_CHANGE_AFTER: 'character_group_overlay_state_change_after',
  USER_MESSAGE_RENDERED: 'user_message_rendered',
  CHARACTER_MESSAGE_RENDERED: 'character_message_rendered',
  FORCE_SET_BACKGROUND: 'force_set_background',
  CHAT_DELETED: 'chat_deleted',
  CHAT_CREATED: 'chat_created',
  CHAT_RENAMED: 'chat_renamed',
  GROUP_CHAT_DELETED: 'group_chat_deleted',
  GROUP_CHAT_CREATED: 'group_chat_created',
  GENERATE_BEFORE_COMBINE_PROMPTS: 'generate_before_combine_prompts',
  GENERATE_AFTER_COMBINE_PROMPTS: 'generate_after_combine_prompts',
  GENERATE_AFTER_DATA: 'generate_after_data',
  GROUP_MEMBER_DRAFTED: 'group_member_drafted',
  GROUP_WRAPPER_STARTED: 'group_wrapper_started',
  GROUP_WRAPPER_FINISHED: 'group_wrapper_finished',
  WORLD_INFO_ACTIVATED: 'world_info_activated',
  TEXT_COMPLETION_SETTINGS_READY: 'text_completion_settings_ready',
  CHAT_COMPLETION_SETTINGS_READY: 'chat_completion_settings_ready',
  CHAT_COMPLETION_PROMPT_READY: 'chat_completion_prompt_ready',
  CHARACTER_FIRST_MESSAGE_SELECTED: 'character_first_message_selected',
  CHARACTER_DELETED: 'characterDeleted',
  CHARACTER_DUPLICATED: 'character_duplicated',
  CHARACTER_RENAMED: 'character_renamed',
  CHARACTER_RENAMED_IN_PAST_CHAT: 'character_renamed_in_past_chat',
  SMOOTH_STREAM_TOKEN_RECEIVED: 'stream_token_received',
  STREAM_TOKEN_RECEIVED: 'stream_token_received',
  STREAM_REASONING_DONE: 'stream_reasoning_done',
  FILE_ATTACHMENT_DELETED: 'file_attachment_deleted',
  WORLDINFO_FORCE_ACTIVATE: 'worldinfo_force_activate',
  OPEN_CHARACTER_LIBRARY: 'open_character_library',
  ONLINE_STATUS_CHANGED: 'online_status_changed',
  IMAGE_SWIPED: 'image_swiped',
  CONNECTION_PROFILE_LOADED: 'connection_profile_loaded',
  CONNECTION_PROFILE_CREATED: 'connection_profile_created',
  CONNECTION_PROFILE_DELETED: 'connection_profile_deleted',
  CONNECTION_PROFILE_UPDATED: 'connection_profile_updated',
  TOOL_CALLS_PERFORMED: 'tool_calls_performed',
  TOOL_CALLS_RENDERED: 'tool_calls_rendered',
  CHARACTER_MANAGEMENT_DROPDOWN: 'charManagementDropdown',
  SECRET_WRITTEN: 'secret_written',
  SECRET_DELETED: 'secret_deleted',
  SECRET_ROTATED: 'secret_rotated',
  SECRET_EDITED: 'secret_edited',
  PRESET_CHANGED: 'preset_changed',
  PRESET_DELETED: 'preset_deleted',
  PRESET_RENAMED: 'preset_renamed',
  PRESET_RENAMED_BEFORE: 'preset_renamed_before',
  MAIN_API_CHANGED: 'main_api_changed',
  WORLDINFO_ENTRIES_LOADED: 'worldinfo_entries_loaded',
  WORLDINFO_SCAN_DONE: 'worldinfo_scan_done',
  MEDIA_ATTACHMENT_DELETED: 'media_attachment_deleted',
  PERSONA_CHANGED: 'persona_changed',
  PERSONA_CREATED: 'persona_created',
  PERSONA_UPDATED: 'persona_updated',
  PERSONA_RENAMED: 'persona_renamed',
  PERSONA_DELETED: 'persona_deleted',
  TTS_JOB_STARTED: 'tts_job_started',
  TTS_AUDIO_READY: 'tts_audio_ready',
  TTS_JOB_COMPLETE: 'tts_job_complete',
  ITEMIZED_PROMPTS_LOADED: 'itemized_prompts_loaded',
  ITEMIZED_PROMPTS_SAVED: 'itemized_prompts_saved',
  ITEMIZED_PROMPTS_DELETED: 'itemized_prompts_deleted',
} as const;

type EventHandler = (...args: unknown[]) => void | Promise<void>;

class StEventEmitter {
  private listenersMap = new Map<string, EventHandler[]>();

  on(event: string, fn: EventHandler) {
    const arr = this.listenersMap.get(event) ?? [];
    arr.push(fn);
    this.listenersMap.set(event, arr);
    return this;
  }

  addListener(event: string, fn: EventHandler) {
    return this.on(event, fn);
  }

  once(event: string, fn: EventHandler) {
    const wrapper: EventHandler = (...args) => {
      this.off(event, wrapper);
      return fn(...args);
    };
    return this.on(event, wrapper);
  }

  makeFirst(event: string, fn: EventHandler) {
    const arr = this.listenersMap.get(event) ?? [];
    this.listenersMap.set(event, [fn, ...arr.filter((item) => item !== fn)]);
    return this;
  }

  makeLast(event: string, fn: EventHandler) {
    const arr = this.listenersMap.get(event) ?? [];
    this.listenersMap.set(event, [...arr.filter((item) => item !== fn), fn]);
    return this;
  }

  off(event: string, fn: EventHandler) {
    const arr = this.listenersMap.get(event);
    if (!arr) return this;
    this.listenersMap.set(
      event,
      arr.filter((item) => item !== fn),
    );
    return this;
  }

  removeListener(event: string, fn: EventHandler) {
    return this.off(event, fn);
  }

  removeAllListeners(event?: string) {
    if (event === undefined) {
      this.listenersMap.clear();
    } else {
      this.listenersMap.delete(event);
    }
    return this;
  }

  listeners(event: string): EventHandler[] {
    return [...(this.listenersMap.get(event) ?? [])];
  }

  async emit(event: string, ...args: unknown[]) {
    const arr = [...(this.listenersMap.get(event) ?? [])];
    for (const fn of arr) {
      try {
        await fn(...args);
      } catch (err) {
        console.warn(`[ST-Compat] listener error on "${event}":`, err);
      }
    }
  }

  async emitAndWait(event: string, ...args: unknown[]) {
    return this.emit(event, ...args);
  }
}

export const stEventSource = new StEventEmitter();

type CustomSlashHandler = (args: Record<string, string>, value: string) => unknown | Promise<unknown>;
const customSlashHandlers = new Map<string, CustomSlashHandler>();

export function getCustomSlashHandler(name: string): CustomSlashHandler | undefined {
  return customSlashHandlers.get(name.replace(/^\//, '').toLowerCase());
}

const activeExtensionPrompts = new Map<string, ExtensionPromptInjection>();

export function getActiveExtensionPrompts(): ExtensionPromptInjection[] {
  return Array.from(activeExtensionPrompts.values()).filter((p) => p.value.trim().length > 0);
}

/**
 * Evaluates all macros registered by third-party ST extensions (`macros.registry.registerMacro` /
 * `MacrosParser.registerMacro`, e.g. `{{tablePrompt}}`, `{{tableData}}`, `{{userAvatarPath}}`)
 * so the Rust Prompt pipeline can expand them identically during preview & generation.
 */
export function collectExtensionMacroValues(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, def] of registeredMacros.entries()) {
    try {
      let val = '';
      if (typeof def === 'function') {
        val = String((def as () => unknown)() ?? '');
      } else if (
        def &&
        typeof def === 'object' &&
        'handler' in def &&
        typeof (def as { handler: unknown }).handler === 'function'
      ) {
        val = String(((def as { handler: () => unknown }).handler)() ?? '');
      } else if (def !== undefined && def !== null) {
        val = String(def);
      }
      out[key] = val;
    } catch {
      // Never let a misbehaving extension macro break prompt assembly
    }
  }
  return out;
}

const extensionSettingsBag: Record<string, unknown> = {};
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function saveSettingsDebounced() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void api.putSettings({ extension_settings: extensionSettingsBag });
  }, 400);
}

export async function hydrateExtensionSettings() {
  try {
    const settings = await api.getSettings();
    const saved = settings.extension_settings;
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      Object.assign(extensionSettingsBag, saved as Record<string, unknown>);
    }
  } catch {
    // ignore offline startup
  }
}

const inFlightGenerateRawControllers = new Set<AbortController>();

/**
 * Immediately aborts all in-flight extension `generateRaw` HTTP requests so starting a new
 * generation, stopping generation, or switching chats never stalls behind a lingering background call.
 */
export function abortAllGenerateRaw() {
  for (const ctrl of Array.from(inFlightGenerateRawControllers)) {
    try {
      ctrl.abort();
    } catch {
      // ignore
    }
  }
  inFlightGenerateRawControllers.clear();
}

async function runGenerateRawViaRust(input: unknown): Promise<string> {
  const opts =
    typeof input === 'string'
      ? { prompt: input }
      : ((input ?? {}) as {
          prompt?: string;
          systemPrompt?: string;
          prefill?: string;
          maxTokens?: number;
          responseLength?: number;
          signal?: AbortSignal;
        });
  const prompt = String(opts.prompt ?? '').trim();
  if (!prompt) return '';

  const conn = useAppStore.getState().connection;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const devToken = import.meta.env.VITE_DEV_TOKEN as string | undefined;
  if (devToken) headers['x-rst-token'] = devToken;

  const controller = new AbortController();
  inFlightGenerateRawControllers.add(controller);

  const extSignal = opts.signal;
  const onExternalAbort = () => controller.abort();
  if (extSignal) {
    if (extSignal.aborted) {
      inFlightGenerateRawControllers.delete(controller);
      throw new DOMException('Aborted', 'AbortError');
    }
    extSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const res = await fetch('/api/llm/generate-raw', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        llm: {
          provider: conn.provider,
          base_url: conn.base_url,
          model: conn.model,
        },
        system_prompt: opts.systemPrompt ?? null,
        prompt,
        prefill: opts.prefill ?? null,
        max_tokens: opts.maxTokens ?? opts.responseLength ?? null,
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => `HTTP ${res.status}`);
      throw new Error(errText || `HTTP ${res.status}`);
    }
    const data = (await res.json()) as { text?: string };
    return data.text ?? '';
  } finally {
    inFlightGenerateRawControllers.delete(controller);
    if (extSignal) {
      extSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

interface CompatChatMessage {
  _rst_id?: number;
  name: string;
  is_user: boolean;
  is_system: boolean;
  mes: string;
  swipes: string[];
  swipe_id: number;
  extra: Record<string, unknown>;
}

let lastBuiltChatShadow: CompatChatMessage[] = [];

async function saveCompatChatChanges() {
  const active = useAppStore.getState().activeChat;
  if (!active || lastBuiltChatShadow.length === 0) return;
  const origById = new Map(active.messages.map((m) => [m.id, m]));
  let dirty = false;
  for (const item of lastBuiltChatShadow) {
    if (typeof item._rst_id !== 'number') continue;
    const orig = origById.get(item._rst_id);
    if (orig && orig.content !== item.mes) {
      await api.patchMessage(item._rst_id, { content: item.mes });
      dirty = true;
    }
  }
  if (dirty) {
    await useAppStore.getState().openChat(active.id);
  }
}

export function buildStContext() {
  const appState = useAppStore.getState();
  const m3State = useM3Store.getState();
  const chat: CompatChatMessage[] = (appState.activeChat?.messages ?? []).map((m) => ({
    _rst_id: m.id,
    name: m.name,
    is_user: m.role === 'user',
    is_system: m.is_hidden || m.role === 'system',
    mes: m.content,
    swipes: m.swipes,
    swipe_id: m.swipe_id,
    extra: { reasoning: m.reasoning ?? '' },
  }));
  lastBuiltChatShadow = chat;
  const characters = appState.characters.map((c) => ({
    name: c.name,
    avatar: c.avatar_file,
    tags: c.tags,
  }));
  const personaName =
    appState.personas.find((p) => p.id === appState.activePersonaId)?.name || 'User';

  return {
    chat,
    characters,
    groups: m3State.groups,
    groupId: m3State.activeGroupId,
    chatMetadata: chatMetadataBag,
    maxContext: 32768,
    characterId: appState.activeCharacter
      ? Math.max(
          0,
          appState.characters.findIndex((c) => c.id === appState.activeCharacter?.id),
        )
      : 0,
    chatId: appState.activeChat?.id ?? null,
    name1: personaName,
    name2: appState.activeCharacter?.name || appState.activeChat?.header.character_name || 'Assistant',
    extensionSettings: extensionSettingsBag,
    extensionPrompts: extensionPromptsBag,
    saveSettingsDebounced,
    saveChat: saveCompatChatChanges,
    saveMetadata: async () => {},
    generateRaw: runGenerateRawViaRust,
    generateQuietPrompt: (opts: unknown) => runGenerateRawViaRust(opts),
    Generate: async (mode: string) => {
      const m =
        mode === 'regenerate' || mode === 'continue' || mode === 'impersonate' ? mode : 'normal';
      await useAppStore.getState().runGenerate(m);
    },
    stopGeneration: () => {
      void useAppStore.getState().abortActiveGeneration();
    },
    getPresetManager: () => buildPresetManagerCompat(),
    getMaxContextSize: () => 32768,
    macros: {
      registry: {
        registerMacro: (name: string, def: unknown) => {
          registeredMacros.set(name, def);
        },
        unregisterMacro: (name: string) => {
          registeredMacros.delete(name);
        },
        getMacro: (name: string) => registeredMacros.get(name),
        listMacros: () => Array.from(registeredMacros.keys()),
      },
    },
    registerMacro: (name: string, val: unknown) => {
      registeredMacros.set(name, val);
    },
    unregisterMacro: (name: string) => {
      registeredMacros.delete(name);
    },
    eventSource: stEventSource,
    eventTypes: ST_EVENT_TYPES,
    setExtensionPrompt: (
      key: string,
      value: string,
      position = 1,
      depth = 0,
      scan = false,
      role = 0,
    ) => {
      const posNum = Number(position);
      const safePos = Number.isNaN(posNum) ? 1 : posNum;
      const safeDepth = Math.max(0, Number(depth) || 0);
      const safeRole = Number(role) || 0;
      if (!value || !String(value).trim() || safePos === -1) {
        activeExtensionPrompts.delete(key);
        delete extensionPromptsBag[key];
      } else {
        const entry = {
          key,
          value: String(value),
          position: safePos,
          depth: safeDepth,
          role: safeRole,
        };
        activeExtensionPrompts.set(key, entry);
        extensionPromptsBag[key] = {
          identifier: key,
          value: entry.value,
          position: safePos,
          depth: safeDepth,
          scan: Boolean(scan),
          role: safeRole,
        };
      }
    },
    registerSlashCommand: (name: string, callback: CustomSlashHandler) => {
      customSlashHandlers.set(name.replace(/^\//, '').toLowerCase(), callback);
    },
    executeSlashCommands: async (cmd: string) => {
      const { executeStScript } = await import('@/features/stscript/engine');
      return executeStScript(cmd);
    },
    substituteParams: (text: string) => {
      const s = useAppStore.getState();
      const charN = s.activeCharacter?.name || s.activeChat?.header.character_name || 'Assistant';
      const userN = s.personas.find((p) => p.id === s.activePersonaId)?.name || 'User';
      let out = String(text ?? '')
        .replace(/\{\{char\}\}/gi, charN)
        .replace(/\{\{user\}\}/gi, userN);
      for (const [k, def] of registeredMacros.entries()) {
        const token = `{{${k}}}`;
        if (!out.includes(token)) continue;
        try {
          let replacement = '';
          if (typeof def === 'function') {
            replacement = String((def as () => unknown)() ?? '');
          } else if (def && typeof def === 'object' && 'handler' in def && typeof (def as { handler: unknown }).handler === 'function') {
            replacement = String(((def as { handler: () => unknown }).handler)() ?? '');
          } else {
            replacement = String(def ?? '');
          }
          out = out.split(token).join(replacement);
        } catch {
          // ignore failing extension macro
        }
      }
      return out;
    },
    callGenericPopup: async (
      content: unknown,
      type = 1,
      defaultVal = '',
      options?: StPopupOptions,
    ) => showStGenericPopup(content, type, defaultVal, options),
    getRequestHeaders: () => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const devToken = import.meta.env.VITE_DEV_TOKEN as string | undefined;
      if (devToken) headers['x-rst-token'] = devToken;
      return headers;
    },
    onlineStatus: 'connected',
  };
}

declare global {
  interface Window {
    SillyTavern?: { getContext: typeof buildStContext; libs?: Record<string, unknown> };
    __RST_ST_SHIM__?: Record<string, unknown>;
    __RST_ST_LIB__?: Record<string, unknown>;
    $?: unknown;
    jQuery?: unknown;
    _?: unknown;
    Popper?: unknown;
    showdown?: unknown;
    DOMPurify?: unknown;
    Fuse?: unknown;
    Handlebars?: unknown;
    Bowser?: unknown;
    moment?: unknown;
    localforage?: unknown;
    diff_match_patch?: unknown;
    toastr?: {
      success: (msg: string, title?: string) => void;
      info: (msg: string, title?: string) => void;
      warning: (msg: string, title?: string) => void;
      error: (msg: string, title?: string) => void;
      clear: () => void;
      remove: () => void;
      options: Record<string, unknown>;
    };
    hljs?: {
      highlightElement: (el: HTMLElement) => void;
      highlight: (code: string, opts?: unknown) => { value: string };
      highlightAuto: (code: string) => { value: string };
      getLanguage: (lang: string) => unknown;
      registerLanguage: () => void;
    };
  }
}

function buildPresetManagerCompat() {
  return {
    getPresetList: () => {
      const list = useAppStore.getState().presets;
      const preset_names: Record<string, number> = {};
      const presets = list.map((p, idx) => {
        preset_names[p.name] = idx;
        return { name: p.name, id: p.id, extensions: {}, prompts: [], prompt_order: [] };
      });
      return { presets, preset_names };
    },
    getAllPresets: () => useAppStore.getState().presets.map((p) => p.name),
    getSelectedPresetName: () => {
      const s = useAppStore.getState();
      return s.presets.find((p) => p.id === s.activePresetId)?.name ?? '';
    },
    getSelectedPreset: () => {
      const s = useAppStore.getState();
      const found = s.presets.find((p) => p.id === s.activePresetId);
      return {
        name: found?.name ?? '',
        id: found?.id ?? '',
        extensions: {},
        prompts: [],
        prompt_order: [],
      };
    },
    findPreset: (name: string) => {
      const found = useAppStore.getState().presets.find((p) => p.name === name);
      return found
        ? { name: found.name, id: found.id, extensions: {}, prompts: [], prompt_order: [] }
        : undefined;
    },
    getPresetExtension: () => '.json',
    savePreset: async () => {},
    deletePreset: async () => {},
    selectPreset: async () => {},
    select: async () => {},
  };
}

let shimInstalled = false;
const chatMetadataBag: Record<string, unknown> = {};
const extensionPromptsBag: Record<string, unknown> = {};
const oaiSettingsBag: Record<string, unknown> = {
  prompts: [],
  prompt_order: [],
  openai_max_context: 32768,
  openai_max_tokens: 2048,
};
const powerUserBag: Record<string, unknown> = {
  personas: {},
  persona_descriptions: {},
  default_persona: '',
  regex_scripts: [],
};
const registeredMacros = new Map<string, unknown>();

let hiddenMountContainer: HTMLDivElement | null = null;
let extSettingsNode1: HTMLDivElement | null = null;
let extSettingsNode2: HTMLDivElement | null = null;
let extMenuNode: HTMLDivElement | null = null;
let globalStUiDelegationWired = false;

export interface StPopupCustomButton {
  text: string;
  classes?: string[];
  action?: () => void;
  result?: number | string | null;
  appendAtEnd?: boolean;
}

export interface StPopupOptions {
  wide?: boolean;
  wider?: boolean;
  large?: boolean;
  transparent?: boolean;
  allowVerticalScrolling?: boolean;
  allowHorizontalScrolling?: boolean;
  leftAlign?: boolean;
  okButton?: string | boolean;
  cancelButton?: string | boolean;
  defaultResult?: number | null;
  rows?: number;
  customButtons?: Array<string | StPopupCustomButton>;
  onClosing?: (popup: unknown) => boolean | Promise<boolean>;
  onClose?: (popup: unknown) => void | Promise<void>;
}

interface StPopupController {
  dlg: HTMLDialogElement;
  promise: Promise<unknown>;
  complete: (value: unknown) => Promise<void>;
}

const OFFICIAL_ST_EXT_CONTAINERS_COL1 = [
  'assets_container',
  'typing_indicator_container',
  'expressions_container',
  'sd_container',
  'tts_container',
  'rvc_container',
  'stt_container',
  'audio_container',
  'silence_container',
  'objective_container',
  'blip_container',
  'live2d_container',
  'vrm_container',
  'timelines_container',
  'webllm_container',
  'rss_container',
] as const;

const OFFICIAL_ST_EXT_CONTAINERS_COL2 = [
  'websearch_container',
  'emulatorjs_container',
  'qr_container',
  'translation_container',
  'caption_container',
  'idle_container',
  'summarize_container',
  'hypebot_container',
  'regex_container',
  'vectors_container',
  'randomizer_container',
  'chromadb_container',
  'message_limit_container',
  'injects_container',
  'accuweather_container',
  'dice_container',
] as const;

function appendPopupContent(container: HTMLElement, content: unknown) {
  if (content === null || content === undefined) return;
  if (content instanceof Node) {
    container.appendChild(content);
    return;
  }
  if (
    typeof content === 'object' &&
    'jquery' in content &&
    'length' in content &&
    typeof (content as { length: unknown }).length === 'number'
  ) {
    const jqCol = content as unknown as ArrayLike<unknown>;
    for (let i = 0; i < jqCol.length; i++) {
      const item = jqCol[i];
      if (item instanceof Node) {
        container.appendChild(item);
      } else if (item !== null && item !== undefined) {
        container.appendChild(document.createTextNode(String(item)));
      }
    }
    return;
  }
  const str = String(content);
  if (/<[a-z!/][\s\S]*>/i.test(str)) {
    container.innerHTML = str;
  } else {
    const p = document.createElement('div');
    p.style.whiteSpace = 'pre-wrap';
    p.textContent = str;
    container.appendChild(p);
  }
}

export function createStPopupController(
  content: unknown,
  type = 1,
  inputValue = '',
  options: StPopupOptions = {},
  owner?: unknown,
): StPopupController {
  const opts = options ?? {};
  const dlg = document.createElement('dialog');
  dlg.className = 'popup rst-st-popup';
  if (opts.wide) dlg.classList.add('wide_dialogue_popup');
  if (opts.wider) dlg.classList.add('wider_dialogue_popup');
  if (opts.large) dlg.classList.add('large_dialogue_popup');
  if (opts.allowVerticalScrolling !== false) dlg.classList.add('vertical_scrolling_dialogue_popup');
  if (opts.allowHorizontalScrolling) dlg.classList.add('horizontal_scrolling_dialogue_popup');
  if (opts.leftAlign) dlg.classList.add('left_aligned_dialogue_popup');

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'popup-button-close menu_button';
  closeBtn.setAttribute('aria-label', 'Close');
  closeBtn.textContent = '×';
  dlg.appendChild(closeBtn);

  const body = document.createElement('div');
  body.className = 'popup-body';

  const contentEl = document.createElement('div');
  contentEl.className = 'popup-content';
  appendPopupContent(contentEl, content);
  body.appendChild(contentEl);

  let inputEl: HTMLInputElement | HTMLTextAreaElement | null = null;
  if (type === 3) {
    if (opts.rows && opts.rows > 1) {
      const ta = document.createElement('textarea');
      ta.rows = opts.rows;
      ta.className = 'popup-input text_pole textarea_compact';
      ta.value = String(inputValue ?? '');
      inputEl = ta;
    } else {
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'popup-input text_pole';
      inp.value = String(inputValue ?? '');
      inputEl = inp;
    }
    body.appendChild(inputEl);
  }

  const controls = document.createElement('div');
  controls.className = 'popup-controls';

  let settled = false;
  let resolvePromise: (value: unknown) => void = () => {};
  const promise = new Promise<unknown>((resolve) => {
    resolvePromise = resolve;
  });

  const complete = async (rawValue: unknown) => {
    if (settled) return;
    if (typeof opts.onClosing === 'function') {
      try {
        const allow = await opts.onClosing(owner ?? { dlg, result: rawValue });
        if (allow === false) return;
      } catch {
        // never trap the modal open if plugin onClosing throws
      }
    }
    settled = true;
    const finalVal =
      type === 3
        ? rawValue === 1
          ? (inputEl?.value ?? '')
          : rawValue === 0 || rawValue === null
            ? null
            : rawValue
        : rawValue;
    try {
      if (dlg.open) dlg.close();
    } catch {
      // ignore
    }
    dlg.remove();
    if (typeof opts.onClose === 'function') {
      try {
        await opts.onClose(owner ?? { dlg, result: finalVal });
      } catch {
        // ignore plugin cleanup error
      }
    }
    resolvePromise(finalVal);
  };

  const makeCustomButton = (btn: string | StPopupCustomButton) => {
    const spec: StPopupCustomButton = typeof btn === 'string' ? { text: btn } : btn;
    const el = document.createElement('button');
    el.type = 'button';
    el.className = ['menu_button', ...(spec.classes ?? [])].join(' ');
    el.textContent = spec.text;
    el.addEventListener('click', () => {
      if (typeof spec.action === 'function') {
        spec.action();
      }
      if (spec.result !== undefined) {
        void complete(spec.result);
      } else if (typeof spec.action !== 'function') {
        void complete(spec.text);
      }
    });
    return el;
  };

  const customBefore = (opts.customButtons ?? []).filter(
    (b) => typeof b === 'string' || !b.appendAtEnd,
  );
  const customAfter = (opts.customButtons ?? []).filter(
    (b) => typeof b !== 'string' && Boolean(b.appendAtEnd),
  );

  for (const b of customBefore) {
    controls.appendChild(makeCustomButton(b));
  }

  const showOk = opts.okButton !== false && (type !== 4 || typeof opts.okButton === 'string');
  if (showOk) {
    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'popup-button-ok menu_button menu_button_default';
    okBtn.textContent = typeof opts.okButton === 'string' ? opts.okButton : '确定';
    okBtn.addEventListener('click', () => void complete(1));
    controls.appendChild(okBtn);
  }

  const showCancel =
    opts.cancelButton !== false &&
    (type === 2 || type === 3 || Boolean(opts.cancelButton));
  if (showCancel) {
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'popup-button-cancel menu_button';
    cancelBtn.textContent = typeof opts.cancelButton === 'string' ? opts.cancelButton : '取消';
    cancelBtn.addEventListener('click', () => void complete(0));
    controls.appendChild(cancelBtn);
  }

  for (const b of customAfter) {
    controls.appendChild(makeCustomButton(b));
  }

  if (controls.childElementCount > 0) {
    body.appendChild(controls);
  }
  dlg.appendChild(body);

  closeBtn.addEventListener('click', () => void complete(null));
  dlg.addEventListener('cancel', (ev) => {
    ev.preventDefault();
    void complete(null);
  });

  if (inputEl && inputEl.tagName === 'INPUT') {
    inputEl.addEventListener('keydown', (ev) => {
      if ((ev as KeyboardEvent).key === 'Enter') {
        ev.preventDefault();
        void complete(1);
      }
    });
  }

  document.body.appendChild(dlg);
  try {
    dlg.showModal();
  } catch {
    dlg.setAttribute('open', 'true');
  }
  if (inputEl) {
    inputEl.focus();
  }

  return { dlg, promise, complete };
}

export async function showStGenericPopup(
  content: unknown,
  type = 1,
  inputValue = '',
  options: StPopupOptions = {},
): Promise<unknown> {
  if (typeof document === 'undefined') return 1;
  const ctrl = createStPopupController(content, type, inputValue, options);
  return ctrl.promise;
}

/**
 * Closes any currently open third-party plugin `.drawer-content` inside `#top-settings-holder`.
 */
export function closeOpenPluginDrawers(exceptDrawer?: Element | null) {
  if (typeof document === 'undefined') return;
  const holder = document.getElementById('top-settings-holder');
  if (!holder) return;
  holder.querySelectorAll<HTMLElement>('.drawer').forEach((drawer) => {
    if (exceptDrawer && drawer === exceptDrawer) return;
    const content = drawer.querySelector<HTMLElement>(':scope > .drawer-content');
    if (!content) return;
    if (content.classList.contains('openDrawer') || content.style.display === 'block' || content.style.display === 'flex') {
      content.classList.remove('openDrawer');
      content.classList.add('closedDrawer');
      content.style.display = 'none';
      const icon = drawer.querySelector<HTMLElement>('.drawer-icon');
      if (icon) {
        icon.classList.remove('openIcon');
        icon.classList.add('closedIcon');
      }
    }
  });
}

function wireGlobalStUiDelegation() {
  if (globalStUiDelegationWired || typeof document === 'undefined') return;
  globalStUiDelegationWired = true;

  // 1. Official SillyTavern `.inline-drawer-toggle` accordion delegation across the whole document
  //    (covers `#extensions_settings`, `#extensions_settings2`, top-bar plugin drawers, and `<dialog class="popup">`).
  document.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null;
    const toggle = target?.closest('.inline-drawer-toggle');
    if (toggle) {
      const drawer = toggle.closest('.inline-drawer');
      const content = drawer?.querySelector<HTMLElement>(':scope > .inline-drawer-content');
      if (drawer && content) {
        const computedDisplay = window.getComputedStyle(content).display;
        const isOpen =
          drawer.classList.contains('rst-drawer-open') ||
          content.style.display === 'block' ||
          content.style.display === 'flex' ||
          (content.style.display === '' && computedDisplay !== 'none');
        if (isOpen) {
          content.style.display = 'none';
          drawer.classList.remove('rst-drawer-open');
          toggle.querySelectorAll('.inline-drawer-icon').forEach((ic) => {
            ic.classList.remove('up', 'fa-circle-chevron-up', 'fa-chevron-up');
            ic.classList.add('down', 'fa-circle-chevron-down');
          });
        } else {
          content.style.display = 'block';
          drawer.classList.add('rst-drawer-open');
          toggle.querySelectorAll('.inline-drawer-icon').forEach((ic) => {
            ic.classList.remove('down', 'fa-circle-chevron-down', 'fa-chevron-down');
            ic.classList.add('up', 'fa-circle-chevron-up');
          });
        }
      }
      return;
    }

    // 2. Click outside any open top-bar plugin `.drawer-content` closes it cleanly
    //    (unless the user clicked inside an open `<dialog class="popup">` or a `.drawer` itself).
    if (!target) return;
    if (target.closest('dialog.popup') || target.closest('#top-settings-holder .drawer')) {
      return;
    }
    // Ignore floating draggable panels spawned by plugins (e.g. `.table-directory-panel`, `.popup`)
    if (target.closest('.table-directory-panel, .popup')) {
      return;
    }
    closeOpenPluginDrawers();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !document.querySelector('dialog.popup[open]')) {
      closeOpenPluginDrawers();
    }
  });
}

function seedOfficialExtensionContainers(parent: HTMLElement, ids: readonly string[]) {
  for (const id of ids) {
    if (!document.getElementById(id)) {
      const div = document.createElement('div');
      div.id = id;
      div.className = 'extension_container';
      parent.appendChild(div);
    }
  }
}

/**
 * Ensures persistent `#extensions_settings`, `#extensions_settings2` (with all official ST
 * `.extension_container` anchors like `#translation_container`), and `#extensionsMenu` DOM anchors
 * exist from app boot so extensions mounting via jQuery / Vue never miss their containers.
 */
export function ensureClassicExtensionMountNodes() {
  if (typeof document === 'undefined') return;
  wireGlobalStUiDelegation();

  if (!hiddenMountContainer) {
    hiddenMountContainer = document.createElement('div');
    hiddenMountContainer.id = 'rst-classic-ext-parking';
    hiddenMountContainer.style.display = 'none';
    document.body.appendChild(hiddenMountContainer);
  }
  if (!extSettingsNode1) {
    const existing = document.getElementById('extensions_settings') as HTMLDivElement | null;
    extSettingsNode1 = existing ?? document.createElement('div');
    extSettingsNode1.id = 'extensions_settings';
    extSettingsNode1.className = 'mt-2 space-y-2';
    if (!extSettingsNode1.parentElement) {
      hiddenMountContainer.appendChild(extSettingsNode1);
    }
  }
  seedOfficialExtensionContainers(extSettingsNode1, OFFICIAL_ST_EXT_CONTAINERS_COL1);

  if (!extSettingsNode2) {
    const existing = document.getElementById('extensions_settings2') as HTMLDivElement | null;
    extSettingsNode2 = existing ?? document.createElement('div');
    extSettingsNode2.id = 'extensions_settings2';
    extSettingsNode2.className = 'mt-2 space-y-2';
    if (!extSettingsNode2.parentElement) {
      hiddenMountContainer.appendChild(extSettingsNode2);
    }
  }
  seedOfficialExtensionContainers(extSettingsNode2, OFFICIAL_ST_EXT_CONTAINERS_COL2);

  if (!extMenuNode) {
    const existing = document.getElementById('extensionsMenu') as HTMLDivElement | null;
    extMenuNode = existing ?? document.createElement('div');
    extMenuNode.id = 'extensionsMenu';
    extMenuNode.className = 'list-group';
    if (!extMenuNode.parentElement) {
      hiddenMountContainer.appendChild(extMenuNode);
    }
  }
}

export function attachExtensionsMenu(slot: HTMLElement | null) {
  if (!slot) return;
  ensureClassicExtensionMountNodes();
  if (extMenuNode && extMenuNode.parentElement !== slot) {
    slot.appendChild(extMenuNode);
  }
}

export function detachExtensionsMenu() {
  if (!hiddenMountContainer) return;
  if (extMenuNode && extMenuNode.parentElement !== hiddenMountContainer) {
    hiddenMountContainer.appendChild(extMenuNode);
  }
}

export function attachClassicExtensionMountNodes(slot: HTMLElement | null) {
  if (!slot) return;
  ensureClassicExtensionMountNodes();
  if (extSettingsNode1 && extSettingsNode1.parentElement !== slot) {
    slot.appendChild(extSettingsNode1);
  }
  if (extSettingsNode2 && extSettingsNode2.parentElement !== slot) {
    slot.appendChild(extSettingsNode2);
  }
}

export function detachClassicExtensionMountNodes() {
  if (!hiddenMountContainer) return;
  if (extSettingsNode1 && extSettingsNode1.parentElement !== hiddenMountContainer) {
    hiddenMountContainer.appendChild(extSettingsNode1);
  }
  if (extSettingsNode2 && extSettingsNode2.parentElement !== hiddenMountContainer) {
    hiddenMountContainer.appendChild(extSettingsNode2);
  }
}

function installGlobalHelpers() {
  if (!window.toastr) {
    const push = (kind: 'success' | 'info' | 'error') => (msg: string, title?: string) => {
      const text = title ? `${title}: ${msg}` : String(msg ?? '');
      if (text.trim()) useM2Store.getState().showToast(text, kind);
    };
    window.toastr = {
      success: push('success'),
      info: push('info'),
      warning: push('info'),
      error: push('error'),
      clear: () => useM2Store.getState().showToast(null),
      remove: () => useM2Store.getState().showToast(null),
      options: {},
    };
  }
  if (!window.hljs) {
    window.hljs = {
      highlightElement: () => {},
      highlight: (code: string) => ({ value: String(code ?? '') }),
      highlightAuto: (code: string) => ({ value: String(code ?? '') }),
      getLanguage: () => undefined,
      registerLanguage: () => {},
    };
  }
}

/**
 * Installs the global `window.SillyTavern.getContext()` & `window.__RST_ST_SHIM__` runtime bridge
 * backing `/compat/st-shim/*.js` virtual ES modules.
 */
export async function installStCompatRuntime(enableJquery: boolean) {
  ensureClassicExtensionMountNodes();
  installGlobalHelpers();
  await hydrateExtensionSettings();

  if (enableJquery) {
    const loads: Promise<void>[] = [];
    if (!window.jQuery) {
      loads.push(
        import('jquery').then((jqMod) => {
          const jq = (jqMod.default ?? jqMod) as {
            fn?: Record<string, (...args: unknown[]) => unknown>;
            easing?: Record<string, (p: number) => number>;
          };
          // Register standard jQuery UI Robert Penner easing curves so plugins calling
          // `.fadeIn(150, 'easeOutQuad')` / `.animate(..., 'easeInOutCubic')` never throw!
          if (jq.easing) {
            const baseEasings: Record<string, (p: number) => number> = {
              Sine: (p) => 1 - Math.cos((p * Math.PI) / 2),
              Circ: (p) => 1 - Math.sqrt(1 - p * p),
              Quad: (p) => p * p,
              Cubic: (p) => p * p * p,
              Quart: (p) => Math.pow(p, 4),
              Quint: (p) => Math.pow(p, 5),
              Expo: (p) => (p === 0 ? 0 : Math.pow(2, 10 * p - 10)),
              Back: (p) => p * p * (3 * p - 2),
            };
            for (const [name, fn] of Object.entries(baseEasings)) {
              jq.easing[`easeIn${name}`] = fn;
              jq.easing[`easeOut${name}`] = (p: number) => 1 - fn(1 - p);
              jq.easing[`easeInOut${name}`] = (p: number) =>
                p < 0.5 ? fn(p * 2) / 2 : 1 - fn(p * -2 + 2) / 2;
            }
          }
          // Polyfill classic SillyTavern jQuery plugins (select2 / jquery-ui / transit)
          // so legacy extensions calling $(el).select2() / .sortable() / .draggable() never crash.
          if (jq.fn) {
            const chainableStub = function (this: unknown) {
              return this;
            };
            for (const pluginName of [
              'select2',
              'sortable',
              'draggable',
              'droppable',
              'resizable',
              'dialog',
              'tooltip',
              'accordion',
              'tabs',
              'transition',
              'cropper',
              'izoomify',
            ]) {
              if (typeof jq.fn[pluginName] !== 'function') {
                jq.fn[pluginName] = chainableStub;
              }
            }
          }
          window.$ = jq;
          window.jQuery = jq;
        }),
      );
    }
    if (!window.__RST_ST_LIB__) {
      loads.push(
        import('@/compat/stLibBundle').then(({ buildStLibBundle }) => {
          const libs = buildStLibBundle();
          window.__RST_ST_LIB__ = { ...libs, hljs: window.hljs };
          if (!window._) window._ = libs.lodash;
          if (!window.Popper) window.Popper = libs.Popper;
          if (!window.showdown) window.showdown = libs.showdown;
          if (!window.DOMPurify) window.DOMPurify = libs.DOMPurify;
          if (!window.Fuse) window.Fuse = libs.Fuse;
          if (!window.Handlebars) window.Handlebars = libs.Handlebars;
          if (!window.Bowser) window.Bowser = libs.Bowser;
          if (!window.moment) window.moment = libs.moment;
          if (!window.localforage) window.localforage = libs.localforage;
          if (!window.diff_match_patch) window.diff_match_patch = libs.DiffMatchPatch;
        }),
      );
    }
    if (loads.length > 0) {
      await Promise.all(loads);
    }
  }

  const ctxApi = buildStContext();
  const shim: Record<string, unknown> = {
    getContext: buildStContext,
    eventSource: stEventSource,
    event_types: ST_EVENT_TYPES,
    extension_settings: extensionSettingsBag,
    chat_metadata: chatMetadataBag,
    extension_prompts: extensionPromptsBag,
    oai_settings: oaiSettingsBag,
    power_user: powerUserBag,
    saveSettingsDebounced,
    saveMetadata: async () => {},
    setExtensionPrompt: ctxApi.setExtensionPrompt,
    substituteParams: ctxApi.substituteParams,
    getRequestHeaders: ctxApi.getRequestHeaders,
    callGenericPopup: ctxApi.callGenericPopup,
    createPopupController: (
      content: unknown,
      type?: number,
      inputValue?: string,
      options?: StPopupOptions,
      owner?: unknown,
    ) => createStPopupController(content, type, inputValue, options, owner),
    registerSlashCommand: ctxApi.registerSlashCommand,
    registerSlashCommandObj: (obj: { name?: string; callback?: CustomSlashHandler }) => {
      if (obj?.name && typeof obj.callback === 'function') {
        customSlashHandlers.set(obj.name.replace(/^\//, '').toLowerCase(), obj.callback);
      }
    },
    executeSlashCommands: ctxApi.executeSlashCommands,
    sendMessageAsUser: async (text: string) => {
      await useAppStore.getState().sendUserMessageAndGenerate(text);
    },
    Generate: async (mode: string) => {
      const m =
        mode === 'regenerate' || mode === 'continue' || mode === 'impersonate' ? mode : 'normal';
      await useAppStore.getState().runGenerate(m);
    },
    generateRaw: runGenerateRawViaRust,
    generateQuietPrompt: (opts: unknown) => runGenerateRawViaRust(opts),
    saveChat: saveCompatChatChanges,
    saveChatConditional: saveCompatChatChanges,
    getSlideToggleOptions: () => ({ duration: 200, easing: 'swing' }),
    doNavbarIconClick(this: unknown, ev?: Event) {
      const thisEl =
        this instanceof HTMLElement
          ? this
          : this &&
              typeof this === 'object' &&
              0 in this &&
              (this as { 0?: unknown })[0] instanceof HTMLElement
            ? (this as { 0: HTMLElement })[0]
            : null;
      const el = thisEl ?? (ev?.currentTarget as HTMLElement | null) ?? null;
      const drawer = el?.closest('.drawer');
      const content = drawer?.querySelector<HTMLElement>(':scope > .drawer-content');
      if (!drawer || !content) return;
      const icon = drawer.querySelector<HTMLElement>('.drawer-icon');
      const isOpen =
        content.classList.contains('openDrawer') ||
        content.style.display === 'block' ||
        content.style.display === 'flex';
      if (isOpen) {
        content.classList.remove('openDrawer');
        content.classList.add('closedDrawer');
        content.style.display = 'none';
        if (icon) {
          icon.classList.remove('openIcon');
          icon.classList.add('closedIcon');
        }
      } else {
        // Close any open native React drawer & sibling plugin drawers so panels never collide
        useUiStore.getState().closeDrawer();
        closeOpenPluginDrawers(drawer);
        content.classList.remove('closedDrawer');
        content.classList.add('openDrawer');
        content.style.display = '';
        if (icon) {
          icon.classList.remove('closedIcon');
          icon.classList.add('openIcon');
        }
      }
    },
    stopGeneration: () => {
      void useAppStore.getState().abortActiveGeneration();
    },
    reloadCurrentChat: async () => {
      const id = useAppStore.getState().activeChat?.id;
      if (id) await useAppStore.getState().openChat(id);
    },
    getRegexedString: (
      raw: string,
      placement: number = REGEX_PLACEMENT.AI_OUTPUT,
      opts?: { characterOverride?: string; depth?: number; isMarkdown?: boolean },
    ) => {
      const appState = useAppStore.getState();
      const m2State = useM2Store.getState();
      const cardExt = appState.activeCharacter?.card.data.extensions as
        | { regex_scripts?: RegexScript[] }
        | undefined;
      const cardList = Array.isArray(cardExt?.regex_scripts) ? cardExt.regex_scripts : [];
      const scripts: RegexScript[] = [
        ...m2State.regexScripts.map((r) => r.script),
        ...m2State.presetRegexScripts,
        ...cardList,
      ];
      const charName =
        opts?.characterOverride ||
        appState.activeCharacter?.name ||
        appState.activeChat?.header.character_name ||
        'Assistant';
      const userName =
        appState.personas.find((p) => p.id === appState.activePersonaId)?.name ||
        appState.activeChat?.header.user_name ||
        'User';
      return applyDisplayRegexScripts(
        String(raw ?? ''),
        scripts,
        Number(placement) || REGEX_PLACEMENT.AI_OUTPUT,
        typeof opts?.depth === 'number' ? opts.depth : 0,
        { charName, userName },
      );
    },
    messageFormatting: (
      mes: string,
      chName = '',
      isSystem = false,
      isUser = false,
      messageId = -1,
      _sanitizerOverrides?: unknown,
      isReasoning = false,
    ) => {
      const raw = String(mes ?? '');
      if (!raw) return '';
      let processed = raw;
      if (!isSystem) {
        const appState = useAppStore.getState();
        const msgs = appState.activeChat?.messages ?? [];
        const depth =
          typeof messageId === 'number' && messageId >= 0 && msgs.length > 0
            ? Math.max(0, msgs.length - 1 - messageId)
            : 0;
        const placement = isReasoning
          ? REGEX_PLACEMENT.REASONING
          : isUser
            ? REGEX_PLACEMENT.USER_INPUT
            : REGEX_PLACEMENT.AI_OUTPUT;
        const regexFn = shim.getRegexedString as
          | ((r: string, p: number, o?: { characterOverride?: string; depth?: number }) => string)
          | undefined;
        if (regexFn) {
          processed = regexFn(processed, placement, { characterOverride: chName, depth });
        }
      }
      return formatSillyTavernMessageHtml(processed, {
        isSystem: Boolean(isSystem),
        charName: chName,
        isUser: Boolean(isUser),
      });
    },
    reloadMarkdownProcessor: () => createSillyTavernMarkdownConverter(),
    printMessages: async () => {
      const chatEl = document.getElementById('chat');
      if (!chatEl) return;
      const nodes = chatEl.querySelectorAll<HTMLElement>(':scope > .mes');
      for (const el of nodes) {
        const mesId = Number(el.getAttribute('mesid'));
        if (Number.isNaN(mesId)) continue;
        const isUserAttr = el.getAttribute('is_user') === 'true';
        await stEventSource.emit(
          isUserAttr ? ST_EVENT_TYPES.USER_MESSAGE_RENDERED : ST_EVENT_TYPES.CHARACTER_MESSAGE_RENDERED,
          mesId,
        );
      }
      await stEventSource.emit(ST_EVENT_TYPES.CHAT_LOADED);
    },
    scrollChatToBottom: () => {
      const chatEl = document.getElementById('chat');
      if (chatEl) {
        chatEl.scrollTop = chatEl.scrollHeight;
      }
    },
    get groups() {
      return useM3Store.getState().groups;
    },
    getCurrentLocale: () => useUiStore.getState().locale,
    getChatCompletionModel: () => useAppStore.getState().connection.model,
    getMaxContextSize: () => 32768,
    get world_names() {
      return useAppStore.getState().worldbooks.map((w) => w.name);
    },
    getPresetManager: () => buildPresetManagerCompat(),
    registerMacro: (key: string, value: unknown) => {
      registeredMacros.set(key, value);
    },
    unregisterMacro: (key: string) => {
      registeredMacros.delete(key);
    },
  };

  window.__RST_ST_SHIM__ = shim;
  window.SillyTavern = { getContext: buildStContext, libs: window.__RST_ST_LIB__ ?? {} };

  if (!shimInstalled) {
    shimInstalled = true;
    void stEventSource.emit(ST_EVENT_TYPES.SETTINGS_LOADED);
    void stEventSource.emit(ST_EVENT_TYPES.APP_READY);
  }
}

export interface ExtensionLoadResult {
  id: string;
  status: 'loaded' | 'error' | 'disabled';
  error?: string;
}

const loadedJsUrls = new Set<string>();
let extensionLoadChain: Promise<unknown> = Promise.resolve();

/**
 * Dynamically injects CSS and imports ES modules for all enabled third-party extensions.
 *
 * Calls are serialized and always import the canonical `ext.js_entry` URL (NEVER appending
 * `?v=...` query params!) so extensions with circular relative ES imports (e.g. `../../index.js`)
 * resolve to the exact same singleton module instance and never execute twice.
 */
export function loadThirdPartyExtensions(
  extensions: InstalledExtension[],
  enableJquery: boolean,
): Promise<Record<string, ExtensionLoadResult>> {
  const run = extensionLoadChain.then(() =>
    loadThirdPartyExtensionsSerial(extensions, enableJquery),
  );
  extensionLoadChain = run.catch(() => {});
  return run;
}

async function loadThirdPartyExtensionsSerial(
  extensions: InstalledExtension[],
  enableJquery: boolean,
): Promise<Record<string, ExtensionLoadResult>> {
  const results: Record<string, ExtensionLoadResult> = {};
  const enabled = extensions.filter((e) => e.enabled);
  await installStCompatRuntime(enableJquery || enabled.length > 0);

  for (const ext of extensions) {
    if (!ext.enabled) {
      results[ext.id] = { id: ext.id, status: 'disabled' };
      continue;
    }

    try {
      if (ext.css_entry) {
        const linkId = `rst-ext-css-${ext.id}`;
        if (!document.getElementById(linkId)) {
          const link = document.createElement('link');
          link.id = linkId;
          link.rel = 'stylesheet';
          link.href = ext.css_entry;
          document.head.appendChild(link);
        }
      }

      if (ext.js_entry) {
        const canonicalUrl = ext.js_entry;
        if (!loadedJsUrls.has(canonicalUrl)) {
          loadedJsUrls.add(canonicalUrl);
          try {
            await import(/* @vite-ignore */ canonicalUrl);
          } catch (importErr) {
            loadedJsUrls.delete(canonicalUrl);
            throw importErr;
          }
        }
      }

      results[ext.id] = { id: ext.id, status: 'loaded' };
    } catch (err) {
      results[ext.id] = {
        id: ext.id,
        status: 'error',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return results;
}
