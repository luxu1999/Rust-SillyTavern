import { create } from 'zustand';
import { api } from '@/api/client';
import {
  m3Api,
  type BackupFileEntry,
  type ChatSummaryData,
  type ImageAttachment,
  type InstalledExtension,
  type StoredGroup,
  type TextAttachmentInput,
} from '@/api/m3Client';
import {
  installStCompatRuntime,
  loadThirdPartyExtensions,
  type ExtensionLoadResult,
} from '@/compat/stShim';

interface M3State {
  extensions: InstalledExtension[];
  extensionLoadStatus: Record<string, ExtensionLoadResult>;
  legacyCompatEnabled: boolean;
  groups: StoredGroup[];
  activeGroupId: string | null;
  backups: BackupFileEntry[];
  chatSummary: ChatSummaryData;
  pendingImages: ImageAttachment[];
  pendingDocs: TextAttachmentInput[];

  bootstrapM3: () => Promise<void>;
  refreshExtensions: () => Promise<void>;
  refreshGroups: () => Promise<void>;
  refreshBackups: () => Promise<void>;
  refreshChatSummary: (chatId: string | null) => Promise<void>;
  setActiveGroupId: (id: string | null) => void;
  setLegacyCompatEnabled: (enabled: boolean) => Promise<void>;
  addPendingImage: (img: ImageAttachment) => void;
  removePendingImage: (index: number) => void;
  addPendingDoc: (doc: TextAttachmentInput) => void;
  removePendingDoc: (index: number) => void;
  clearPendingAttachments: () => void;
}

const DEFAULT_SUMMARY: ChatSummaryData = { text: '', depth: 2, enabled: true };

export const useM3Store = create<M3State>((set, get) => ({
  extensions: [],
  extensionLoadStatus: {},
  legacyCompatEnabled: true,
  groups: [],
  activeGroupId: null,
  backups: [],
  chatSummary: DEFAULT_SUMMARY,
  pendingImages: [],
  pendingDocs: [],

  bootstrapM3: async () => {
    try {
      const [extensions, groups, backups, settings] = await Promise.all([
        m3Api.listExtensions(),
        m3Api.listGroups(),
        m3Api.listBackups(),
        api.getSettings(),
      ]);
      const legacyCompatEnabled =
        typeof settings.legacy_compat_enabled === 'boolean'
          ? settings.legacy_compat_enabled
          : true;

      set({ extensions, groups, backups, legacyCompatEnabled });

      if (legacyCompatEnabled) {
        const loadStatus = await loadThirdPartyExtensions(extensions, true);
        set({ extensionLoadStatus: loadStatus });
      } else {
        await installStCompatRuntime(false);
      }
    } catch {
      // ignore offline bootstrap errors
    }
  },

  refreshExtensions: async () => {
    const extensions = await m3Api.listExtensions();
    set({ extensions });
    if (get().legacyCompatEnabled) {
      const loadStatus = await loadThirdPartyExtensions(extensions, true);
      set({ extensionLoadStatus: loadStatus });
    }
  },

  refreshGroups: async () => set({ groups: await m3Api.listGroups() }),
  refreshBackups: async () => set({ backups: await m3Api.listBackups() }),

  refreshChatSummary: async (chatId) => {
    if (!chatId) {
      set({ chatSummary: DEFAULT_SUMMARY });
      return;
    }
    try {
      const summary = await m3Api.getChatSummary(chatId);
      set({ chatSummary: summary });
    } catch {
      set({ chatSummary: DEFAULT_SUMMARY });
    }
  },

  setActiveGroupId: (activeGroupId) => set({ activeGroupId }),

  setLegacyCompatEnabled: async (enabled) => {
    set({ legacyCompatEnabled: enabled });
    await api.putSettings({ legacy_compat_enabled: enabled });
    if (enabled) {
      const loadStatus = await loadThirdPartyExtensions(get().extensions, true);
      set({ extensionLoadStatus: loadStatus });
    }
  },

  addPendingImage: (img) => set((s) => ({ pendingImages: [...s.pendingImages, img] })),
  removePendingImage: (idx) =>
    set((s) => ({ pendingImages: s.pendingImages.filter((_, i) => i !== idx) })),
  addPendingDoc: (doc) => set((s) => ({ pendingDocs: [...s.pendingDocs, doc] })),
  removePendingDoc: (idx) =>
    set((s) => ({ pendingDocs: s.pendingDocs.filter((_, i) => i !== idx) })),
  clearPendingAttachments: () => set({ pendingImages: [], pendingDocs: [] }),
}));
