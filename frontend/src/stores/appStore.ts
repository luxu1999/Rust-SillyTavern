import { create } from 'zustand';
import {
  api,
  streamGenerateChat,
  type AssembledPrompt,
  type AuthorNoteConfig,
  type GenerateMode,
  type LlmConnectionPayload,
  type PersonaRecord,
  type ProviderKind,
  type SecretMask,
  type StoredCharacter,
  type StoredCharacterSummary,
  type StoredChatDetail,
  type StoredChatSummary,
  type StoredPresetSummary,
  type StoredWorldbookSummary,
  type TokenizerKind,
} from '@/api/client';

export interface ConnectionSettings {
  provider: ProviderKind;
  base_url: string;
  model: string;
}

interface AppDataState {
  initialized: boolean;
  characters: StoredCharacterSummary[];
  worldbooks: StoredWorldbookSummary[];
  presets: StoredPresetSummary[];
  personas: PersonaRecord[];
  chats: StoredChatSummary[];
  secrets: SecretMask[];

  activeCharacter: StoredCharacter | null;
  activeChat: StoredChatDetail | null;
  activePresetId: string | null;
  activePersonaId: string | null;
  activeWorldbookIds: string[];
  authorNote: AuthorNoteConfig;
  tokenizer: TokenizerKind;
  connection: ConnectionSettings;

  // Streaming & Prompt Inspector
  isGenerating: boolean;
  streamingText: string;
  streamingReasoning: string;
  streamingMode: GenerateMode | null;
  lastError: string | null;
  impersonateDraft: string | null;
  promptPreview: AssembledPrompt | null;
  promptInspectorOpen: boolean;

  bootstrapAll: () => Promise<void>;
  refreshCharacters: () => Promise<void>;
  refreshWorldbooks: () => Promise<void>;
  refreshPresets: () => Promise<void>;
  refreshPersonas: () => Promise<void>;
  refreshChats: () => Promise<void>;
  refreshSecrets: () => Promise<void>;

  selectCharacterAndOpenChat: (characterId: string) => Promise<void>;
  openChat: (chatId: string) => Promise<void>;
  createNewChatForActiveChar: () => Promise<void>;
  closeChatToWelcome: () => void;

  setActivePresetId: (id: string | null) => Promise<void>;
  setActivePersonaId: (id: string | null) => Promise<void>;
  toggleActiveWorldbook: (id: string) => Promise<void>;
  setAuthorNote: (note: AuthorNoteConfig) => Promise<void>;
  setConnection: (conn: ConnectionSettings) => Promise<void>;
  setTokenizer: (tok: TokenizerKind) => Promise<void>;

  sendUserMessageAndGenerate: (text: string) => Promise<void>;
  runGenerate: (mode: GenerateMode) => Promise<void>;
  abortActiveGeneration: () => Promise<void>;
  clearImpersonateDraft: () => void;
  clearError: () => void;

  openPromptInspector: () => Promise<void>;
  closePromptInspector: () => void;
}

const DEFAULT_CONNECTION: ConnectionSettings = {
  provider: 'open_ai_compatible',
  base_url: 'https://api.openai.com/v1',
  model: 'gpt-4o-mini',
};

const DEFAULT_AUTHOR_NOTE: AuthorNoteConfig = {
  content: '',
  depth: 4,
  role: 'system',
};

let activeAbortController: AbortController | null = null;

export const useAppStore = create<AppDataState>((set, get) => ({
  initialized: false,
  characters: [],
  worldbooks: [],
  presets: [],
  personas: [],
  chats: [],
  secrets: [],

  activeCharacter: null,
  activeChat: null,
  activePresetId: null,
  activePersonaId: null,
  activeWorldbookIds: [],
  authorNote: DEFAULT_AUTHOR_NOTE,
  tokenizer: 'cl100k_base',
  connection: DEFAULT_CONNECTION,

  isGenerating: false,
  streamingText: '',
  streamingReasoning: '',
  streamingMode: null,
  lastError: null,
  impersonateDraft: null,
  promptPreview: null,
  promptInspectorOpen: false,

  bootstrapAll: async () => {
    try {
      const [characters, worldbooks, presets, personas, chats, secrets, settings] =
        await Promise.all([
          api.listCharacters(),
          api.listWorldbooks(),
          api.listPresets(),
          api.listPersonas(),
          api.listChats(),
          api.listSecrets(),
          api.getSettings(),
        ]);

      const activePresetId =
        typeof settings.active_preset_id === 'string' ? settings.active_preset_id : null;
      const activePersonaId =
        typeof settings.active_persona_id === 'string'
          ? settings.active_persona_id
          : (personas.find((p) => p.is_default)?.id ?? personas[0]?.id ?? null);
      const activeWorldbookIds = Array.isArray(settings.active_worldbook_ids)
        ? settings.active_worldbook_ids.filter((x): x is string => typeof x === 'string')
        : [];
      const savedConn = settings.connection as Partial<ConnectionSettings> | undefined;
      const connection: ConnectionSettings = {
        provider: savedConn?.provider ?? DEFAULT_CONNECTION.provider,
        base_url: savedConn?.base_url ?? DEFAULT_CONNECTION.base_url,
        model: savedConn?.model ?? DEFAULT_CONNECTION.model,
      };
      const savedAn = settings.author_note as Partial<AuthorNoteConfig> | undefined;
      const authorNote: AuthorNoteConfig = {
        content: savedAn?.content ?? '',
        depth: typeof savedAn?.depth === 'number' ? savedAn.depth : 4,
        role: savedAn?.role ?? 'system',
      };
      const tokenizer: TokenizerKind =
        settings.tokenizer === 'o200k_base' || settings.tokenizer === 'char_estimate'
          ? settings.tokenizer
          : 'cl100k_base';

      set({
        initialized: true,
        characters,
        worldbooks,
        presets,
        personas,
        chats,
        secrets,
        activePresetId,
        activePersonaId,
        activeWorldbookIds,
        connection,
        authorNote,
        tokenizer,
      });
    } catch (err) {
      set({
        initialized: true,
        lastError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  refreshCharacters: async () => {
    const characters = await api.listCharacters();
    set({ characters });
  },

  refreshWorldbooks: async () => {
    const worldbooks = await api.listWorldbooks();
    set({ worldbooks });
  },

  refreshPresets: async () => {
    const presets = await api.listPresets();
    set({ presets });
  },

  refreshPersonas: async () => {
    const personas = await api.listPersonas();
    set({ personas });
  },

  refreshChats: async () => {
    const chats = await api.listChats();
    set({ chats });
  },

  refreshSecrets: async () => {
    const secrets = await api.listSecrets();
    set({ secrets });
  },

  selectCharacterAndOpenChat: async (characterId) => {
    const character = await api.getCharacter(characterId);
    const charChats = await api.listChats(characterId);
    if (charChats.length > 0) {
      const detail = await api.getChat(charChats[0].id);
      set({ activeCharacter: character, activeChat: detail, lastError: null });
    } else {
      const persona = get().personas.find((p) => p.id === get().activePersonaId);
      const created = await api.createChat({
        character_id: character.id,
        user_name: persona?.name || 'User',
      });
      await get().refreshChats();
      set({ activeCharacter: character, activeChat: created, lastError: null });
    }
  },

  openChat: async (chatId) => {
    const detail = await api.getChat(chatId);
    let character: StoredCharacter | null = null;
    if (detail.character_id) {
      try {
        character = await api.getCharacter(detail.character_id);
      } catch {
        character = null;
      }
    }
    set({ activeChat: detail, activeCharacter: character, lastError: null });
  },

  createNewChatForActiveChar: async () => {
    const { activeCharacter, personas, activePersonaId } = get();
    const persona = personas.find((p) => p.id === activePersonaId);
    const created = await api.createChat({
      character_id: activeCharacter?.id ?? null,
      user_name: persona?.name || 'User',
    });
    await get().refreshChats();
    set({ activeChat: created, lastError: null });
  },

  closeChatToWelcome: () => set({ activeChat: null }),

  setActivePresetId: async (id) => {
    set({ activePresetId: id });
    await api.putSettings({ active_preset_id: id });
  },

  setActivePersonaId: async (id) => {
    set({ activePersonaId: id });
    await api.putSettings({ active_persona_id: id });
  },

  toggleActiveWorldbook: async (id) => {
    const cur = get().activeWorldbookIds;
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    set({ activeWorldbookIds: next });
    await api.putSettings({ active_worldbook_ids: next });
  },

  setAuthorNote: async (authorNote) => {
    set({ authorNote });
    await api.putSettings({ author_note: authorNote });
  },

  setConnection: async (connection) => {
    set({ connection });
    await api.putSettings({ connection });
  },

  setTokenizer: async (tokenizer) => {
    set({ tokenizer });
    await api.putSettings({ tokenizer });
  },

  sendUserMessageAndGenerate: async (text) => {
    const trimmed = text.trim();
    if (!trimmed || get().isGenerating) return;

    let chat = get().activeChat;
    if (!chat) {
      const persona = get().personas.find((p) => p.id === get().activePersonaId);
      chat = await api.createChat({
        character_id: get().activeCharacter?.id ?? null,
        title: trimmed.slice(0, 32),
        user_name: persona?.name || 'User',
      });
      await get().refreshChats();
      set({ activeChat: chat });
    }

    const persona = get().personas.find((p) => p.id === get().activePersonaId);
    const userName = persona?.name || chat.header.user_name || 'User';

    const appended = await api.appendMessage(chat.id, {
      role: 'user',
      name: userName,
      content: trimmed,
    });
    set((state) => ({
      activeChat: state.activeChat
        ? { ...state.activeChat, messages: [...state.activeChat.messages, appended] }
        : null,
      lastError: null,
    }));

    await get().runGenerate('normal');
  },

  runGenerate: async (mode) => {
    const state = get();
    const chat = state.activeChat;
    if (!chat || state.isGenerating) return;

    activeAbortController?.abort();
    activeAbortController = new AbortController();

    set({
      isGenerating: true,
      streamingText: '',
      streamingReasoning: '',
      streamingMode: mode,
      lastError: null,
    });

    const llm: LlmConnectionPayload = {
      provider: state.connection.provider,
      base_url: state.connection.base_url,
      model: state.connection.model,
    };

    await streamGenerateChat(
      {
        chat_id: chat.id,
        preset_id: state.activePresetId,
        character_id: state.activeCharacter?.id ?? chat.character_id,
        persona_id: state.activePersonaId,
        worldbook_ids: state.activeWorldbookIds,
        author_note: state.authorNote.content.trim() ? state.authorNote : null,
        tokenizer: state.tokenizer,
        mode,
        llm,
      },
      {
        onToken: (delta) => {
          set((s) => ({ streamingText: s.streamingText + delta }));
        },
        onReasoning: (delta) => {
          set((s) => ({ streamingReasoning: s.streamingReasoning + delta }));
        },
        onDone: (payload) => {
          if (payload.mode === 'impersonate') {
            set({
              isGenerating: false,
              streamingText: '',
              streamingReasoning: '',
              streamingMode: null,
              impersonateDraft: payload.text,
            });
            return;
          }
          if (payload.message) {
            const savedMsg = payload.message;
            set((s) => {
              if (!s.activeChat) return { isGenerating: false };
              const exists = s.activeChat.messages.some((m) => m.id === savedMsg.id);
              const nextMessages = exists
                ? s.activeChat.messages.map((m) => (m.id === savedMsg.id ? savedMsg : m))
                : [...s.activeChat.messages, savedMsg];
              return {
                activeChat: { ...s.activeChat, messages: nextMessages },
                isGenerating: false,
                streamingText: '',
                streamingReasoning: '',
                streamingMode: null,
              };
            });
            void get().refreshChats();
          } else {
            set({
              isGenerating: false,
              streamingText: '',
              streamingReasoning: '',
              streamingMode: null,
            });
          }
        },
        onError: (error) => {
          set({
            isGenerating: false,
            streamingText: '',
            streamingReasoning: '',
            streamingMode: null,
            lastError: error,
          });
        },
      },
      activeAbortController.signal,
    );
  },

  abortActiveGeneration: async () => {
    const chat = get().activeChat;
    if (chat) {
      try {
        await api.abortGeneration(chat.id);
      } catch {
        // ignore network error on abort
      }
    }
    activeAbortController?.abort();
    activeAbortController = null;
    set({ isGenerating: false, streamingMode: null });
  },

  clearImpersonateDraft: () => set({ impersonateDraft: null }),
  clearError: () => set({ lastError: null }),

  openPromptInspector: async () => {
    const s = get();
    if (!s.activeChat) return;
    try {
      const preview = await api.previewPrompt({
        chat_id: s.activeChat.id,
        preset_id: s.activePresetId,
        character_id: s.activeCharacter?.id ?? s.activeChat.character_id,
        persona_id: s.activePersonaId,
        worldbook_ids: s.activeWorldbookIds,
        author_note: s.authorNote.content.trim() ? s.authorNote : null,
        tokenizer: s.tokenizer,
        mode: 'normal',
      });
      set({ promptPreview: preview, promptInspectorOpen: true, lastError: null });
    } catch (err) {
      set({ lastError: err instanceof Error ? err.message : String(err) });
    }
  },

  closePromptInspector: () => set({ promptInspectorOpen: false }),
}));
