import type { LlmConnectionPayload } from '@/api/client';
import type { ImageAttachment } from '@/api/m3Client';

export interface VectorCollectionSummary {
  collection: string;
  chunk_count: number;
  dim: number;
  updated_at: number;
}

export interface VectorSearchHit {
  id: string;
  collection: string;
  source_id: string;
  chunk_index: number;
  content: string;
  score: number;
  metadata: Record<string, unknown> | null;
}

export interface RagQueryConfig {
  enabled: boolean;
  collections: string[];
  top_k: number;
  min_score: number;
  depth: number;
}

export interface GalleryItem {
  folder: string;
  filename: string;
  url: string;
  size: number;
}

export interface SpriteEntry {
  emotion: string;
  filename: string;
  url: string;
}

export interface ChatStatsReport {
  scope: string;
  total_chats: number;
  total_messages: number;
  user_messages: number;
  assistant_messages: number;
  system_messages: number;
  total_swipes: number;
  total_chars: number;
  cjk_chars: number;
  total_words: number;
  avg_assistant_chars: number;
}

export interface DataMaidReport {
  db_size_bytes: number;
  orphan_thumbnails: string[];
  orphan_avatars: string[];
  backup_files: number;
  backup_total_bytes: number;
  gallery_files: number;
  gallery_total_bytes: number;
  vector_chunks: number;
}

export interface DataMaidCleanResult {
  deleted_thumbnails: number;
  deleted_avatars: number;
  deleted_backups: number;
  freed_bytes: number;
  vacuumed: boolean;
}

export interface LocalUserRecord {
  id: string;
  handle: string;
  display_name: string;
  is_admin: boolean;
  created_at: number;
}

export interface TokenLogprob {
  token: string;
  logprob: number;
  top_logprobs?: { token: string; logprob: number }[];
}

export interface ToolCallEvent {
  id: string;
  name: string;
  arguments: string;
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  const devToken = import.meta.env.VITE_DEV_TOKEN as string | undefined;
  if (devToken) headers['x-rst-token'] = devToken;
  return headers;
}

async function reqJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = authHeaders(
    init?.body && !(init.body instanceof FormData)
      ? { 'Content-Type': 'application/json' }
      : undefined,
  );
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) },
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const err = (await res.json()) as { error?: string };
      if (err.error) msg = err.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export const m4Api = {
  // M4-1: Vectors / RAG
  listVectorCollections: () => reqJson<VectorCollectionSummary[]>('/api/vectors/collections'),
  indexChatVectors: (chatId: string) =>
    reqJson<{ collection: string; indexed_chunks: number }>(
      `/api/vectors/index-chat/${encodeURIComponent(chatId)}`,
      { method: 'POST', body: JSON.stringify({}) },
    ),
  indexWorldbookVectors: (wbId: string) =>
    reqJson<{ collection: string; indexed_chunks: number }>(
      `/api/vectors/index-worldbook/${encodeURIComponent(wbId)}`,
      { method: 'POST', body: JSON.stringify({}) },
    ),
  indexTextVectors: (payload: {
    collection: string;
    source_name: string;
    text: string;
    replace?: boolean;
  }) =>
    reqJson<{ collection: string; indexed_chunks: number }>('/api/vectors/index-text', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  queryVectors: (payload: {
    query: string;
    collections?: string[];
    top_k?: number;
    min_score?: number;
  }) =>
    reqJson<VectorSearchHit[]>('/api/vectors/query', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteVectorCollection: (collection: string) =>
    reqJson<{ deleted_chunks: number }>(`/api/vectors/${encodeURIComponent(collection)}`, {
      method: 'DELETE',
    }),

  // M4-2: Translate + TTS + STT
  translate: (payload: {
    text: string;
    target_lang: string;
    provider: 'llm' | 'libretranslate';
    endpoint_url?: string;
    llm?: LlmConnectionPayload;
  }) =>
    reqJson<{ translated: string }>('/api/translate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  ttsSpeakBlob: async (payload: {
    text: string;
    base_url: string;
    model: string;
    voice: string;
    speed?: number;
  }): Promise<Blob> => {
    const res = await fetch('/api/tts/speak', {
      method: 'POST',
      credentials: 'same-origin',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
    return await res.blob();
  },

  // M4-3: Image Gen + Captioning + Gallery
  generateImage: (payload: {
    provider: 'openai' | 'a1111' | 'comfyui' | 'gemini' | 'pollinations';
    base_url?: string;
    model?: string;
    prompt: string;
    negative_prompt?: string;
    width?: number;
    height?: number;
    steps?: number;
    cfg_scale?: number | null;
    seed?: number | null;
    sampler_name?: string;
    scheduler?: string;
    comfy_workflow_json?: string;
    timeout_secs?: number;
    folder?: string;
    secret_id?: string;
  }) =>
    reqJson<{
      folder: string;
      filename: string;
      url: string;
      bytes?: number;
      provider?: string;
      prompt: string;
    }>('/api/image/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  testImageConnection: (payload: {
    provider: 'openai' | 'a1111' | 'comfyui' | 'gemini' | 'pollinations';
    base_url?: string;
    secret_id?: string;
  }) =>
    reqJson<{ ok: boolean; latency_ms: number; message: string }>('/api/image/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listImageModels: (payload: {
    provider: 'openai' | 'a1111' | 'comfyui' | 'gemini' | 'pollinations';
    base_url?: string;
    secret_id?: string;
    api_key_override?: string;
  }) =>
    reqJson<{ models: string[]; count: number; source: string }>('/api/image/models', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  captionImage: (payload: { image: ImageAttachment; llm: LlmConnectionPayload; prompt?: string }) =>
    reqJson<{ caption: string }>('/api/image/caption', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listGallery: (folder?: string) => {
    const qs = folder ? `?folder=${encodeURIComponent(folder)}` : '';
    return reqJson<GalleryItem[]>(`/api/gallery${qs}`);
  },
  uploadGallery: (file: File, folder = 'general') => {
    const form = new FormData();
    form.append('file', file);
    return reqJson<GalleryItem>(`/api/gallery?folder=${encodeURIComponent(folder)}`, {
      method: 'POST',
      body: form,
    });
  },
  deleteGalleryFile: (folder: string, filename: string) =>
    reqJson<{ deleted: boolean }>(
      `/api/gallery/file/${encodeURIComponent(folder)}/${encodeURIComponent(filename)}`,
      { method: 'DELETE' },
    ),

  // M4-4: Expressions + Stats
  listSprites: (charId: string) =>
    reqJson<SpriteEntry[]>(`/api/sprites/${encodeURIComponent(charId)}`),
  uploadSprite: (charId: string, emotion: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return reqJson<SpriteEntry>(
      `/api/sprites/${encodeURIComponent(charId)}/${encodeURIComponent(emotion)}`,
      { method: 'POST', body: form },
    );
  },
  deleteSprite: (charId: string, filename: string) =>
    reqJson<{ deleted: boolean }>(
      `/api/sprites/file/${encodeURIComponent(charId)}/${encodeURIComponent(filename)}`,
      { method: 'DELETE' },
    ),
  classifyExpression: (text: string) =>
    reqJson<{ emotion: string; confidence: number }>('/api/expressions/classify', {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),
  getGlobalStats: () => reqJson<ChatStatsReport>('/api/stats'),
  getChatStats: (chatId: string) =>
    reqJson<ChatStatsReport>(`/api/stats/${encodeURIComponent(chatId)}`),

  // M4-5: Data Maid & Multi-User
  scanDataMaid: () => reqJson<DataMaidReport>('/api/data-maid/scan'),
  cleanDataMaid: (payload: {
    clean_thumbnails?: boolean;
    clean_avatars?: boolean;
    clean_old_backups?: boolean;
    vacuum_db?: boolean;
  }) =>
    reqJson<DataMaidCleanResult>('/api/data-maid/clean', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listUsers: () => reqJson<LocalUserRecord[]>('/api/users'),
  createUser: (payload: {
    handle: string;
    display_name?: string;
    password?: string;
    is_admin?: boolean;
  }) =>
    reqJson<LocalUserRecord>('/api/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteUser: (id: string) =>
    reqJson<{ deleted: boolean }>(`/api/users/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
};
