import { create } from 'zustand';
import { api } from '@/api/client';
import {
  m2Api,
  type BackgroundEntry,
  type ConnectionProfile,
  type QuickReplySet,
  type RegexScript,
  type StoredRegexScript,
  type StoredTheme,
} from '@/api/m2Client';
import { applyThemePreset, applyUserCustomCss } from '@/features/theme/applyTheme';

export type ToastKind = 'success' | 'error' | 'info';

export interface ToastNotice {
  id: number;
  text: string;
  kind: ToastKind;
}

interface M2State {
  regexScripts: StoredRegexScript[];
  presetRegexScripts: RegexScript[];
  themes: StoredTheme[];
  backgrounds: BackgroundEntry[];
  quickReplySets: QuickReplySet[];
  profiles: ConnectionProfile[];
  globalVars: Record<string, unknown>;
  chatVars: Record<string, unknown>;

  activeThemeId: string | null;
  userCustomCss: string;
  activeBackgroundUrl: string | null;
  allowIframeScripts: boolean;
  reasoningAutoExpand: boolean;
  hideReasoningBlock: boolean;
  autoParseThinkTags: boolean;
  autoJumpToLatestTop: boolean;
  branchModalOpen: boolean;
  toast: string | null;
  toastNotice: ToastNotice | null;

  bootstrapM2: () => Promise<void>;
  refreshRegex: () => Promise<void>;
  refreshThemes: () => Promise<void>;
  refreshBackgrounds: () => Promise<void>;
  refreshQuickReplies: () => Promise<void>;
  refreshProfiles: () => Promise<void>;
  refreshGlobalVars: () => Promise<void>;
  refreshChatVars: (chatId: string | null) => Promise<void>;
  loadPresetRegex: (presetId: string | null) => Promise<void>;

  setActiveThemeId: (id: string | null) => Promise<void>;
  setUserCustomCss: (css: string) => Promise<void>;
  setActiveBackgroundUrl: (url: string | null) => Promise<void>;
  setAllowIframeScripts: (allow: boolean) => Promise<void>;
  setReasoningAutoExpand: (expand: boolean) => Promise<void>;
  setHideReasoningBlock: (hide: boolean) => Promise<void>;
  setAutoParseThinkTags: (parse: boolean) => Promise<void>;
  setAutoJumpToLatestTop: (enabled: boolean) => Promise<void>;
  setBranchModalOpen: (open: boolean) => void;
  showToast: (msg: string | null, kind?: ToastKind) => void;
  pauseToastTimer: () => void;
  resumeToastTimer: () => void;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let toastSeq = 0;

export const useM2Store = create<M2State>((set, get) => ({
  regexScripts: [],
  presetRegexScripts: [],
  themes: [],
  backgrounds: [],
  quickReplySets: [],
  profiles: [],
  globalVars: {},
  chatVars: {},

  activeThemeId: null,
  userCustomCss: '',
  activeBackgroundUrl: null,
  allowIframeScripts: true,
  reasoningAutoExpand: false,
  hideReasoningBlock: false,
  autoParseThinkTags: false,
  autoJumpToLatestTop: true,
  branchModalOpen: false,
  toast: null,
  toastNotice: null,

  bootstrapM2: async () => {
    try {
      const [regexScripts, themes, backgrounds, quickReplySets, profiles, globalVars, settings] =
        await Promise.all([
          m2Api.listRegex(),
          m2Api.listThemes(),
          m2Api.listBackgrounds(),
          m2Api.listQuickReplies(),
          m2Api.listProfiles(),
          m2Api.getGlobalVars(),
          api.getSettings(),
        ]);

      const activeThemeId =
        typeof settings.active_theme_id === 'string' ? settings.active_theme_id : null;
      const userCustomCss =
        typeof settings.user_custom_css === 'string' ? settings.user_custom_css : '';
      const activeBackgroundUrl =
        typeof settings.active_background_url === 'string' ? settings.active_background_url : null;
      const allowIframeScripts =
        typeof settings.allow_iframe_scripts === 'boolean' ? settings.allow_iframe_scripts : true;
      const reasoningAutoExpand =
        typeof settings.reasoning_auto_expand === 'boolean' ? settings.reasoning_auto_expand : false;
      const hideReasoningBlock =
        typeof settings.hide_reasoning_block === 'boolean' ? settings.hide_reasoning_block : false;
      const autoParseThinkTags =
        typeof settings.auto_parse_think_tags === 'boolean' ? settings.auto_parse_think_tags : false;
      const autoJumpToLatestTop =
        typeof settings.auto_jump_to_latest_top === 'boolean'
          ? settings.auto_jump_to_latest_top
          : true;

      const selectedTheme = themes.find((t) => t.id === activeThemeId)?.theme ?? null;
      applyThemePreset(selectedTheme);
      applyUserCustomCss(userCustomCss);

      set({
        regexScripts,
        themes,
        backgrounds,
        quickReplySets,
        profiles,
        globalVars,
        activeThemeId,
        userCustomCss,
        activeBackgroundUrl,
        allowIframeScripts,
        reasoningAutoExpand,
        hideReasoningBlock,
        autoParseThinkTags,
        autoJumpToLatestTop,
      });

      const activePresetId =
        typeof settings.active_preset_id === 'string' ? settings.active_preset_id : null;
      if (activePresetId) {
        await get().loadPresetRegex(activePresetId);
      }
    } catch {
      // ignore initial bootstrap errors when disconnected
    }
  },

  refreshRegex: async () => set({ regexScripts: await m2Api.listRegex() }),
  refreshThemes: async () => set({ themes: await m2Api.listThemes() }),
  refreshBackgrounds: async () => set({ backgrounds: await m2Api.listBackgrounds() }),
  refreshQuickReplies: async () => set({ quickReplySets: await m2Api.listQuickReplies() }),
  refreshProfiles: async () => set({ profiles: await m2Api.listProfiles() }),
  refreshGlobalVars: async () => set({ globalVars: await m2Api.getGlobalVars() }),

  refreshChatVars: async (chatId) => {
    if (!chatId) {
      set({ chatVars: {} });
      return;
    }
    try {
      const vars = await m2Api.getChatVars(chatId);
      set({ chatVars: vars });
    } catch {
      set({ chatVars: {} });
    }
  },

  loadPresetRegex: async (presetId) => {
    if (!presetId) {
      set({ presetRegexScripts: [] });
      return;
    }
    try {
      const p = await api.getPreset(presetId);
      const ext = p.preset.extensions as { regex_scripts?: RegexScript[] } | undefined;
      const list = Array.isArray(ext?.regex_scripts) ? ext.regex_scripts : [];
      set({ presetRegexScripts: list });
    } catch {
      set({ presetRegexScripts: [] });
    }
  },

  setActiveThemeId: async (id) => {
    const selected = get().themes.find((t) => t.id === id)?.theme ?? null;
    applyThemePreset(selected);
    set({ activeThemeId: id });
    await api.putSettings({ active_theme_id: id });
  },

  setUserCustomCss: async (css) => {
    applyUserCustomCss(css);
    set({ userCustomCss: css });
    await api.putSettings({ user_custom_css: css });
  },

  setActiveBackgroundUrl: async (url) => {
    set({ activeBackgroundUrl: url });
    await api.putSettings({ active_background_url: url });
  },

  setAllowIframeScripts: async (allow) => {
    set({ allowIframeScripts: allow });
    await api.putSettings({ allow_iframe_scripts: allow });
  },

  setReasoningAutoExpand: async (expand) => {
    set({ reasoningAutoExpand: expand });
    await api.putSettings({ reasoning_auto_expand: expand });
  },

  setHideReasoningBlock: async (hide) => {
    set({ hideReasoningBlock: hide });
    await api.putSettings({ hide_reasoning_block: hide });
  },

  setAutoParseThinkTags: async (parse) => {
    set({ autoParseThinkTags: parse });
    await api.putSettings({ auto_parse_think_tags: parse });
  },

  setAutoJumpToLatestTop: async (enabled) => {
    set({ autoJumpToLatestTop: enabled });
    await api.putSettings({ auto_jump_to_latest_top: enabled });
  },

  setBranchModalOpen: (branchModalOpen) => set({ branchModalOpen }),
  showToast: (msg, kind = 'info') => {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    if (!msg) {
      set({ toast: null, toastNotice: null });
      return;
    }
    const id = ++toastSeq;
    set({ toast: msg, toastNotice: { id, text: msg, kind } });
    const durationMs = kind === 'error' ? 15000 : 5000;
    toastTimer = setTimeout(() => {
      if (get().toastNotice?.id === id) {
        set({ toast: null, toastNotice: null });
      }
    }, durationMs);
  },

  pauseToastTimer: () => {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
  },

  resumeToastTimer: () => {
    const notice = get().toastNotice;
    if (!notice) return;
    if (toastTimer) clearTimeout(toastTimer);
    const id = notice.id;
    const durationMs = notice.kind === 'error' ? 8000 : 3500;
    toastTimer = setTimeout(() => {
      if (get().toastNotice?.id === id) {
        set({ toast: null, toastNotice: null });
      }
    }, durationMs);
  },
}));
