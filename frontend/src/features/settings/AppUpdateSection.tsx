import { useMemo } from 'react';
import {
  RefreshCw,
  Download,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Rocket,
  ShieldCheck,
  Smartphone,
  Monitor,
  Loader2,
  Sparkles,
  BellOff,
} from 'lucide-react';
import { useM2Store } from '@/stores/m2Store';
import { useUiStore } from '@/stores/uiStore';
import { useUpdateStore } from '@/stores/updateStore';

function formatBytesMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatCheckedTime(ts: number, zh: boolean): string {
  try {
    const d = new Date(ts * 1000);
    return d.toLocaleTimeString(zh ? 'zh-CN' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

export function AppUpdateSection() {
  const locale = useUiStore((s) => s.locale);
  const health = useUiStore((s) => s.health);
  const showToast = useM2Store((s) => s.showToast);

  const autoCheckOnStartup = useUpdateStore((s) => s.autoCheckOnStartup);
  const ignoredVersion = useUpdateStore((s) => s.ignoredVersion);
  const checking = useUpdateStore((s) => s.checking);
  const checkResult = useUpdateStore((s) => s.checkResult);
  const checkError = useUpdateStore((s) => s.checkError);
  const progress = useUpdateStore((s) => s.progress);
  const androidInstallHint = useUpdateStore((s) => s.androidInstallHint);

  const setAutoCheckOnStartup = useUpdateStore((s) => s.setAutoCheckOnStartup);
  const ignoreLatestVersion = useUpdateStore((s) => s.ignoreLatestVersion);
  const clearIgnoredVersion = useUpdateStore((s) => s.clearIgnoredVersion);
  const checkForUpdates = useUpdateStore((s) => s.checkForUpdates);
  const startInstallUpdate = useUpdateStore((s) => s.startInstallUpdate);
  const retriggerAndroidInstall = useUpdateStore((s) => s.retriggerAndroidInstall);

  const zh = locale === 'zh-CN';
  const currentVersion =
    checkResult?.current_version ||
    (health.kind === 'ok' ? health.data.version : '...');

  const hasUpdate = Boolean(checkResult?.has_update);
  const isIgnored = Boolean(
    hasUpdate && checkResult?.latest_version && ignoredVersion === checkResult.latest_version,
  );
  const isBusyInstalling =
    progress?.phase === 'downloading' ||
    progress?.phase === 'verifying' ||
    progress?.phase === 'applying';

  const platformLabel = useMemo(() => {
    const p = checkResult?.platform;
    if (p === 'android' || (!p && /Android/i.test(navigator.userAgent))) {
      return { isAndroid: true, label: 'Android ARM64' };
    }
    return { isAndroid: false, label: 'Windows x64' };
  }, [checkResult?.platform]);

  const cleanedNotes = useMemo(() => {
    const raw = checkResult?.release_notes?.trim() || '';
    if (!raw) return [];
    return raw
      .split(/\r?\n/)
      .map((line) => line.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim())
      .filter((line) => line.length > 0 && line !== '---');
  }, [checkResult?.release_notes]);

  const handleManualCheck = async () => {
    const res = await checkForUpdates({ silent: false });
    if (!res) {
      showToast(
        zh ? '连接 GitHub 检查更新失败，请检查网络或代理设置' : 'Failed to check GitHub for updates',
        'error',
      );
      return;
    }
    if (res.has_update) {
      if (ignoredVersion === res.latest_version) {
        clearIgnoredVersion();
      }
      showToast(
        zh
          ? `发现新版本 v${res.latest_version}（当前 v${res.current_version}），可点击立即更新`
          : `New version v${res.latest_version} available (current v${res.current_version})`,
        'success',
      );
    } else {
      showToast(
        zh
          ? `当前已是最新版本 v${res.current_version}`
          : `You are on the latest version v${res.current_version}`,
        'info',
      );
    }
  };

  return (
    <div
      className={[
        'relative overflow-hidden rounded-xl border p-3.5 transition-all',
        hasUpdate
          ? 'border-[var(--rst-accent)]/70 bg-[var(--rst-card-bg)] shadow-sm'
          : 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)]',
      ].join(' ')}
    >
      {/* Subtle top-left accent wash when a new version is available */}
      {hasUpdate && (
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-[var(--rst-accent-soft)] to-transparent opacity-60"
          aria-hidden="true"
        />
      )}

      {/* Header Row */}
      <div className="relative flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div
            className={[
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border',
              hasUpdate
                ? 'border-[var(--rst-accent)]/50 bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
                : 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] text-[var(--SmartThemeBodyColor)]',
            ].join(' ')}
          >
            {hasUpdate ? (
              <Rocket className="h-4 w-4" />
            ) : (
              <Sparkles className="h-4 w-4 text-[var(--rst-accent)]" />
            )}
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-[var(--SmartThemeBodyColor)]">
                {zh ? '软件版本与自动更新' : 'Software Update'}
              </span>
              <span className="rounded-full border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] px-2 py-0.5 font-mono text-[10px] font-medium text-[var(--SmartThemeBodyColor)]">
                v{currentVersion}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] px-1.5 py-0.5 text-[10px] text-[var(--rst-muted)]">
                {platformLabel.isAndroid ? (
                  <Smartphone className="h-2.5 w-2.5" />
                ) : (
                  <Monitor className="h-2.5 w-2.5" />
                )}
                {platformLabel.label}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--rst-muted)]">
              {checking
                ? zh
                  ? '正在扫描 GitHub 最新版本…'
                  : 'Scanning GitHub for latest release…'
                : checkResult
                  ? zh
                    ? `上次检查 ${formatCheckedTime(checkResult.checked_at, true)} · 来源 ${checkResult.source}`
                    : `Last checked ${formatCheckedTime(checkResult.checked_at, false)}`
                  : zh
                    ? '自动检测 GitHub 仓库新版本，支持一键校验并更新'
                    : 'Checks GitHub releases automatically with SHA-256 verification'}
            </div>
          </div>
        </div>

        <button
          type="button"
          disabled={checking || isBusyInstalling}
          onClick={() => void handleManualCheck()}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--SmartThemeBodyColor)] transition hover:border-[var(--rst-accent)] hover:text-[var(--rst-accent)] disabled:opacity-50"
        >
          <RefreshCw className={['h-3.5 w-3.5', checking ? 'animate-spin text-[var(--rst-accent)]' : ''].join(' ')} />
          {checking ? (zh ? '检查中…' : 'Checking…') : zh ? '检查更新' : 'Check Now'}
        </button>
      </div>

      {/* Status Area */}
      <div className="relative mt-3 space-y-2.5">
        {/* Error Banner */}
        {checkError && !checking && (
          <div
            role="alert"
            data-kind="warning"
            className="rst-alert-banner flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-xs shadow-md"
          >
            <div className="flex min-w-0 items-start gap-2">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <div className="min-w-0 break-words">
                <div className="font-medium">{zh ? '暂时无法连接 GitHub 检查更新' : 'Update check failed'}</div>
                <div className="mt-0.5 max-h-28 overflow-y-auto whitespace-pre-wrap break-all text-[11px] opacity-90">{checkError}</div>
              </div>
            </div>
            <a
              href="https://github.com/luxu1999/Rust-SillyTavern"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex shrink-0 items-center gap-1 rounded border px-2 py-0.5 text-[10px] hover:bg-white/15"
            >
              GitHub <ExternalLink className="h-2.5 w-2.5" />
            </a>
          </div>
        )}

        {/* Up-to-date calm pill (no distracting update button!) */}
        {checkResult && !hasUpdate && !checking && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-[11px] text-[var(--SmartThemeBodyColor)]">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
              <span>
                {zh
                  ? `当前已是最新版本（v${checkResult.current_version}）`
                  : `Up to date (v${checkResult.current_version})`}
              </span>
            </div>
            <a
              href={checkResult.repo_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[10px] text-[var(--rst-muted)] hover:text-[var(--rst-accent)]"
            >
              {zh ? '更新记录' : 'Changelog'}
              <ExternalLink className="h-2.5 w-2.5" />
            </a>
          </div>
        )}

        {/* Update Available Panel — ONLY rendered when a newer version is actually found */}
        {checkResult && hasUpdate && (
          <div className="space-y-2.5 rounded-xl border border-[var(--rst-accent)]/50 bg-[var(--rst-bar-bg)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--rst-accent)] px-2 py-0.5 text-[10px] font-semibold text-white">
                  {zh ? '发现新版本' : 'Update Available'}
                </span>
                <span className="font-mono text-xs font-semibold text-[var(--SmartThemeBodyColor)]">
                  v{checkResult.current_version} → v{checkResult.latest_version}
                </span>
                {checkResult.release_date && (
                  <span className="text-[10px] text-[var(--rst-muted)]">
                    {checkResult.release_date}
                  </span>
                )}
              </div>
              {checkResult.expected_sha256 && (
                <span
                  title={`SHA-256: ${checkResult.expected_sha256}`}
                  className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-600 dark:text-emerald-400"
                >
                  <ShieldCheck className="h-3 w-3" />
                  {zh ? 'SHA-256 校验保护' : 'SHA-256 Verified'}
                </span>
              )}
            </div>

            {cleanedNotes.length > 0 && (
              <div className="max-h-36 space-y-1 overflow-y-auto rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2.5 py-2 text-[11px] leading-relaxed text-[var(--SmartThemeBodyColor)]">
                {cleanedNotes.slice(0, 14).map((line, i) => {
                  const isHeading = line.startsWith('###');
                  return (
                    <div
                      key={i}
                      className={
                        isHeading
                          ? 'pt-0.5 text-[11px] font-semibold text-[var(--rst-accent)]'
                          : 'text-[11px] opacity-90'
                      }
                    >
                      {isHeading ? line.replace(/^#+\s*/, '') : line}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Progress Bar while downloading / verifying / applying */}
            {progress && progress.phase !== 'idle' && (
              <div className="space-y-1.5 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-2.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="flex items-center gap-1.5 font-medium text-[var(--SmartThemeBodyColor)]">
                    {isBusyInstalling && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--rst-accent)]" />
                    )}
                    {progress.phase === 'ready' && (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                    )}
                    {progress.phase === 'error' && (
                      <AlertCircle className="h-3.5 w-3.5 text-red-500" />
                    )}
                    <span>{progress.message}</span>
                  </span>
                  {progress.phase === 'downloading' && (
                    <span className="shrink-0 font-mono text-[10px] text-[var(--rst-muted)]">
                      {formatBytesMb(progress.downloaded_bytes)}
                      {progress.total_bytes ? ` / ${formatBytesMb(progress.total_bytes)}` : ''}
                      {typeof progress.percent === 'number' ? ` (${progress.percent}%)` : ''}
                    </span>
                  )}
                </div>

                {(progress.phase === 'downloading' ||
                  progress.phase === 'verifying' ||
                  progress.phase === 'applying') && (
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--rst-bar-bg)]">
                    <div
                      className="h-full rounded-full bg-[var(--rst-accent)] transition-all duration-300"
                      style={{
                        width: `${
                          progress.phase === 'verifying' || progress.phase === 'applying'
                            ? 100
                            : Math.max(4, progress.percent ?? 10)
                        }%`,
                      }}
                    />
                  </div>
                )}

                {progress.error && (
                  <div
                    role="alert"
                    data-kind="error"
                    className="rst-alert-banner mt-1.5 max-h-28 overflow-y-auto whitespace-pre-wrap break-all rounded-lg border px-2.5 py-1.5 text-[11px]"
                  >
                    {progress.error}
                  </div>
                )}

                {androidInstallHint && (
                  <div className="text-[10px] leading-relaxed text-[var(--rst-muted)]">
                    {androidInstallHint}
                  </div>
                )}
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="flex flex-wrap items-center gap-2">
                {progress?.phase === 'ready' && platformLabel.isAndroid ? (
                  <button
                    type="button"
                    onClick={() => retriggerAndroidInstall()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--rst-accent)] px-3 py-1.5 text-[11px] font-semibold text-white shadow-sm transition hover:brightness-110"
                  >
                    <Smartphone className="h-3.5 w-3.5" />
                    {zh ? '立即调起系统安装' : 'Install APK Now'}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isBusyInstalling}
                    onClick={() => void startInstallUpdate()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--rst-accent)] px-3 py-1.5 text-[11px] font-semibold text-white shadow-sm transition hover:brightness-110 disabled:opacity-50"
                  >
                    {isBusyInstalling ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    {isBusyInstalling
                      ? zh
                        ? '正在更新…'
                        : 'Updating…'
                      : zh
                        ? `立即更新至 v${checkResult.latest_version}`
                        : `Update to v${checkResult.latest_version}`}
                  </button>
                )}

                {!isBusyInstalling && !isIgnored && (
                  <button
                    type="button"
                    onClick={() => {
                      ignoreLatestVersion();
                      showToast(
                        zh
                          ? `已暂缓 v${checkResult.latest_version} 的顶栏红点提醒，你随时仍可在此手动更新`
                          : `Snoozed badge for v${checkResult.latest_version}`,
                        'info',
                      );
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2.5 py-1.5 text-[11px] text-[var(--rst-muted)] transition hover:border-[var(--rst-accent)] hover:text-[var(--SmartThemeBodyColor)]"
                  >
                    <BellOff className="h-3 w-3" />
                    {zh ? '暂不更新' : 'Later'}
                  </button>
                )}

                {isIgnored && !isBusyInstalling && (
                  <span className="text-[10px] text-[var(--rst-muted)]">
                    {zh ? '已隐藏红点提醒（可随时点此更新）' : 'Reminder snoozed'}
                  </span>
                )}
              </div>

              <a
                href={checkResult.repo_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] px-2 py-1 text-[10px] text-[var(--rst-muted)] hover:border-[var(--rst-accent)] hover:text-[var(--SmartThemeBodyColor)]"
              >
                GitHub <ExternalLink className="h-2.5 w-2.5" />
              </a>
            </div>
          </div>
        )}

        {/* Startup Auto-Check Preference Toggle */}
        <div className="border-t border-[var(--SmartThemeBorderColor)]/70 pt-2.5">
          <label className="flex cursor-pointer items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-[var(--SmartThemeBodyColor)]">
                {zh ? '每次打开软件自动检查 GitHub 更新' : 'Auto-check GitHub on startup'}
              </div>
              <div className="text-[10px] text-[var(--rst-muted)]">
                {zh
                  ? '发现新版本仅在设置图标右上角显示微红点提示，不打断正常聊天，由你决定是否更新。'
                  : 'Shows a subtle dot on User Settings when a newer build is found; never interrupts chat.'}
              </div>
            </div>
            <input
              type="checkbox"
              checked={autoCheckOnStartup}
              onChange={(e) => setAutoCheckOnStartup(e.target.checked)}
              className="h-4 w-4 shrink-0 accent-[var(--rst-accent)]"
            />
          </label>
        </div>
      </div>
    </div>
  );
}
