import { create } from 'zustand';
import type { DrawerId, Locale } from '@/i18n/messages';

export interface StorageHealth {
  journal_mode: string;
  foreign_keys_enabled: boolean;
  fts5_available: boolean;
  schema_version: number;
}

export interface HealthResponse {
  status: string;
  app: string;
  version: string;
  timestamp: string;
  data_root: string;
  storage: StorageHealth;
}

export type HealthState =
  | { kind: 'loading' }
  | { kind: 'ok'; data: HealthResponse }
  | { kind: 'error'; message: string };

interface UiState {
  locale: Locale;
  activeDrawer: DrawerId | null;
  pinnedLeft: DrawerId | null;
  pinnedRight: DrawerId | null;
  focusedCharacterId: string | null;
  focusedWorldbookId: string | null;
  chatMaxWidth: number;
  health: HealthState;

  setLocale: (locale: Locale) => void;
  toggleDrawer: (drawer: DrawerId) => void;
  closeDrawer: () => void;
  openCharacterEditor: (characterId: string) => void;
  openWorldbookEditor: (worldbookId: string) => void;
  clearFocusedCharacter: () => void;
  clearFocusedWorldbook: () => void;
  togglePinLeft: (drawer: DrawerId) => void;
  togglePinRight: (drawer: DrawerId) => void;
  setChatMaxWidth: (width: number) => void;
  refreshHealth: () => Promise<void>;
}

export const useUiStore = create<UiState>((set, get) => ({
  locale: 'zh-CN',
  activeDrawer: null,
  pinnedLeft: null,
  pinnedRight: null,
  focusedCharacterId: null,
  focusedWorldbookId: null,
  chatMaxWidth: 0, // 0 = 100% full width by default; > 0 = custom max px
  health: { kind: 'loading' },

  setLocale: (locale) => set({ locale }),

  toggleDrawer: (drawer) => {
    const { activeDrawer, pinnedLeft, pinnedRight } = get();
    if (pinnedLeft === drawer || pinnedRight === drawer) {
      return;
    }
    set({ activeDrawer: activeDrawer === drawer ? null : drawer });
  },

  closeDrawer: () => set({ activeDrawer: null }),

  openCharacterEditor: (characterId) => {
    const { pinnedLeft, pinnedRight } = get();
    const isPinned = pinnedLeft === 'characters' || pinnedRight === 'characters';
    set({
      focusedCharacterId: characterId,
      ...(isPinned ? {} : { activeDrawer: 'characters' as DrawerId }),
    });
  },

  openWorldbookEditor: (worldbookId) => {
    const { pinnedLeft, pinnedRight } = get();
    const isPinned = pinnedLeft === 'world-info' || pinnedRight === 'world-info';
    set({
      focusedWorldbookId: worldbookId,
      ...(isPinned ? {} : { activeDrawer: 'world-info' as DrawerId }),
    });
  },

  clearFocusedCharacter: () => set({ focusedCharacterId: null }),
  clearFocusedWorldbook: () => set({ focusedWorldbookId: null }),

  togglePinLeft: (drawer) => {
    const { pinnedLeft, activeDrawer } = get();
    if (pinnedLeft === drawer) {
      set({ pinnedLeft: null });
    } else {
      set({
        pinnedLeft: drawer,
        activeDrawer: activeDrawer === drawer ? null : activeDrawer,
      });
    }
  },

  togglePinRight: (drawer) => {
    const { pinnedRight, activeDrawer } = get();
    if (pinnedRight === drawer) {
      set({ pinnedRight: null });
    } else {
      set({
        pinnedRight: drawer,
        activeDrawer: activeDrawer === drawer ? null : activeDrawer,
      });
    }
  },

  setChatMaxWidth: (chatMaxWidth) => {
    document.documentElement.style.setProperty(
      '--rst-chat-max-width',
      chatMaxWidth <= 0 ? '100%' : `${chatMaxWidth}px`,
    );
    set({ chatMaxWidth });
  },

  refreshHealth: async () => {
    set({ health: { kind: 'loading' } });
    try {
      const headers: Record<string, string> = {};
      const devToken = import.meta.env.VITE_DEV_TOKEN as string | undefined;
      if (devToken) {
        headers['x-rst-token'] = devToken;
      }
      const res = await fetch('/api/health', {
        credentials: 'same-origin',
        headers,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as HealthResponse;
      set({ health: { kind: 'ok', data } });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({ health: { kind: 'error', message } });
    }
  },
}));
