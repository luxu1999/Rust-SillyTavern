import type {
  LlmConnectionPayload,
  StoredChatDetail,
  StoredChatSummary,
  TokenizerKind,
} from '@/api/client';

export interface InstalledExtension {
  id: string;
  display_name: string;
  enabled: boolean;
  source_url: string | null;
  branch?: string | null;
  commit_sha?: string | null;
  version: string;
  author: string;
  js_entry: string | null;
  css_entry: string | null;
  loading_order: number;
  installed_at: number;
}

export interface ExtensionUpdateStatus {
  id: string;
  display_name: string;
  local_version: string;
  remote_version: string | null;
  local_commit: string | null;
  remote_commit: string | null;
  branch: string | null;
  source_url: string | null;
  has_update: boolean;
  can_update: boolean;
  status: 'update_available' | 'up_to_date' | 'no_source' | 'error';
  error: string | null;
}

export interface BatchUpdateResult {
  updated: InstalledExtension[];
  skipped: string[];
  failed: Array<{ id: string; error: string }>;
}

export interface StoredGroup {
  id: string;
  name: string;
  members: string[];
  muted: string[];
  /** 0 = Natural/Mention, 1 = Round-Robin, 2 = Manual */
  activation_strategy: number;
  allow_self_responses: boolean;
  description: string;
  created_at?: number;
  updated_at?: number;
}

export interface TokenBreakdown {
  count: number;
  tokens: string[];
}

export interface ChatSummaryData {
  text: string;
  depth: number;
  enabled: boolean;
}

export interface BackupFileEntry {
  filename: string;
  size: number;
  modified_at: number;
}

export interface ImageAttachment {
  mime_type: string;
  base64_data: string;
  name?: string;
}

export interface TextAttachmentInput {
  name: string;
  content: string;
}

export interface ExtensionPromptInjection {
  key: string;
  value: string;
  position?: number;
  depth: number;
  role?: number;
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

export const m3Api = {
  // Third-Party Extensions (Git-free)
  listExtensions: () => reqJson<InstalledExtension[]>('/api/extensions'),
  installExtensionUrl: (url: string, branch?: string) =>
    reqJson<InstalledExtension>('/api/extensions/install-url', {
      method: 'POST',
      body: JSON.stringify({ url, branch }),
    }),
  installExtensionZip: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return reqJson<InstalledExtension>('/api/extensions/install-zip', {
      method: 'POST',
      body: form,
    });
  },
  toggleExtension: (id: string, enabled: boolean) =>
    reqJson<InstalledExtension>(`/api/extensions/${encodeURIComponent(id)}/toggle`, {
      method: 'PUT',
      body: JSON.stringify({ enabled }),
    }),
  checkExtensionUpdates: () =>
    reqJson<ExtensionUpdateStatus[]>('/api/extensions/check-updates', {
      method: 'POST',
    }),
  updateExtension: (id: string) =>
    reqJson<InstalledExtension>(`/api/extensions/${encodeURIComponent(id)}/update`, {
      method: 'POST',
    }),
  updateAllExtensions: (ids?: string[]) =>
    reqJson<BatchUpdateResult>('/api/extensions/update-all', {
      method: 'POST',
      body: JSON.stringify({ ids: ids ?? [] }),
    }),
  deleteExtension: (id: string) =>
    reqJson<{ deleted: boolean }>(`/api/extensions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Group Chats
  listGroups: () => reqJson<StoredGroup[]>('/api/groups'),
  upsertGroup: (group: StoredGroup) =>
    reqJson<StoredGroup>('/api/groups', {
      method: 'POST',
      body: JSON.stringify(group),
    }),
  deleteGroup: (id: string) =>
    reqJson<{ deleted: boolean }>(`/api/groups/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  listGroupChats: (groupId: string) =>
    reqJson<StoredChatSummary[]>(`/api/groups/${encodeURIComponent(groupId)}/chats`),
  createGroupChat: (groupId: string, userName = 'User') =>
    reqJson<StoredChatDetail>(`/api/groups/${encodeURIComponent(groupId)}/chats`, {
      method: 'POST',
      body: JSON.stringify({ user_name: userName }),
    }),

  // Tokenizer
  countTokens: (text: string, tokenizer: TokenizerKind) =>
    reqJson<TokenBreakdown>('/api/tokenizer/count', {
      method: 'POST',
      body: JSON.stringify({ text, tokenizer }),
    }),

  // Memory / Summarize
  getChatSummary: (chatId: string) =>
    reqJson<ChatSummaryData>(`/api/chats/${encodeURIComponent(chatId)}/summary`),
  putChatSummary: (chatId: string, summary: ChatSummaryData) =>
    reqJson<ChatSummaryData>(`/api/chats/${encodeURIComponent(chatId)}/summary`, {
      method: 'PUT',
      body: JSON.stringify(summary),
    }),
  summarizeChat: (chatId: string, llm: LlmConnectionPayload, prompt?: string, depth = 2) =>
    reqJson<ChatSummaryData>(`/api/chats/${encodeURIComponent(chatId)}/summarize`, {
      method: 'POST',
      body: JSON.stringify({ llm, prompt, depth }),
    }),

  // Automatic Chat Backups
  listBackups: () => reqJson<BackupFileEntry[]>('/api/backups'),
  createBackup: (chatId: string) =>
    reqJson<BackupFileEntry>('/api/backups', {
      method: 'POST',
      body: JSON.stringify({ chat_id: chatId }),
    }),
  restoreBackup: (filename: string) =>
    reqJson<StoredChatDetail>(`/api/backups/${encodeURIComponent(filename)}/restore`, {
      method: 'POST',
    }),
  deleteBackup: (filename: string) =>
    reqJson<{ deleted: boolean }>(`/api/backups/${encodeURIComponent(filename)}`, {
      method: 'DELETE',
    }),
};
