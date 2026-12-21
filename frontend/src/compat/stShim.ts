import { api } from '@/api/client';
import type { ExtensionPromptInjection, InstalledExtension } from '@/api/m3Client';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useM3Store } from '@/stores/m3Store';
import { useUiStore } from '@/stores/uiStore';

export const ST_EVENT_TYPES = {
  APP_READY: 'app_ready',
  CHAT_CHANGED: 'chat_id_changed',
  MESSAGE_SENT: 'message_sent',
  MESSAGE_RECEIVED: 'message_received',
  MESSAGE_UPDATED: 'message_updated',
  MESSAGE_DELETED: 'message_deleted',
  MESSAGE_SWIPED: 'message_swiped',
  MESSAGE_SWIPE_DELETED: 'message_swipe_deleted',
  USER_MESSAGE_RENDERED: 'user_message_rendered',
  CHARACTER_MESSAGE_RENDERED: 'character_message_rendered',
  GENERATION_STARTED: 'generation_started',
  GENERATION_ENDED: 'generation_ended',
  GENERATION_AFTER_COMMANDS: 'generation_after_commands',
  GENERATION_STOPPED: 'generation_stopped',
  CHAT_COMPLETION_PROMPT_READY: 'chat_completion_prompt_ready',
  WORLDINFO_UPDATED: 'worldinfo_updated',
  WORLD_INFO_ACTIVATED: 'world_info_activated',
  SETTINGS_LOADED: 'settings_loaded',
  SETTINGS_UPDATED: 'settings_updated',
  CHARACTER_EDITED: 'character_edited',
  CHARACTER_DELETED: 'character_deleted',
  GROUP_UPDATED: 'group_updated',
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
        });
  const prompt = String(opts.prompt ?? '').trim();
  if (!prompt) return '';

  const conn = useAppStore.getState().connection;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const devToken = import.meta.env.VITE_DEV_TOKEN as string | undefined;
  if (devToken) headers['x-rst-token'] = devToken;

  const res = await fetch('/api/llm/generate-raw', {
    method: 'POST',
    credentials: 'same-origin',
    headers,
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
    saveSettingsDebounced,
    saveChat: saveCompatChatChanges,
    saveMetadata: async () => {},
    generateRaw: runGenerateRawViaRust,
    generateQuietPrompt: (opts: unknown) => runGenerateRawViaRust(opts),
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
      _position = 1,
      depth = 0,
      _scan = false,
      role = 0,
    ) => {
      if (!value || !String(value).trim()) {
        activeExtensionPrompts.delete(key);
      } else {
        activeExtensionPrompts.set(key, {
          key,
          value: String(value),
          depth: Number(depth) || 0,
          role: Number(role) || 0,
        });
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
    callGenericPopup: async (content: unknown, type = 1, defaultVal = '') => {
      const msg = typeof content === 'string' ? content : String(content ?? '');
      if (type === 3) {
        return window.prompt(msg, defaultVal);
      }
      if (type === 2) {
        return window.confirm(msg) ? 1 : 0;
      }
      useM2Store.getState().showToast(msg);
      return 1;
    },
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
    SillyTavern?: { getContext: typeof buildStContext };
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

function wireInlineDrawerToggle(root: HTMLElement) {
  root.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null;
    const toggle = target?.closest('.inline-drawer-toggle');
    if (!toggle) return;
    const drawer = toggle.closest('.inline-drawer');
    if (!drawer) return;
    const content = drawer.querySelector<HTMLElement>(':scope > .inline-drawer-content');
    if (!content) return;
    const isOpen = content.style.display === 'block' || drawer.classList.contains('rst-drawer-open');
    if (isOpen) {
      content.style.display = 'none';
      drawer.classList.remove('rst-drawer-open');
    } else {
      content.style.display = 'block';
      drawer.classList.add('rst-drawer-open');
    }
  });
}

/**
 * Ensures persistent `#extensions_settings` & `#extensions_settings2` DOM anchors exist from app boot
 * so extensions mounting via jQuery / Vue at startup never miss their container when the drawer is closed.
 */
export function ensureClassicExtensionMountNodes() {
  if (typeof document === 'undefined') return;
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
    wireInlineDrawerToggle(extSettingsNode1);
    if (!extSettingsNode1.parentElement) {
      hiddenMountContainer.appendChild(extSettingsNode1);
    }
  }
  if (!extSettingsNode2) {
    const existing = document.getElementById('extensions_settings2') as HTMLDivElement | null;
    extSettingsNode2 = existing ?? document.createElement('div');
    extSettingsNode2.id = 'extensions_settings2';
    extSettingsNode2.className = 'mt-2 space-y-2';
    wireInlineDrawerToggle(extSettingsNode2);
    if (!extSettingsNode2.parentElement) {
      hiddenMountContainer.appendChild(extSettingsNode2);
    }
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
          };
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
    doNavbarIconClick(this: HTMLElement | undefined, ev?: Event) {
      const el = (this instanceof HTMLElement ? this : (ev?.currentTarget as HTMLElement | null)) ?? null;
      const drawer = el?.closest('.drawer');
      const content = drawer?.querySelector<HTMLElement>('.drawer-content');
      if (!content) return;
      const isOpen = content.classList.contains('openDrawer') || content.style.display === 'block';
      if (isOpen) {
        content.classList.remove('openDrawer');
        content.classList.add('closedDrawer');
        content.style.display = 'none';
      } else {
        content.classList.remove('closedDrawer');
        content.classList.add('openDrawer');
        content.style.display = 'block';
      }
    },
    stopGeneration: () => {
      void useAppStore.getState().abortActiveGeneration();
    },
    reloadCurrentChat: async () => {
      const id = useAppStore.getState().activeChat?.id;
      if (id) await useAppStore.getState().openChat(id);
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
    getPresetManager: () => ({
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
    }),
    registerMacro: (key: string, value: unknown) => {
      registeredMacros.set(key, value);
    },
    unregisterMacro: (key: string) => {
      registeredMacros.delete(key);
    },
  };

  window.__RST_ST_SHIM__ = shim;
  window.SillyTavern = { getContext: buildStContext };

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

/**
 * Dynamically injects CSS and imports ES modules for all enabled third-party extensions.
 */
export async function loadThirdPartyExtensions(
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
        const versionedUrl = `${ext.js_entry}?v=${ext.installed_at || 0}`;
        if (!loadedJsUrls.has(versionedUrl)) {
          await import(/* @vite-ignore */ versionedUrl);
          loadedJsUrls.add(versionedUrl);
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
