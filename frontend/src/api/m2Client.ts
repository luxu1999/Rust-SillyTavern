import type { StoredChatDetail } from '@/api/client';

export interface RegexScript {
  id: string;
  scriptName: string;
  findRegex: string;
  replaceString: string;
  trimStrings: string[];
  placement: number[];
  disabled: boolean;
  markdownOnly: boolean;
  promptOnly: boolean;
  runOnEdit: boolean;
  substituteRegex: number;
  minDepth: number | null;
  maxDepth: number | null;
  [key: string]: unknown;
}

export interface StoredRegexScript {
  id: string;
  name: string;
  scope: string;
  sort_order: number;
  script: RegexScript;
  created_at: number;
  updated_at: number;
}

export interface ThemePreset {
  name: string;
  blur_strength?: number | null;
  main_text_color?: string | null;
  italics_text_color?: string | null;
  underline_text_color?: string | null;
  quote_text_color?: string | null;
  blur_tint_color?: string | null;
  chat_tint_color?: string | null;
  user_mes_blur_tint_color?: string | null;
  bot_mes_blur_tint_color?: string | null;
  shadow_color?: string | null;
  shadow_width?: number | null;
  border_color?: string | null;
  font_scale?: number | null;
  chat_width?: number | null;
  avatar_style?: number | null;
  chat_display?: number | null;
  noShadows?: boolean | null;
  hideChatAvatars_enabled?: boolean | null;
  custom_css?: string | null;
  [key: string]: unknown;
}

export interface StoredTheme {
  id: string;
  name: string;
  theme: ThemePreset;
  created_at: number;
  updated_at: number;
}

export interface BackgroundEntry {
  filename: string;
  url: string;
  size: number;
}

export interface QuickReplyItem {
  id: string;
  label: string;
  message: string;
  title: string;
  execute_on_startup: boolean;
}

export interface QuickReplySet {
  id: string;
  name: string;
  scope: string;
  enabled: boolean;
  items: QuickReplyItem[];
}

export interface ConnectionProfile {
  id: string;
  name: string;
  provider: string;
  base_url: string;
  model: string;
  secret_id?: string | null;
  preset_id?: string | null;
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

export const m2Api = {
  // Regex
  listRegex: () => reqJson<StoredRegexScript[]>('/api/regex'),
  createRegex: (script: RegexScript, scope = 'global') =>
    reqJson<StoredRegexScript>('/api/regex', {
      method: 'POST',
      body: JSON.stringify({ scope, script }),
    }),
  updateRegex: (id: string, script: RegexScript, scope = 'global') =>
    reqJson<StoredRegexScript>(`/api/regex/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ scope, script }),
    }),
  deleteRegex: (id: string) =>
    reqJson<{ deleted: boolean }>(`/api/regex/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  testRegex: (script: RegexScript, input: string, charName = 'Character', userName = 'User') =>
    reqJson<{ output: string }>('/api/regex/test', {
      method: 'POST',
      body: JSON.stringify({ script, input, char_name: charName, user_name: userName }),
    }),

  // Themes
  listThemes: () => reqJson<StoredTheme[]>('/api/themes'),
  importTheme: (name: string, theme: ThemePreset) =>
    reqJson<StoredTheme>('/api/themes', {
      method: 'POST',
      body: JSON.stringify({ name, theme }),
    }),
  updateTheme: (id: string, name: string, theme: ThemePreset) =>
    reqJson<StoredTheme>(`/api/themes/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ name, theme }),
    }),
  deleteTheme: (id: string) =>
    reqJson<{ deleted: boolean }>(`/api/themes/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Backgrounds
  listBackgrounds: () => reqJson<BackgroundEntry[]>('/api/backgrounds'),
  uploadBackground: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return reqJson<BackgroundEntry>('/api/backgrounds', { method: 'POST', body: form });
  },
  deleteBackground: (filename: string) =>
    reqJson<{ deleted: boolean }>(`/api/backgrounds/file/${encodeURIComponent(filename)}`, {
      method: 'DELETE',
    }),

  // Variables
  getGlobalVars: () => reqJson<Record<string, unknown>>('/api/variables/global'),
  putGlobalVars: (vars: Record<string, unknown>) =>
    reqJson<Record<string, unknown>>('/api/variables/global', {
      method: 'PUT',
      body: JSON.stringify(vars),
    }),
  getChatVars: (chatId: string) =>
    reqJson<Record<string, unknown>>(`/api/chats/${encodeURIComponent(chatId)}/variables`),
  putChatVars: (chatId: string, vars: Record<string, unknown>) =>
    reqJson<Record<string, unknown>>(`/api/chats/${encodeURIComponent(chatId)}/variables`, {
      method: 'PUT',
      body: JSON.stringify(vars),
    }),

  // Quick Replies
  listQuickReplies: () => reqJson<QuickReplySet[]>('/api/quick-replies'),
  upsertQuickReply: (qrSet: QuickReplySet) =>
    reqJson<QuickReplySet>('/api/quick-replies', {
      method: 'POST',
      body: JSON.stringify(qrSet),
    }),
  deleteQuickReply: (id: string) =>
    reqJson<{ deleted: boolean }>(`/api/quick-replies/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Connection Profiles
  listProfiles: () => reqJson<ConnectionProfile[]>('/api/profiles'),
  upsertProfile: (profile: ConnectionProfile) =>
    reqJson<ConnectionProfile>('/api/profiles', {
      method: 'POST',
      body: JSON.stringify(profile),
    }),
  deleteProfile: (id: string) =>
    reqJson<{ deleted: boolean }>(`/api/profiles/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Branching & Bulk Messages
  branchChat: (chatId: string, upToMesIndex: number, title?: string) =>
    reqJson<StoredChatDetail>(`/api/chats/${encodeURIComponent(chatId)}/branch`, {
      method: 'POST',
      body: JSON.stringify({ up_to_mes_index: upToMesIndex, title }),
    }),
  bulkMessages: (ids: number[], action: 'hide' | 'unhide' | 'delete') =>
    reqJson<{ affected: number }>('/api/messages/bulk', {
      method: 'POST',
      body: JSON.stringify({ ids, action }),
    }),
};
