export interface LanSyncStatus {
  running: boolean;
  lan_ip: string | null;
  port: number | null;
  url: string | null;
  pin: string | null;
}

export interface SyncImportSummary {
  characters: number;
  worldbooks: number;
  presets: number;
  personas: number;
  regex_scripts: number;
  themes: number;
  quick_replies: number;
  groups: number;
  chats_imported: number;
  chats_skipped: number;
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  const devToken = import.meta.env.VITE_DEV_TOKEN as string | undefined;
  if (devToken) headers['x-rst-token'] = devToken;
  return headers;
}

async function reqJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = authHeaders(init?.body ? { 'Content-Type': 'application/json' } : undefined);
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

export const m5Api = {
  getLanStatus: () => reqJson<LanSyncStatus>('/api/sync/lan/status'),
  startLanSync: () => reqJson<LanSyncStatus>('/api/sync/lan/start', { method: 'POST' }),
  stopLanSync: () => reqJson<{ stopped: boolean }>('/api/sync/lan/stop', { method: 'POST' }),
  pullFromPeer: (peerUrl: string, pin: string) =>
    reqJson<SyncImportSummary>('/api/sync/pull-remote', {
      method: 'POST',
      body: JSON.stringify({ peer_url: peerUrl, pin }),
    }),
  importBundleRaw: (bundleJson: string) =>
    reqJson<SyncImportSummary>('/api/sync/import', {
      method: 'POST',
      body: bundleJson,
    }),
};
