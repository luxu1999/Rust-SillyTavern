import type {
  ExtensionPromptInjection,
  ImageAttachment,
  TextAttachmentInput,
} from '@/api/m3Client';
import type { RagQueryConfig, TokenLogprob, ToolCallEvent } from '@/api/m4Client';

export type ProviderKind =
  | 'open_ai_compatible'
  | 'anthropic'
  | 'google_gemini'
  | 'text_completion'
  | 'novel_ai'
  | 'ai_horde';
export type PromptRole = 'system' | 'user' | 'assistant';
export type TokenizerKind = 'cl100k_base' | 'o200k_base' | 'char_estimate';
export type GenerateMode = 'normal' | 'regenerate' | 'continue' | 'impersonate';
export type StreamingAction = 'append' | 'regenerate_swipe' | 'continue_append' | 'impersonate';

export interface SecretMask {
  id: string;
  is_set: boolean;
  preview: string;
}

export interface CharacterData {
  name: string;
  description: string;
  personality: string;
  scenario: string;
  first_mes: string;
  mes_example: string;
  creator_notes: string;
  system_prompt: string;
  post_history_instructions: string;
  alternate_greetings: string[];
  tags: string[];
  creator: string;
  character_version: string;
  character_book?: unknown;
  extensions?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface CharacterCard {
  spec: string;
  spec_version: string;
  data: CharacterData;
  [key: string]: unknown;
}

export interface StoredCharacterSummary {
  id: string;
  name: string;
  avatar_file: string;
  spec_version: string;
  is_favorite: boolean;
  tags: string[];
  creator: string;
  description_preview?: string;
  has_creator_notes?: boolean;
  has_embedded_lorebook?: boolean;
  embedded_lorebook_entries?: number;
  linked_world?: string | null;
  extra_worlds?: string[];
  alternate_greetings_count?: number;
  linked_persona_id?: string | null;
  created_at: number;
  updated_at: number;
}

export interface StoredCharacter {
  id: string;
  name: string;
  avatar_file: string;
  spec_version: string;
  is_favorite: boolean;
  tags: string[];
  card: CharacterCard;
  created_at: number;
  updated_at: number;
}

export interface WorldbookEntry {
  uid: number;
  key: string[];
  keysecondary: string[];
  comment: string;
  content: string;
  constant: boolean;
  vectorized: boolean;
  selective: boolean;
  selectiveLogic: number;
  order: number;
  position: number;
  disable: boolean;
  ignoreBudget?: boolean;
  excludeRecursion?: boolean;
  preventRecursion?: boolean;
  scanDepth?: number | null;
  group?: string;
  groupWeight?: number;
  depth: number;
  role?: number | null;
  probability?: number;
  useProbability?: boolean;
  [key: string]: unknown;
}

export interface Worldbook {
  name: string;
  description?: string;
  scan_depth?: number | null;
  token_budget?: number | null;
  recursive_scanning?: boolean | null;
  entries: Record<string, WorldbookEntry>;
  [key: string]: unknown;
}

export interface StoredWorldbookSummary {
  id: string;
  name: string;
  entry_count: number;
  created_at: number;
  updated_at: number;
}

export interface StoredWorldbook {
  id: string;
  name: string;
  worldbook: Worldbook;
  created_at: number;
  updated_at: number;
}

export interface PromptItem {
  identifier: string;
  name: string;
  enabled?: boolean;
  role?: string;
  content?: string;
  system_prompt?: boolean;
  marker?: boolean;
  injection_position?: number;
  injection_depth?: number;
  injection_order?: number;
  [key: string]: unknown;
}

export interface PromptOrderEntry {
  identifier: string;
  enabled: boolean;
}

export interface PromptOrderGroup {
  character_id: number;
  order: PromptOrderEntry[];
}

export interface ChatCompletionPreset {
  temperature?: number | null;
  top_p?: number | null;
  top_k?: number | null;
  top_a?: number | null;
  min_p?: number | null;
  frequency_penalty?: number | null;
  presence_penalty?: number | null;
  repetition_penalty?: number | null;
  seed?: number | null;
  openai_max_context?: number | null;
  openai_max_tokens?: number | null;
  stream_openai?: boolean | null;
  squash_system_messages?: boolean | null;
  use_sysprompt?: boolean | null;
  names_behavior?: number | null;
  continue_prefill?: boolean | null;
  media_inlining?: boolean | null;
  function_calling?: boolean | null;
  enable_web_search?: boolean | null;
  show_thoughts?: boolean | null;
  reasoning_effort?: string | null;
  prompts: PromptItem[];
  prompt_order: PromptOrderGroup[];
  [key: string]: unknown;
}

export interface StoredPresetSummary {
  id: string;
  name: string;
  kind: string;
  prompt_count: number;
  created_at: number;
  updated_at: number;
}

export interface StoredPreset {
  id: string;
  name: string;
  kind: string;
  preset: ChatCompletionPreset;
  created_at: number;
  updated_at: number;
}

export interface PersonaRecord {
  id: string;
  name: string;
  avatar_file: string;
  description: string;
  is_default: boolean;
  position: number;
  depth: number;
  role: number;
  lorebook_id?: string | null;
}

export interface StoredChatSummary {
  id: string;
  character_id: string | null;
  title: string;
  message_count: number;
  last_message_preview: string;
  parent_chat_id: string | null;
  branch_from_mes_index: number | null;
  created_at: number;
  updated_at: number;
}

export interface StoredMessage {
  id: number;
  chat_id: string;
  mes_index: number;
  role: string;
  name: string;
  content: string;
  reasoning: string | null;
  is_hidden: boolean;
  swipes: string[];
  swipe_id: number;
  created_at: number;
  updated_at: number;
}

export interface StoredChatDetail {
  id: string;
  character_id: string | null;
  title: string;
  header: {
    user_name: string;
    character_name: string;
    create_date?: string;
    chat_metadata?: Record<string, unknown>;
  };
  messages: StoredMessage[];
  created_at: number;
  updated_at: number;
}

export interface SearchHit {
  chat_id: string;
  message_id: number;
  mes_index: number;
  name: string;
  snippet: string;
}

export interface AuthorNoteConfig {
  content: string;
  depth: number;
  role: PromptRole;
}

export interface PromptSectionTrace {
  identifier: string;
  name: string;
  role: PromptRole;
  tokens: number;
  char_len: number;
  preview: string;
}

export interface TriggeredEntryTrace {
  worldbook_name: string;
  uid: number;
  comment: string;
  reason: string;
  position: number;
  depth: number;
  order: number;
  tokens: number;
}

export interface PromptMessage {
  role: PromptRole;
  content: string;
  name?: string;
}

export interface ContextBreakdown {
  preset: number;
  character: number;
  worldinfo: number;
  persona: number;
  author_note: number;
  extensions: number;
  chat_history: number;
  other: number;
}

export interface AssembledPrompt {
  messages: PromptMessage[];
  sections: PromptSectionTrace[];
  triggered_worldinfo: TriggeredEntryTrace[];
  worldinfo_tokens?: number;
  worldinfo_budget?: number;
  worldinfo_skipped_by_budget?: number;
  breakdown?: ContextBreakdown;
  total_tokens: number;
  max_context: number;
  max_tokens: number;
  trimmed_messages: number;
}

export interface ModelInfo {
  id: string;
  name: string;
}

export interface ConnectionTestResult {
  ok: boolean;
  latency_ms: number;
  reply_preview: string;
  error: string | null;
}

export interface LlmConnectionPayload {
  provider: ProviderKind;
  base_url: string;
  secret_id?: string;
  api_key_override?: string;
  model: string;
  temperature?: number | null;
  top_p?: number | null;
  top_k?: number | null;
  min_p?: number | null;
  repetition_penalty?: number | null;
  max_tokens?: number | null;
  seed?: number | null;
  cfg_scale?: number | null;
  logit_bias?: Record<string, number>;
  logprobs?: boolean;
  top_logprobs?: number | null;
  tools?: unknown[];
  prompt_caching?: boolean;
  stop_sequences?: string[];
  stream?: boolean;
  show_thoughts?: boolean;
  reasoning_effort?: string | null;
  auto_parse_think_tags?: boolean;
}

export interface PromptRequestPayload {
  chat_id: string;
  preset_id?: string | null;
  character_id?: string | null;
  group_id?: string | null;
  speaker_character_id?: string | null;
  persona_id?: string | null;
  worldbook_ids: string[];
  author_note?: AuthorNoteConfig | null;
  extension_prompts?: ExtensionPromptInjection[];
  extra_macros?: Record<string, string>;
  image_attachments?: ImageAttachment[];
  text_attachments?: TextAttachmentInput[];
  rag?: RagQueryConfig | null;
  tokenizer: TokenizerKind;
  mode: GenerateMode;
  min_word_count?: number | null;
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  const devToken = import.meta.env.VITE_DEV_TOKEN as string | undefined;
  if (devToken) {
    headers['x-rst-token'] = devToken;
  }
  return headers;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = authHeaders(
    init?.body && !(init.body instanceof FormData)
      ? { 'Content-Type': 'application/json' }
      : undefined,
  );
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers: {
      ...headers,
      ...(init?.headers as Record<string, string> | undefined),
    },
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const errJson = (await res.json()) as { error?: string };
      if (errJson.error) msg = errJson.error;
    } catch {
      // ignore non-json error body
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export const api = {
  // Settings & Secrets
  getSettings: () => requestJson<Record<string, unknown>>('/api/settings'),
  putSettings: (patch: Record<string, unknown>) =>
    requestJson<Record<string, unknown>>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  listSecrets: () => requestJson<SecretMask[]>('/api/secrets'),
  putSecret: (id: string, value: string) =>
    requestJson<SecretMask[]>(`/api/secrets/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ value }),
    }),
  deleteSecret: (id: string) =>
    requestJson<SecretMask[]>(`/api/secrets/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Characters
  listCharacters: () => requestJson<StoredCharacterSummary[]>('/api/characters'),
  getCharacter: (id: string) =>
    requestJson<StoredCharacter>(`/api/characters/${encodeURIComponent(id)}`),
  createCharacter: (card: CharacterCard) =>
    requestJson<StoredCharacter>('/api/characters', {
      method: 'POST',
      body: JSON.stringify({ card }),
    }),
  importCharacterFile: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return requestJson<StoredCharacter>('/api/characters/import', {
      method: 'POST',
      body: form,
    });
  },
  updateCharacter: (id: string, payload: { card?: CharacterCard; is_favorite?: boolean }) =>
    requestJson<StoredCharacter>(`/api/characters/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  duplicateCharacter: (id: string) =>
    requestJson<StoredCharacter>(`/api/characters/${encodeURIComponent(id)}/duplicate`, {
      method: 'POST',
    }),
  uploadCharacterAvatar: (id: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return requestJson<StoredCharacter>(`/api/characters/${encodeURIComponent(id)}/avatar`, {
      method: 'POST',
      body: form,
    });
  },
  importCharacterLorebook: (id: string) =>
    requestJson<{
      worldbook: StoredWorldbook;
      character: StoredCharacter;
      already_existed: boolean;
    }>(`/api/characters/${encodeURIComponent(id)}/import-lorebook`, {
      method: 'POST',
    }),
  deleteCharacter: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/characters/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Worldbooks
  listWorldbooks: () => requestJson<StoredWorldbookSummary[]>('/api/worldbooks'),
  getWorldbook: (id: string) =>
    requestJson<StoredWorldbook>(`/api/worldbooks/${encodeURIComponent(id)}`),
  importWorldbook: (name: string, worldbook: Worldbook) =>
    requestJson<StoredWorldbook>('/api/worldbooks', {
      method: 'POST',
      body: JSON.stringify({ name, worldbook }),
    }),
  updateWorldbook: (id: string, name: string, worldbook: Worldbook) =>
    requestJson<StoredWorldbook>(`/api/worldbooks/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ name, worldbook }),
    }),
  deleteWorldbook: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/worldbooks/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Presets
  listPresets: () => requestJson<StoredPresetSummary[]>('/api/presets'),
  getPreset: (id: string) =>
    requestJson<StoredPreset>(`/api/presets/${encodeURIComponent(id)}`),
  importPreset: (name: string, preset: ChatCompletionPreset) =>
    requestJson<StoredPreset>('/api/presets', {
      method: 'POST',
      body: JSON.stringify({ name, kind: 'chat_completion', preset }),
    }),
  updatePreset: (id: string, name: string, preset: ChatCompletionPreset) =>
    requestJson<StoredPreset>(`/api/presets/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ name, kind: 'chat_completion', preset }),
    }),
  deletePreset: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/presets/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Personas
  listPersonas: () => requestJson<PersonaRecord[]>('/api/personas'),
  upsertPersona: (persona: PersonaRecord) =>
    requestJson<PersonaRecord>('/api/personas', {
      method: 'POST',
      body: JSON.stringify(persona),
    }),
  deletePersona: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/personas/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Chats & Messages
  listChats: (characterId?: string) => {
    const qs = characterId ? `?character_id=${encodeURIComponent(characterId)}` : '';
    return requestJson<StoredChatSummary[]>(`/api/chats${qs}`);
  },
  getChat: (id: string) => requestJson<StoredChatDetail>(`/api/chats/${encodeURIComponent(id)}`),
  patchChatMetadata: (id: string, patch: Record<string, unknown>) =>
    requestJson<StoredChatDetail>(`/api/chats/${encodeURIComponent(id)}/metadata`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  createChat: (payload: { character_id?: string | null; title?: string; user_name?: string }) =>
    requestJson<StoredChatDetail>('/api/chats', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  importChatJsonl: (payload: {
    character_id?: string | null;
    title?: string;
    jsonl: string;
  }) =>
    requestJson<StoredChatDetail>('/api/chats/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteChat: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/chats/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  appendMessage: (
    chatId: string,
    payload: { role: string; name: string; content: string; reasoning?: string | null },
  ) =>
    requestJson<StoredMessage>(`/api/chats/${encodeURIComponent(chatId)}/messages`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  patchMessage: (
    id: number,
    payload: {
      content?: string;
      reasoning?: string | null;
      is_hidden?: boolean;
      swipe_id?: number;
      push_swipe?: string;
    },
  ) =>
    requestJson<StoredMessage>(`/api/messages/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteMessage: (id: number) =>
    requestJson<{ deleted: boolean }>(`/api/messages/${id}`, { method: 'DELETE' }),
  searchMessages: (q: string) =>
    requestJson<SearchHit[]>(`/api/search?q=${encodeURIComponent(q)}`),

  // Prompt Inspector & LLM
  previewPrompt: (payload: PromptRequestPayload) =>
    requestJson<AssembledPrompt>('/api/prompt/preview', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listModels: (llm: LlmConnectionPayload) =>
    requestJson<ModelInfo[]>('/api/llm/models', {
      method: 'POST',
      body: JSON.stringify(llm),
    }),
  testConnection: (llm: LlmConnectionPayload) =>
    requestJson<ConnectionTestResult>('/api/llm/test', {
      method: 'POST',
      body: JSON.stringify(llm),
    }),
  abortGeneration: (chatId: string) =>
    requestJson<{ aborted: boolean }>('/api/chat/abort', {
      method: 'POST',
      body: JSON.stringify({ chat_id: chatId }),
    }),
};

export interface StreamCallbacks {
  onMeta?: (meta: {
    action?: StreamingAction;
    target_message_id?: number | null;
    target_message_index?: number | null;
    target_swipe_index?: number | null;
    [key: string]: unknown;
  }) => void;
  onToken?: (delta: string) => void;
  onReasoning?: (delta: string) => void;
  onDone?: (payload: {
    aborted: boolean;
    mode: GenerateMode;
    action?: StreamingAction;
    target_message_id?: number | null;
    text: string;
    reasoning: string;
    tool_calls?: ToolCallEvent[];
    logprobs?: TokenLogprob[];
    message: StoredMessage | null;
  }) => void;
  onError?: (error: string) => void;
}

/** Streams SSE events from `POST /api/chat/generate`. */
export async function streamGenerateChat(
  payload: PromptRequestPayload & { llm: LlmConnectionPayload },
  callbacks: StreamCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch('/api/chat/generate', {
    method: 'POST',
    credentials: 'same-origin',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const err = (await res.json()) as { error?: string };
      if (err.error) msg = err.error;
    } catch {
      // ignore
    }
    callbacks.onError?.(msg);
    return;
  }

  const reader = res.body?.getReader();
  if (!reader) {
    callbacks.onError?.('ReadableStream unavailable');
    return;
  }

  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const dispatchBlock = (block: string) => {
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    const raw = dataLines.join('\n');
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (eventName === 'meta') {
        callbacks.onMeta?.(parsed);
      } else if (eventName === 'token' && typeof parsed.delta === 'string') {
        callbacks.onToken?.(parsed.delta);
      } else if (eventName === 'reasoning' && typeof parsed.delta === 'string') {
        callbacks.onReasoning?.(parsed.delta);
      } else if (eventName === 'done') {
        callbacks.onDone?.(
          parsed as {
            aborted: boolean;
            mode: GenerateMode;
            action?: StreamingAction;
            target_message_id?: number | null;
            text: string;
            reasoning: string;
            tool_calls?: ToolCallEvent[];
            logprobs?: TokenLogprob[];
            message: StoredMessage | null;
          },
        );
      } else if (eventName === 'error') {
        callbacks.onError?.(String(parsed.error ?? 'Unknown stream error'));
      }
    } catch {
      // ignore malformed keep-alive chunk
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let sepIdx = buffer.indexOf('\n\n');
      while (sepIdx >= 0) {
        const block = buffer.slice(0, sepIdx);
        buffer = buffer.slice(sepIdx + 2);
        if (block.trim()) dispatchBlock(block);
        sepIdx = buffer.indexOf('\n\n');
      }
    }
    if (buffer.trim()) {
      dispatchBlock(buffer);
    }
  } catch (err) {
    if (!(err instanceof DOMException && err.name === 'AbortError')) {
      callbacks.onError?.(err instanceof Error ? err.message : String(err));
    }
  } finally {
    reader.releaseLock();
  }
}
