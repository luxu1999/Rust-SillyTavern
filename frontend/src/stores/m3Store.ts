import { create } from 'zustand';
import { api } from '@/api/client';
import {
  m3Api,
  type BackupFileEntry,
  type BatchUpdateResult,
  type ChatSummaryData,
  type ExtensionUpdateStatus,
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
  extensionUpdates: Record<string, ExtensionUpdateStatus>;
  checkingExtensionUpdates: boolean;
  updatingExtensionIds: string[];
  legacyCompatEnabled: boolean;
  groups: StoredGroup[];
  activeGroupId: string | null;
  backups: BackupFileEntry[];
  chatSummary: ChatSummaryData;
  pendingImages: ImageAttachment[];
  pendingDocs: TextAttachmentInput[];

  bootstrapM3: () => Promise<void>;
  refreshExtensions: () => Promise<void>;
  checkExtensionUpdates: () => Promise<ExtensionUpdateStatus[]>;
  updateSingleExtension: (id: string) => Promise<InstalledExtension>;
  updateBatchExtensions: (ids?: string[]) => Promise<BatchUpdateResult>;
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
  extensionUpdates: {},
  checkingExtensionUpdates: false,
  updatingExtensionIds: [],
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

  checkExtensionUpdates: async () => {
    set({ checkingExtensionUpdates: true });
    try {
      const statuses = await m3Api.checkExtensionUpdates();
      const map: Record<string, ExtensionUpdateStatus> = {};
      for (const st of statuses) {
        map[st.id] = st;
      }
      set({ extensionUpdates: map });
      return statuses;
    } finally {
      set({ checkingExtensionUpdates: false });
    }
  },

  updateSingleExtension: async (id) => {
    set((s) => ({
      updatingExtensionIds: s.updatingExtensionIds.includes(id)
        ? s.updatingExtensionIds
        : [...s.updatingExtensionIds, id],
    }));
    try {
      const updated = await m3Api.updateExtension(id);
      await get().refreshExtensions();
      set((s) => {
        const prev = s.extensionUpdates[id];
        return {
          extensionUpdates: {
            ...s.extensionUpdates,
            [id]: {
              id: updated.id,
              display_name: updated.display_name,
              local_version: updated.version,
              remote_version: updated.version || prev?.remote_version || null,
              local_commit: updated.commit_sha ?? null,
              remote_commit: updated.commit_sha ?? null,
              branch: updated.branch ?? prev?.branch ?? null,
              source_url: updated.source_url,
              has_update: false,
              can_update: Boolean(updated.source_url),
              status: 'up_to_date',
              error: null,
            },
          },
        };
      });
      return updated;
    } finally {
      set((s) => ({
        updatingExtensionIds: s.updatingExtensionIds.filter((x) => x !== id),
      }));
    }
  },

  updateBatchExtensions: async (ids) => {
    const targetIds =
      ids && ids.length > 0
        ? ids
        : Object.values(get().extensionUpdates)
            .filter((u) => u.has_update && u.can_update)
            .map((u) => u.id);
    set((s) => ({
      updatingExtensionIds: Array.from(new Set([...s.updatingExtensionIds, ...targetIds])),
    }));
    try {
      const result = await m3Api.updateAllExtensions(ids);
      await get().refreshExtensions();
      set((s) => {
        const nextUpdates = { ...s.extensionUpdates };
        for (const ext of result.updated) {
          nextUpdates[ext.id] = {
            id: ext.id,
            display_name: ext.display_name,
            local_version: ext.version,
            remote_version: ext.version || null,
            local_commit: ext.commit_sha ?? null,
            remote_commit: ext.commit_sha ?? null,
            branch: ext.branch ?? null,
            source_url: ext.source_url,
            has_update: false,
            can_update: Boolean(ext.source_url),
            status: 'up_to_date',
            error: null,
          };
        }
        return { extensionUpdates: nextUpdates };
      });
      return result;
    } finally {
      set((s) => ({
        updatingExtensionIds: s.updatingExtensionIds.filter((x) => !targetIds.includes(x)),
      }));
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
