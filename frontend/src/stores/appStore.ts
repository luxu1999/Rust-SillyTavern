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
  type StoredMessage,
  type StoredPresetSummary,
  type StoredWorldbookSummary,
  type StreamingAction,
  type TokenizerKind,
} from '@/api/client';
import { m3Api } from '@/api/m3Client';
import {
  abortAllGenerateRaw,
  collectExtensionMacroValues,
  getActiveExtensionPrompts,
  stEventSource,
  ST_EVENT_TYPES,
} from '@/compat/stShim';
import { useM2Store } from '@/stores/m2Store';
import { useM3Store } from '@/stores/m3Store';
import { useM4Store } from '@/stores/m4Store';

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
  isAborting: boolean;
  streamingText: string;
  streamingReasoning: string;
  streamingMode: GenerateMode | null;
  streamingAction: StreamingAction | null;
  streamingTargetMessageId: number | null;
  streamingTargetSwipeIndex: number | null;
  lastCompletedGeneration: {
    seq: number;
    chatId: string;
    action: StreamingAction;
    messageId: number;
    preContinueLength?: number;
  } | null;
  lastError: string | null;
  impersonateDraft: string | null;
  promptPreview: AssembledPrompt | null;
  promptInspectorOpen: boolean;

  // Quick Word-Count Override Bar (strictly overrides preset word-count module when a slot is active)
  wordCountPresets: [number, number, number];
  activeWordCountSlot: 0 | 1 | 2 | null;
  toggleWordCountSlot: (slot: 0 | 1 | 2) => void;
  setWordCountPresets: (next: [number, number, number]) => void;
  resetWordCountPresets: () => void;

  bootstrapAll: () => Promise<void>;
  refreshCharacters: () => Promise<void>;
  refreshWorldbooks: () => Promise<void>;
  refreshPresets: () => Promise<void>;
  refreshPersonas: () => Promise<void>;
  refreshChats: () => Promise<void>;
  refreshSecrets: () => Promise<void>;

  selectCharacterAndOpenChat: (characterId: string) => Promise<void>;
  openGroupChat: (groupId: string) => Promise<void>;
  openChat: (chatId: string) => Promise<void>;
  createNewChat: (opts?: { characterId?: string | null; title?: string }) => Promise<void>;
  createNewChatForActiveChar: () => Promise<void>;
  closeChatToWelcome: () => void;

  setActivePresetId: (id: string | null) => Promise<void>;
  setActivePersonaId: (id: string | null) => Promise<void>;
  syncActiveCharacter: (updated: StoredCharacter) => void;
  setChatLorebook: (chatId: string, worldName: string | null) => Promise<void>;
  toggleActiveWorldbook: (id: string) => Promise<void>;
  setAuthorNote: (note: AuthorNoteConfig) => Promise<void>;
  setConnection: (conn: ConnectionSettings) => Promise<void>;
  setTokenizer: (tok: TokenizerKind) => Promise<void>;

  sendUserMessageAndGenerate: (text: string) => Promise<void>;
  runGenerate: (mode: GenerateMode, speakerCharacterId?: string) => Promise<void>;
  abortActiveGeneration: () => Promise<void>;
  replaceMessageInActiveChat: (updated: StoredMessage) => void;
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

const WORD_COUNT_STORAGE_KEY = 'rst_quick_word_count_v1';
const DEFAULT_WORD_COUNT_PRESETS: [number, number, number] = [1000, 2000, 4000];

function clampWordCount(n: number, fallback: number): number {
  if (!Number.isFinite(n)) return fallback;
  return Math.max(100, Math.min(20000, Math.round(n)));
}

function loadWordCountPrefs(): {
  presets: [number, number, number];
  activeSlot: 0 | 1 | 2 | null;
} {
  try {
    const raw = localStorage.getItem(WORD_COUNT_STORAGE_KEY);
    if (!raw) return { presets: [...DEFAULT_WORD_COUNT_PRESETS], activeSlot: null };
    const parsed = JSON.parse(raw) as {
      presets?: unknown;
      activeSlot?: unknown;
    };
    const arr = Array.isArray(parsed.presets) ? parsed.presets : [];
    const presets: [number, number, number] = [
      clampWordCount(Number(arr[0]), DEFAULT_WORD_COUNT_PRESETS[0]),
      clampWordCount(Number(arr[1]), DEFAULT_WORD_COUNT_PRESETS[1]),
      clampWordCount(Number(arr[2]), DEFAULT_WORD_COUNT_PRESETS[2]),
    ];
    const slot =
      parsed.activeSlot === 0 || parsed.activeSlot === 1 || parsed.activeSlot === 2
        ? parsed.activeSlot
        : null;
    return { presets, activeSlot: slot };
  } catch {
    return { presets: [...DEFAULT_WORD_COUNT_PRESETS], activeSlot: null };
  }
}

function saveWordCountPrefs(presets: [number, number, number], activeSlot: 0 | 1 | 2 | null) {
  try {
    localStorage.setItem(WORD_COUNT_STORAGE_KEY, JSON.stringify({ presets, activeSlot }));
  } catch {
    // ignore storage quota errors
  }
}

const initialWordCountPrefs = loadWordCountPrefs();

let activeAbortController: AbortController | null = null;
let abortFallbackTimer: ReturnType<typeof setTimeout> | null = null;
let completedGenSeq = 0;

function clearAbortFallbackTimer() {
  if (abortFallbackTimer !== null) {
    clearTimeout(abortFallbackTimer);
    abortFallbackTimer = null;
  }
}

function notifyAndroidKeepAlive(active: boolean, label?: string) {
  const bridge = (
    window as unknown as {
      __RST_ANDROID_KEEPALIVE__?: { start?: (msg: string) => void; stop?: () => void };
    }
  ).__RST_ANDROID_KEEPALIVE__;
  try {
    if (active) {
      bridge?.start?.(label || 'Rust-SillyTavern 正在后台生成回复…');
    } else {
      bridge?.stop?.();
    }
  } catch {
    // ignore non-Android platforms
  }
}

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
  isAborting: false,
  streamingText: '',
  streamingReasoning: '',
  streamingMode: null,
  streamingAction: null,
  streamingTargetMessageId: null,
  streamingTargetSwipeIndex: null,
  lastCompletedGeneration: null,
  lastError: null,
  impersonateDraft: null,
  promptPreview: null,
  promptInspectorOpen: false,

  wordCountPresets: initialWordCountPrefs.presets,
  activeWordCountSlot: initialWordCountPrefs.activeSlot,

  toggleWordCountSlot: (slot) =>
    set((s) => {
      const nextSlot = s.activeWordCountSlot === slot ? null : slot;
      saveWordCountPrefs(s.wordCountPresets, nextSlot);
      return { activeWordCountSlot: nextSlot };
    }),

  setWordCountPresets: (next) =>
    set((s) => {
      const cleaned: [number, number, number] = [
        clampWordCount(next[0], DEFAULT_WORD_COUNT_PRESETS[0]),
        clampWordCount(next[1], DEFAULT_WORD_COUNT_PRESETS[1]),
        clampWordCount(next[2], DEFAULT_WORD_COUNT_PRESETS[2]),
      ];
      saveWordCountPrefs(cleaned, s.activeWordCountSlot);
      return { wordCountPresets: cleaned };
    }),

  resetWordCountPresets: () =>
    set((s) => {
      const defaults: [number, number, number] = [...DEFAULT_WORD_COUNT_PRESETS];
      saveWordCountPrefs(defaults, s.activeWordCountSlot);
      return { wordCountPresets: defaults };
    }),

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
    useM3Store.getState().setActiveGroupId(null);
    const character = await api.getCharacter(characterId);
    // Auto-switch to character's linked Persona if configured
    const linkedPersonaId =
      typeof character.card.data.extensions?.rst_linked_persona_id === 'string'
        ? character.card.data.extensions.rst_linked_persona_id.trim()
        : '';
    if (
      linkedPersonaId &&
      linkedPersonaId !== get().activePersonaId &&
      get().personas.some((p) => p.id === linkedPersonaId)
    ) {
      await get().setActivePersonaId(linkedPersonaId);
    }
    const charChats = await api.listChats(characterId);
    if (charChats.length > 0) {
      const detail = await api.getChat(charChats[0].id);
      set({ activeCharacter: character, activeChat: detail, lastError: null });
      void stEventSource.emit(ST_EVENT_TYPES.CHAT_CHANGED, detail.id);
    } else {
      const persona = get().personas.find((p) => p.id === get().activePersonaId);
      const created = await api.createChat({
        character_id: character.id,
        user_name: persona?.name || 'User',
      });
      await get().refreshChats();
      set({ activeCharacter: character, activeChat: created, lastError: null });
      void stEventSource.emit(ST_EVENT_TYPES.CHAT_CHANGED, created.id);
    }
  },

  openGroupChat: async (groupId) => {
    const groupChats = await m3Api.listGroupChats(groupId);
    if (groupChats.length > 0) {
      await get().openChat(groupChats[0].id);
      useM3Store.getState().setActiveGroupId(groupId);
    } else {
      const persona = get().personas.find((p) => p.id === get().activePersonaId);
      const created = await m3Api.createGroupChat(groupId, persona?.name || 'User');
      await get().refreshChats();
      useM3Store.getState().setActiveGroupId(groupId);
      set({ activeCharacter: null, activeChat: created, lastError: null });
      void stEventSource.emit(ST_EVENT_TYPES.CHAT_CHANGED, created.id);
    }
  },

  openChat: async (chatId) => {
    const detail = await api.getChat(chatId);
    const rawGroupId = detail.header.chat_metadata?.group_id;
    const groupId = typeof rawGroupId === 'string' && rawGroupId.trim() ? rawGroupId : null;
    useM3Store.getState().setActiveGroupId(groupId);

    let character: StoredCharacter | null = null;
    if (detail.character_id) {
      try {
        character = await api.getCharacter(detail.character_id);
        const linkedPersonaId =
          typeof character.card.data.extensions?.rst_linked_persona_id === 'string'
            ? character.card.data.extensions.rst_linked_persona_id.trim()
            : '';
        if (
          linkedPersonaId &&
          linkedPersonaId !== get().activePersonaId &&
          get().personas.some((p) => p.id === linkedPersonaId)
        ) {
          await get().setActivePersonaId(linkedPersonaId);
        }
      } catch {
        character = null;
      }
    }
    if (get().activeChat?.id && get().activeChat?.id !== detail.id) {
      abortAllGenerateRaw();
    }
    set({ activeChat: detail, activeCharacter: character, lastError: null });
    void stEventSource.emit(ST_EVENT_TYPES.CHAT_CHANGED, detail.id);
  },

  createNewChat: async (opts) => {
    const { personas, activePersonaId } = get();
    const persona = personas.find((p) => p.id === activePersonaId);
    useM3Store.getState().setActiveGroupId(null);
    let character: StoredCharacter | null = null;
    if (opts?.characterId) {
      try {
        character = await api.getCharacter(opts.characterId);
      } catch {
        character = null;
      }
    }
    const created = await api.createChat({
      character_id: character?.id ?? null,
      title: opts?.title?.trim() || undefined,
      user_name: persona?.name || 'User',
    });
    await get().refreshChats();
    set({ activeCharacter: character, activeChat: created, lastError: null });
    void stEventSource.emit(ST_EVENT_TYPES.CHAT_CHANGED, created.id);
  },

  createNewChatForActiveChar: async () => {
    const { activeCharacter, personas, activePersonaId } = get();
    const persona = personas.find((p) => p.id === activePersonaId);
    const activeGroupId = useM3Store.getState().activeGroupId;
    if (activeGroupId) {
      const created = await m3Api.createGroupChat(activeGroupId, persona?.name || 'User');
      await get().refreshChats();
      set({ activeCharacter: null, activeChat: created, lastError: null });
      void stEventSource.emit(ST_EVENT_TYPES.CHAT_CHANGED, created.id);
      return;
    }
    const created = await api.createChat({
      character_id: activeCharacter?.id ?? null,
      user_name: persona?.name || 'User',
    });
    await get().refreshChats();
    set({ activeChat: created, lastError: null });
    void stEventSource.emit(ST_EVENT_TYPES.CHAT_CHANGED, created.id);
  },

  closeChatToWelcome: () => {
    useM3Store.getState().setActiveGroupId(null);
    set({ activeChat: null });
  },

  setActivePresetId: async (id) => {
    set({ activePresetId: id });
    await api.putSettings({ active_preset_id: id });
    const name = get().presets.find((p) => p.id === id)?.name ?? '';
    void stEventSource.emit(ST_EVENT_TYPES.OAI_PRESET_CHANGED_AFTER, name);
    void stEventSource.emit(ST_EVENT_TYPES.PRESET_CHANGED, { apiId: 'openai', name });
  },

  setActivePersonaId: async (id) => {
    set({ activePersonaId: id });
    await api.putSettings({ active_persona_id: id });
  },

  syncActiveCharacter: (updated) => {
    set((s) =>
      s.activeCharacter && s.activeCharacter.id === updated.id
        ? { activeCharacter: updated }
        : s,
    );
  },

  setChatLorebook: async (chatId, worldName) => {
    const clean = worldName?.trim() || null;
    const updated = await api.patchChatMetadata(chatId, { world_info: clean });
    set((s) =>
      s.activeChat && s.activeChat.id === chatId ? { activeChat: updated } : s,
    );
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
    const m3 = useM3Store.getState();
    const hasAttachments = m3.pendingImages.length > 0 || m3.pendingDocs.length > 0;
    const trimmed = text.trim();
    if ((!trimmed && !hasAttachments) || get().isGenerating) return;
    const messageBody =
      trimmed ||
      [
        ...m3.pendingImages.map((img) => `[Image: ${img.name || 'image'}]`),
        ...m3.pendingDocs.map((doc) => `[Document: ${doc.name}]`),
      ].join(' ');

    let chat = get().activeChat;
    if (!chat) {
      const persona = get().personas.find((p) => p.id === get().activePersonaId);
      chat = await api.createChat({
        character_id: get().activeCharacter?.id ?? null,
        title: messageBody.slice(0, 32),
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
      content: messageBody,
    });
    set((state) => ({
      activeChat: state.activeChat
        ? { ...state.activeChat, messages: [...state.activeChat.messages, appended] }
        : null,
      lastError: null,
    }));
    const nextLen = (get().activeChat?.messages.length ?? 1) - 1;
    void stEventSource.emit(ST_EVENT_TYPES.MESSAGE_SENT, Math.max(0, nextLen));

    await get().runGenerate('normal');
  },

  runGenerate: async (mode, speakerCharacterId) => {
    const state = get();
    const chat = state.activeChat;
    if (!chat || state.isGenerating) return;

    // Resolve exact target floor from the physical tail message (`messages[messages.length - 1]`),
    // mirroring the backend state machine so in-place streaming starts immediately with zero flicker.
    const msgs = chat.messages;
    const lastMsg = msgs.length > 0 ? msgs[msgs.length - 1] : null;
    let initialAction: StreamingAction = 'append';
    let targetMessageId: number | null = null;
    let targetSwipeIndex: number | null = null;
    let preContinueLength: number | undefined;

    if (mode === 'impersonate') {
      initialAction = 'impersonate';
    } else if (mode === 'regenerate') {
      if (lastMsg && lastMsg.role === 'assistant') {
        if (msgs.length === 1) {
          const hasAltGreetings = (lastMsg.swipes?.length ?? 1) > 1;
          useM2Store
            .getState()
            .showToast(
              hasAltGreetings
                ? '当前仅包含开场白 (#0)，已禁止覆盖；请点击消息右上角的 < / > 切换备选开场白，或先发送消息后再重新生成。'
                : '当前仅包含开场白 (#0)，已禁止覆盖开场白；请先发送消息后再使用重新生成。',
              'info',
            );
          return;
        }
        initialAction = 'regenerate_swipe';
        targetMessageId = lastMsg.id;
        targetSwipeIndex = Math.max(1, lastMsg.swipes?.length ?? 1);
      } else {
        // Tail is a user/system message (e.g. right after deleting the latest AI floor):
        // generate a brand-new assistant reply floor below it instead of overwriting an earlier floor.
        initialAction = 'append';
      }
    } else if (mode === 'continue') {
      // Continue writes seamlessly into a brand-new assistant floor (`#N` -> `#N+1`) directly below,
      // preserving `#N` untouched and triggering full post-generation plugin audit on `#N+1`.
      initialAction = 'append';
    }

    const m3State = useM3Store.getState();
    const imageAttachments = m3State.pendingImages;
    const textAttachments = m3State.pendingDocs;
    const activeGroupId = m3State.activeGroupId;

    clearAbortFallbackTimer();
    activeAbortController?.abort();
    activeAbortController = new AbortController();

    set({
      isGenerating: true,
      isAborting: false,
      streamingText: '',
      streamingReasoning: '',
      streamingMode: mode,
      streamingAction: initialAction,
      streamingTargetMessageId: targetMessageId,
      streamingTargetSwipeIndex: targetSwipeIndex,
      ...(initialAction === 'impersonate' ? { impersonateDraft: '' } : {}),
      lastError: null,
    });
    if (imageAttachments.length > 0 || textAttachments.length > 0) {
      m3State.clearPendingAttachments();
    }
    notifyAndroidKeepAlive(true, 'Rust-SillyTavern 正在后台生成回复…');
    // Abort any lingering background extension `generateRaw` requests immediately so the new
    // main generation never queues behind a stale post-turn audit/rewrite call on the relay.
    abortAllGenerateRaw();
    // Emit GENERATION_STARTED *before* snapshotting extension prompts (matches Official SillyTavern
    // lifecycle so plugins hooking GENERATION_STARTED update prompt slots for THIS exact turn).
    await stEventSource.emit(ST_EVENT_TYPES.GENERATION_STARTED, mode);
    const extensionPrompts = getActiveExtensionPrompts();

    const m4State = useM4Store.getState();
    const sAdv = m4State.advancedSamplers;
    let parsedLogitBias: Record<string, number> | undefined;
    if (sAdv.logit_bias_json.trim()) {
      try {
        parsedLogitBias = JSON.parse(sAdv.logit_bias_json) as Record<string, number>;
      } catch {
        // ignore invalid user JSON
      }
    }
    let parsedTools: unknown[] | undefined;
    if (sAdv.tools_json.trim()) {
      try {
        const arr = JSON.parse(sAdv.tools_json) as unknown;
        if (Array.isArray(arr)) parsedTools = arr;
      } catch {
        // ignore invalid user JSON
      }
    }
    const stopSequences = sAdv.stop_strings
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    const llm: LlmConnectionPayload = {
      provider: state.connection.provider,
      base_url: state.connection.base_url,
      model: state.connection.model,
      top_k: sAdv.top_k,
      min_p: sAdv.min_p,
      repetition_penalty: sAdv.repetition_penalty,
      seed: sAdv.seed,
      cfg_scale: sAdv.cfg_scale,
      logit_bias: parsedLogitBias,
      logprobs: sAdv.logprobs,
      top_logprobs: sAdv.logprobs ? sAdv.top_logprobs : null,
      tools: parsedTools,
      prompt_caching: sAdv.prompt_caching,
      stop_sequences: stopSequences.length > 0 ? stopSequences : undefined,
      auto_parse_think_tags: useM2Store.getState().autoParseThinkTags,
    };

    const activeMinWords =
      mode === 'impersonate' || state.activeWordCountSlot === null
        ? null
        : state.wordCountPresets[state.activeWordCountSlot] ?? null;

    await streamGenerateChat(
      {
        chat_id: chat.id,
        preset_id: state.activePresetId,
        character_id: state.activeCharacter?.id ?? chat.character_id,
        group_id: activeGroupId,
        speaker_character_id: speakerCharacterId ?? null,
        persona_id: state.activePersonaId,
        worldbook_ids: state.activeWorldbookIds,
        author_note: state.authorNote.content.trim() ? state.authorNote : null,
        extension_prompts: extensionPrompts,
        extra_macros: collectExtensionMacroValues(),
        image_attachments: imageAttachments,
        text_attachments: textAttachments,
        rag: m4State.ragConfig.enabled ? m4State.ragConfig : null,
        tokenizer: state.tokenizer,
        mode,
        min_word_count: activeMinWords,
        llm,
      },
      {
        onMeta: (meta) => {
          const serverAction = meta.action;
          if (
            serverAction === 'append' ||
            serverAction === 'regenerate_swipe' ||
            serverAction === 'continue_append' ||
            serverAction === 'impersonate'
          ) {
            set({
              streamingAction: serverAction,
              streamingTargetMessageId:
                typeof meta.target_message_id === 'number' ? meta.target_message_id : null,
              streamingTargetSwipeIndex:
                typeof meta.target_swipe_index === 'number' ? meta.target_swipe_index : null,
            });
          }
        },
        onToken: (delta) => {
          set((s) => {
            const nextText = s.streamingText + delta;
            if (s.streamingAction === 'impersonate') {
              return { streamingText: nextText, impersonateDraft: nextText };
            }
            return { streamingText: nextText };
          });
        },
        onReasoning: (delta) => {
          set((s) => ({ streamingReasoning: s.streamingReasoning + delta }));
        },
        onDone: (payload) => {
          clearAbortFallbackTimer();
          activeAbortController = null;
          notifyAndroidKeepAlive(false);
          const resolvedAction = payload.action ?? get().streamingAction;
          if (payload.mode === 'impersonate' || resolvedAction === 'impersonate') {
            const finalDraft = payload.text || get().streamingText;
            set({
              isGenerating: false,
              isAborting: false,
              streamingText: '',
              streamingReasoning: '',
              streamingMode: null,
              streamingAction: null,
              streamingTargetMessageId: null,
              streamingTargetSwipeIndex: null,
              impersonateDraft: finalDraft,
            });
            void stEventSource.emit(ST_EVENT_TYPES.IMPERSONATE_READY, finalDraft);
            // Do NOT emit chat-floor `GENERATION_ENDED` on Impersonate so post-chapter audit plugins
            // (e.g. Continuity Guard) never mis-trigger on a user input draft!
            if (payload.aborted) {
              void stEventSource.emit(ST_EVENT_TYPES.GENERATION_STOPPED, 0);
            }
            return;
          }
          if (payload.message) {
            const savedMsg = payload.message;
            const completionAction: StreamingAction =
              resolvedAction === 'regenerate_swipe' || resolvedAction === 'continue_append'
                ? resolvedAction
                : 'append';
            const nextSeq = ++completedGenSeq;
            set((s) => {
              if (!s.activeChat) {
                return {
                  isGenerating: false,
                  isAborting: false,
                  streamingText: '',
                  streamingReasoning: '',
                  streamingMode: null,
                  streamingAction: null,
                  streamingTargetMessageId: null,
                  streamingTargetSwipeIndex: null,
                };
              }
              const exists = s.activeChat.messages.some((m) => m.id === savedMsg.id);
              const nextMessages = exists
                ? s.activeChat.messages.map((m) => (m.id === savedMsg.id ? savedMsg : m))
                : [...s.activeChat.messages, savedMsg];
              return {
                activeChat: { ...s.activeChat, messages: nextMessages },
                isGenerating: false,
                isAborting: false,
                streamingText: '',
                streamingReasoning: '',
                streamingMode: null,
                streamingAction: null,
                streamingTargetMessageId: null,
                streamingTargetSwipeIndex: null,
                lastCompletedGeneration: {
                  seq: nextSeq,
                  chatId: s.activeChat.id,
                  action: completionAction,
                  messageId: savedMsg.id,
                  preContinueLength,
                },
              };
            });
            void get().refreshChats();
            const m4After = useM4Store.getState();
            m4After.setLastDiagnostics(payload.logprobs ?? [], payload.tool_calls ?? []);
            if (!payload.aborted && m4After.expressionsEnabled && savedMsg.content) {
              void m4After.detectEmotionForText(savedMsg.content);
            }
            if (!payload.aborted && m4After.ttsConfig.autoSpeak && savedMsg.content) {
              void m4After.speakText(savedMsg.content);
            }
            const savedArrayIndex = Math.max(
              0,
              get().activeChat?.messages.findIndex((m) => m.id === savedMsg.id) ?? 0,
            );
            if (resolvedAction === 'regenerate_swipe') {
              void stEventSource.emit(ST_EVENT_TYPES.MESSAGE_SWIPED, savedArrayIndex);
            }
            void stEventSource.emit(ST_EVENT_TYPES.MESSAGE_RECEIVED, savedArrayIndex);
            void stEventSource.emit(
              payload.aborted ? ST_EVENT_TYPES.GENERATION_STOPPED : ST_EVENT_TYPES.GENERATION_ENDED,
              savedArrayIndex,
            );
          } else {
            set({
              isGenerating: false,
              isAborting: false,
              streamingText: '',
              streamingReasoning: '',
              streamingMode: null,
              streamingAction: null,
              streamingTargetMessageId: null,
              streamingTargetSwipeIndex: null,
            });
            void stEventSource.emit(
              payload.aborted ? ST_EVENT_TYPES.GENERATION_STOPPED : ST_EVENT_TYPES.GENERATION_ENDED,
              0,
            );
          }
        },
        onError: (error) => {
          clearAbortFallbackTimer();
          activeAbortController = null;
          notifyAndroidKeepAlive(false);
          set({
            isGenerating: false,
            isAborting: false,
            streamingText: '',
            streamingReasoning: '',
            streamingMode: null,
            streamingAction: null,
            streamingTargetMessageId: null,
            streamingTargetSwipeIndex: null,
            lastError: error,
          });
          // Emit GENERATION_STOPPED (not GENERATION_ENDED) on error so post-generation plugins
          // never mis-trigger audits or retries against a stale floor from an earlier turn.
          void stEventSource.emit(ST_EVENT_TYPES.GENERATION_STOPPED, 0);
        },
      },
      activeAbortController.signal,
    );
  },

  abortActiveGeneration: async () => {
    abortAllGenerateRaw();
    const state = get();
    if (!state.isGenerating || state.isAborting) return;
    const chat = state.activeChat;
    const actionAtAbort = state.streamingAction;
    const partialText = state.streamingText;

    set({ isAborting: true });

    // Ask backend to stop cleanly FIRST so it persists any partial text/reasoning and sends `done`
    // over the still-open SSE stream, keeping frontend and SQLite 100% synchronized.
    let backendSignaled = false;
    if (chat) {
      try {
        const res = await api.abortGeneration(chat.id);
        backendSignaled = Boolean(res.aborted);
      } catch {
        backendSignaled = false;
      }
    }

    const forceFinalizeAbort = () => {
      clearAbortFallbackTimer();
      activeAbortController?.abort();
      activeAbortController = null;
      notifyAndroidKeepAlive(false);
      const stillGenerating = get().isGenerating;
      if (!stillGenerating) return;
      set((s) => ({
        isGenerating: false,
        isAborting: false,
        streamingText: '',
        streamingReasoning: '',
        streamingMode: null,
        streamingAction: null,
        streamingTargetMessageId: null,
        streamingTargetSwipeIndex: null,
        ...(actionAtAbort === 'impersonate' && (s.streamingText || partialText)
          ? { impersonateDraft: s.streamingText || partialText }
          : {}),
      }));
      void stEventSource.emit(ST_EVENT_TYPES.GENERATION_STOPPED);
      if (chat && actionAtAbort !== 'impersonate') {
        void get().openChat(chat.id);
      }
    };

    if (!backendSignaled) {
      forceFinalizeAbort();
      return;
    }

    // Wait briefly for backend's graceful `done` event; fall back to hard-abort + resync if stalled.
    clearAbortFallbackTimer();
    abortFallbackTimer = setTimeout(forceFinalizeAbort, 2000);
  },

  replaceMessageInActiveChat: (updated) =>
    set((s) => {
      if (!s.activeChat) return {};
      return {
        activeChat: {
          ...s.activeChat,
          messages: s.activeChat.messages.map((m) => (m.id === updated.id ? updated : m)),
        },
      };
    }),

  clearImpersonateDraft: () => set({ impersonateDraft: null }),
  clearError: () => set({ lastError: null }),

  openPromptInspector: async () => {
    const s = get();
    if (!s.activeChat) return;
    const m3 = useM3Store.getState();
    const m4 = useM4Store.getState();
    const activeMinWords =
      s.activeWordCountSlot === null ? null : s.wordCountPresets[s.activeWordCountSlot] ?? null;
    try {
      const preview = await api.previewPrompt({
        chat_id: s.activeChat.id,
        preset_id: s.activePresetId,
        character_id: s.activeCharacter?.id ?? s.activeChat.character_id,
        group_id: m3.activeGroupId,
        persona_id: s.activePersonaId,
        worldbook_ids: s.activeWorldbookIds,
        author_note: s.authorNote.content.trim() ? s.authorNote : null,
        extension_prompts: getActiveExtensionPrompts(),
        extra_macros: collectExtensionMacroValues(),
        image_attachments: m3.pendingImages,
        text_attachments: m3.pendingDocs,
        rag: m4.ragConfig.enabled ? m4.ragConfig : null,
        tokenizer: s.tokenizer,
        mode: 'normal',
        min_word_count: activeMinWords,
      });
      set({ promptPreview: preview, promptInspectorOpen: true, lastError: null });
    } catch (err) {
      set({ lastError: err instanceof Error ? err.message : String(err) });
    }
  },

  closePromptInspector: () => set({ promptInspectorOpen: false }),
}));
