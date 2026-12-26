import { create } from 'zustand';

export interface AppUpdateCheckResult {
  current_version: string;
  latest_version: string;
  platform: 'windows' | 'android' | 'other';
  binary_name: string;
  has_update: boolean;
  release_date: string | null;
  release_notes: string;
  expected_sha256: string | null;
  download_url: string;
  repo_url: string;
  checked_at: number;
  source: string;
}

export interface AppUpdateProgress {
  phase: 'idle' | 'downloading' | 'verifying' | 'ready' | 'applying' | 'error';
  target_version: string | null;
  downloaded_bytes: number;
  total_bytes: number | null;
  percent: number | null;
  downloaded_path: string | null;
  message: string;
  error: string | null;
  updated_at: number;
}

interface UpdatePrefs {
  autoCheckOnStartup: boolean;
  ignoredVersion: string | null;
}

const PREFS_KEY = 'rst_app_update_prefs_v1';

function loadPrefs(): UpdatePrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { autoCheckOnStartup: true, ignoredVersion: null };
    const parsed = JSON.parse(raw) as Partial<UpdatePrefs>;
    return {
      autoCheckOnStartup: parsed.autoCheckOnStartup !== false,
      ignoredVersion: typeof parsed.ignoredVersion === 'string' ? parsed.ignoredVersion : null,
    };
  } catch {
    return { autoCheckOnStartup: true, ignoredVersion: null };
  }
}

function savePrefs(prefs: UpdatePrefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  const devToken = import.meta.env.VITE_DEV_TOKEN as string | undefined;
  if (devToken) headers['x-rst-token'] = devToken;
  return headers;
}

async function reqJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = authHeaders(
    init?.body ? { 'Content-Type': 'application/json' } : undefined,
  );
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) },
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text || `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed.error) msg = parsed.error;
    } catch {
      // keep raw text
    }
    throw new Error(msg);
  }
  return JSON.parse(text) as T;
}

declare global {
  interface Window {
    __RST_ANDROID_UPDATER__?: {
      installApk?: (apkPath: string) => string;
    };
  }
}

export function triggerAndroidApkInstaller(apkPath: string): 'OK' | 'NEED_PERMISSION' | 'UNAVAILABLE' | string {
  const bridge = window.__RST_ANDROID_UPDATER__;
  if (!bridge || typeof bridge.installApk !== 'function') {
    return 'UNAVAILABLE';
  }
  try {
    return bridge.installApk(apkPath);
  } catch (err) {
    return `ERROR:${err instanceof Error ? err.message : String(err)}`;
  }
}

interface UpdateState {
  autoCheckOnStartup: boolean;
  ignoredVersion: string | null;
  checking: boolean;
  checkResult: AppUpdateCheckResult | null;
  checkError: string | null;
  progress: AppUpdateProgress | null;
  androidInstallHint: string | null;
  hasAutoCheckedOnce: boolean;

  setAutoCheckOnStartup: (enabled: boolean) => void;
  ignoreLatestVersion: () => void;
  clearIgnoredVersion: () => void;
  checkForUpdates: (opts?: { silent?: boolean }) => Promise<AppUpdateCheckResult | null>;
  startInstallUpdate: () => Promise<void>;
  retriggerAndroidInstall: () => void;
}

let pollTimer: ReturnType<typeof setInterval> | null = null;
let androidAutoLaunchedPath: string | null = null;

function stopPolling() {
  if (pollTimer !== null) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

const initialPrefs = loadPrefs();

export const useUpdateStore = create<UpdateState>((set, get) => ({
  autoCheckOnStartup: initialPrefs.autoCheckOnStartup,
  ignoredVersion: initialPrefs.ignoredVersion,
  checking: false,
  checkResult: null,
  checkError: null,
  progress: null,
  androidInstallHint: null,
  hasAutoCheckedOnce: false,

  setAutoCheckOnStartup: (enabled) => {
    const next: UpdatePrefs = {
      autoCheckOnStartup: enabled,
      ignoredVersion: get().ignoredVersion,
    };
    savePrefs(next);
    set({ autoCheckOnStartup: enabled });
  },

  ignoreLatestVersion: () => {
    const ver = get().checkResult?.latest_version ?? null;
    if (!ver) return;
    const next: UpdatePrefs = {
      autoCheckOnStartup: get().autoCheckOnStartup,
      ignoredVersion: ver,
    };
    savePrefs(next);
    set({ ignoredVersion: ver });
  },

  clearIgnoredVersion: () => {
    const next: UpdatePrefs = {
      autoCheckOnStartup: get().autoCheckOnStartup,
      ignoredVersion: null,
    };
    savePrefs(next);
    set({ ignoredVersion: null });
  },

  checkForUpdates: async (opts) => {
    if (get().checking) return get().checkResult;
    set({
      checking: true,
      checkError: null,
      ...(opts?.silent ? { hasAutoCheckedOnce: true } : {}),
    });
    try {
      const result = await reqJson<AppUpdateCheckResult>('/api/app/update/check', {
        method: 'POST',
      });
      set({
        checking: false,
        checkResult: result,
        checkError: null,
      });
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({
        checking: false,
        checkError: msg,
      });
      return null;
    }
  },

  retriggerAndroidInstall: () => {
    const path = get().progress?.downloaded_path;
    if (!path) return;
    const res = triggerAndroidApkInstaller(path);
    if (res === 'NEED_PERMISSION') {
      set({
        androidInstallHint:
          '请在刚打开的系统设置中允许「安装未知应用」，返回后再点一次「立即调起系统安装」即可无缝覆盖升级。',
      });
    } else if (res === 'OK') {
      set({
        androidInstallHint: '已调起安卓系统安装界面，请点击「更新 / 安装」（会完整保留你的全部聊天与配置）。',
      });
    } else if (res === 'UNAVAILABLE') {
      set({
        androidInstallHint: `安装包已保存在设备本地：${path}`,
      });
    } else {
      set({
        androidInstallHint: `调起安装器返回：${res}`,
      });
    }
  },

  startInstallUpdate: async () => {
    const check = get().checkResult;
    if (!check || !check.has_update) return;
    const curPhase = get().progress?.phase;
    if (curPhase === 'downloading' || curPhase === 'verifying' || curPhase === 'applying') {
      return;
    }

    stopPolling();
    androidAutoLaunchedPath = null;
    set({ androidInstallHint: null });

    try {
      const initial = await reqJson<AppUpdateProgress>('/api/app/update/install', {
        method: 'POST',
        body: JSON.stringify({
          target_version: check.latest_version,
          expected_sha256: check.expected_sha256,
          download_url: check.download_url,
        }),
      });
      set({ progress: initial });

      pollTimer = setInterval(() => {
        void (async () => {
          try {
            const snap = await reqJson<AppUpdateProgress>('/api/app/update/status');
            set({ progress: snap });

            if (snap.phase === 'ready') {
              stopPolling();
              if (
                check.platform === 'android' &&
                snap.downloaded_path &&
                androidAutoLaunchedPath !== snap.downloaded_path
              ) {
                androidAutoLaunchedPath = snap.downloaded_path;
                get().retriggerAndroidInstall();
              }
            } else if (snap.phase === 'error' || snap.phase === 'idle') {
              stopPolling();
            } else if (snap.phase === 'applying') {
              // Windows process is about to exit & swap binary; stop polling gracefully
              stopPolling();
            }
          } catch {
            // On Windows, the backend exits right after `applying` so fetch failure is expected
            if (get().progress?.phase === 'applying') {
              stopPolling();
            }
          }
        })();
      }, 400);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({
        progress: {
          phase: 'error',
          target_version: check.latest_version,
          downloaded_bytes: 0,
          total_bytes: null,
          percent: null,
          downloaded_path: null,
          message: '启动更新失败',
          error: msg,
          updated_at: Math.floor(Date.now() / 1000),
        },
      });
    }
  },
}));
