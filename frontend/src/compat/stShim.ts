import { api } from '@/api/client';
import type { ExtensionPromptInjection, InstalledExtension } from '@/api/m3Client';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';

export const ST_EVENT_TYPES = {
  APP_READY: 'app_ready',
  CHAT_CHANGED: 'chat_id_changed',
  MESSAGE_SENT: 'message_sent',
  MESSAGE_RECEIVED: 'message_received',
  MESSAGE_UPDATED: 'message_updated',
  MESSAGE_DELETED: 'message_deleted',
  MESSAGE_SWIPED: 'message_swiped',
  GENERATION_STARTED: 'generation_started',
  GENERATION_ENDED: 'generation_ended',
  GENERATION_AFTER_COMMANDS: 'generation_after_commands',
  WORLDINFO_UPDATED: 'worldinfo_updated',
  SETTINGS_LOADED: 'settings_loaded',
} as const;

type EventHandler = (...args: unknown[]) => void | Promise<void>;

class StEventEmitter {
  private listeners = new Map<string, EventHandler[]>();

  on(event: string, fn: EventHandler) {
    const arr = this.listeners.get(event) ?? [];
    arr.push(fn);
    this.listeners.set(event, arr);
    return this;
  }

  once(event: string, fn: EventHandler) {
    const wrapper: EventHandler = (...args) => {
      this.off(event, wrapper);
      return fn(...args);
    };
    return this.on(event, wrapper);
  }

  makeLast(event: string, fn: EventHandler) {
    return this.on(event, fn);
  }

  off(event: string, fn: EventHandler) {
    const arr = this.listeners.get(event);
    if (!arr) return this;
    this.listeners.set(
      event,
      arr.filter((item) => item !== fn),
    );
    return this;
  }

  async emit(event: string, ...args: unknown[]) {
    const arr = [...(this.listeners.get(event) ?? [])];
    for (const fn of arr) {
      try {
        await fn(...args);
      } catch (err) {
        console.warn(`[ST-Compat] listener error on "${event}":`, err);
      }
    }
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

export function buildStContext() {
  const appState = useAppStore.getState();
  const chat = (appState.activeChat?.messages ?? []).map((m) => ({
    name: m.name,
    is_user: m.role === 'user',
    is_system: m.is_hidden || m.role === 'system',
    mes: m.content,
    swipes: m.swipes,
    swipe_id: m.swipe_id,
    extra: { reasoning: m.reasoning ?? '' },
  }));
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
      return String(text ?? '')
        .replace(/\{\{char\}\}/gi, charN)
        .replace(/\{\{user\}\}/gi, userN);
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
    $?: unknown;
    jQuery?: unknown;
  }
}

let shimInstalled = false;

/**
 * Installs the global `window.SillyTavern.getContext()` & `window.__RST_ST_SHIM__` runtime bridge
 * backing `/compat/st-shim/*.js` virtual ES modules.
 */
export async function installStCompatRuntime(enableJquery: boolean) {
  await hydrateExtensionSettings();

  if (enableJquery && !window.jQuery) {
    const jqMod = await import('jquery');
    const jq = jqMod.default ?? jqMod;
    window.$ = jq;
    window.jQuery = jq;
  }

  const ctxApi = buildStContext();
  const shim: Record<string, unknown> = {
    getContext: buildStContext,
    eventSource: stEventSource,
    event_types: ST_EVENT_TYPES,
    extension_settings: extensionSettingsBag,
    saveSettingsDebounced,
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
    reloadCurrentChat: async () => {
      const id = useAppStore.getState().activeChat?.id;
      if (id) await useAppStore.getState().openChat(id);
    },
    saveChatConditional: async () => {},
    power_user: {},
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

      if (ext.js_entry && !loadedJsUrls.has(ext.js_entry)) {
        await import(/* @vite-ignore */ ext.js_entry);
        loadedJsUrls.add(ext.js_entry);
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
