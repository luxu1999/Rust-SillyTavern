import { Pin, PinOff, X, RefreshCw, Database, FolderOpen, Check, ArrowLeft } from 'lucide-react';
import type { TokenizerKind } from '@/api/client';
import { TOP_BAR_DRAWERS } from '@/app/drawers';
import { MESSAGES, type DrawerId } from '@/i18n/messages';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useUiStore } from '@/stores/uiStore';
import { CharactersPanel } from '@/features/characters/CharactersPanel';
import { WorldInfoPanel } from '@/features/worldinfo/WorldInfoPanel';
import { AiConfigPanel } from '@/features/presets/AiConfigPanel';
import { ApiConnectionsPanel } from '@/features/api/ApiConnectionsPanel';
import { PersonasPanel } from '@/features/personas/PersonasPanel';
import { ExtensionsHubPanel } from '@/features/extensions/ExtensionsHubPanel';
import { BackgroundsPanel } from '@/features/backgrounds/BackgroundsPanel';
import { ThemeSettingsSection } from '@/features/settings/ThemeSettingsSection';
import { AppUpdateSection } from '@/features/settings/AppUpdateSection';
import { BackupsSection } from '@/features/settings/BackupsSection';
import { LanSyncSection } from '@/features/settings/LanSyncSection';
import { M4SettingsSections } from '@/features/settings/M4SettingsSections';

interface DrawerPanelProps {
  drawerId: DrawerId;
  pinned?: boolean;
  onClose?: () => void;
}

export function DrawerPanel({ drawerId, pinned = false, onClose }: DrawerPanelProps) {
  const locale = useUiStore((s) => s.locale);
  const setLocale = useUiStore((s) => s.setLocale);
  const chatMaxWidth = useUiStore((s) => s.chatMaxWidth);
  const setChatMaxWidth = useUiStore((s) => s.setChatMaxWidth);
  const health = useUiStore((s) => s.health);
  const refreshHealth = useUiStore((s) => s.refreshHealth);
  const togglePinLeft = useUiStore((s) => s.togglePinLeft);
  const togglePinRight = useUiStore((s) => s.togglePinRight);

  const tokenizer = useAppStore((s) => s.tokenizer);
  const setTokenizer = useAppStore((s) => s.setTokenizer);
  const presets = useAppStore((s) => s.presets);
  const activePresetId = useAppStore((s) => s.activePresetId);
  const activeWorldbookIds = useAppStore((s) => s.activeWorldbookIds);
  const connection = useAppStore((s) => s.connection);
  const themes = useM2Store((s) => s.themes);
  const activeThemeId = useM2Store((s) => s.activeThemeId);
  const autoJumpToLatestTop = useM2Store((s) => s.autoJumpToLatestTop);
  const setAutoJumpToLatestTop = useM2Store((s) => s.setAutoJumpToLatestTop);

  const t = MESSAGES[locale];
  const info = t.drawers[drawerId];
  const meta = TOP_BAR_DRAWERS.find((d) => d.id === drawerId);
  const zh = locale === 'zh-CN';

  const activePresetName =
    presets.find((p) => p.id === activePresetId)?.name ?? (zh ? '内置默认预设' : 'Built-in Default');
  const activeThemeName =
    themes.find((th) => th.id === activeThemeId)?.name ?? (zh ? '默认暗色玻璃' : 'Default Dark');

  const footerHint =
    drawerId === 'ai-config'
      ? zh
        ? `当前生效预设：${activePresetName}`
        : `Active Preset: ${activePresetName}`
      : drawerId === 'world-info'
        ? zh
          ? `当前已启用 ${activeWorldbookIds.length} 本世界书`
          : `${activeWorldbookIds.length} Worldbook(s) Active`
        : drawerId === 'user-settings'
          ? zh
            ? `当前主题：${activeThemeName}`
            : `Active Theme: ${activeThemeName}`
          : drawerId === 'api-connections'
            ? zh
              ? `当前模型：${connection.model || '未设置'}`
              : `Model: ${connection.model || 'Unset'}`
            : zh
              ? '所有更改已自动保存'
              : 'Changes saved automatically';

  const handlePin = () => {
    if (meta?.pinnableSide === 'left') {
      togglePinLeft(drawerId);
    } else if (meta?.pinnableSide === 'right') {
      togglePinRight(drawerId);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden text-sm">
      <div className="flex items-start justify-between gap-2 border-b border-[var(--SmartThemeBorderColor)] px-4 py-3">
        <div className="flex min-w-0 items-start gap-2.5">
          {!pinned && onClose && (
            <button
              type="button"
              onClick={onClose}
              title={zh ? '返回' : 'Back'}
              className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2 py-1 text-xs font-medium text-[var(--SmartThemeBodyColor)] hover:border-[var(--rst-accent)] hover:text-[var(--rst-accent)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{zh ? '返回' : 'Back'}</span>
            </button>
          )}
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-[var(--SmartThemeBodyColor)]">
              {info.title}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--rst-muted)]">{info.subtitle}</p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {meta?.pinnableSide && (
            <button
              type="button"
              onClick={handlePin}
              title={
                pinned
                  ? t.unpin
                  : meta.pinnableSide === 'left'
                    ? t.pinLeft
                    : t.pinRight
              }
              className="hidden h-8 w-8 items-center justify-center rounded-md text-[var(--rst-muted)] hover:bg-white/10 hover:text-[var(--SmartThemeBodyColor)] lg:flex"
            >
              {pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
            </button>
          )}
          {!pinned && onClose && (
            <button
              type="button"
              onClick={onClose}
              title={t.close}
              className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--rst-muted)] hover:bg-white/10 hover:text-[var(--SmartThemeBodyColor)]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {drawerId === 'ai-config' && <AiConfigPanel />}
        {drawerId === 'api-connections' && <ApiConnectionsPanel />}
        {drawerId === 'world-info' && <WorldInfoPanel />}
        {drawerId === 'personas' && <PersonasPanel />}
        {drawerId === 'characters' && <CharactersPanel />}

        {drawerId === 'formatting' && (
          <div className="space-y-3 text-xs">
            <div className="rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
              <label className="block space-y-1.5">
                <span className="font-semibold text-[var(--SmartThemeBodyColor)]">
                  {zh ? 'Tokenizer 分词引擎' : 'Tokenizer Engine'}
                </span>
                <select
                  value={tokenizer}
                  onChange={(e) => void setTokenizer(e.target.value as TokenizerKind)}
                  className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-slate-900 px-2.5 py-1.5"
                >
                  <option value="cl100k_base">tiktoken cl100k_base (GPT-4 / DeepSeek / 通用)</option>
                  <option value="o200k_base">tiktoken o200k_base (GPT-4o / o-series)</option>
                  <option value="char_estimate">
                    {zh ? '极速字数估算 (CJK+ASCII 零开销)' : 'Fast Heuristic Estimate'}
                  </option>
                </select>
              </label>
            </div>
            <div className="rounded-lg border border-dashed border-[var(--SmartThemeBorderColor)] bg-black/15 p-3 text-[var(--rst-muted)]">
              {zh
                ? '已原生支持 DeepSeek / Claude / Gemini / <think> 思考块分离与 tiktoken 精确分词；如需可视化分词明细，请打开「扩展中心 → 分词器」。'
                : 'Native reasoning separation (DeepSeek / Claude / Gemini / <think>) and tiktoken counting are active. Open Extensions → Tokenizer for slice inspection.'}
            </div>
          </div>
        )}

        {drawerId === 'user-settings' && (
          <div className="space-y-4">
            <AppUpdateSection />
            <ThemeSettingsSection />
            <LanSyncSection />
            <BackupsSection />
            <M4SettingsSections />

            <div className="rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
              <div className="mb-2 text-xs font-medium text-[var(--rst-muted)]">
                {t.languageLabel}
              </div>
              <div className="flex gap-2">
                {(['zh-CN', 'en'] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setLocale(lang)}
                    className={[
                      'rounded-md border px-3 py-1.5 text-xs font-medium transition',
                      locale === lang
                        ? 'border-[var(--rst-accent)] bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
                        : 'border-[var(--SmartThemeBorderColor)] bg-white/5 text-[var(--SmartThemeBodyColor)] hover:bg-white/10',
                    ].join(' ')}
                  >
                    {lang === 'zh-CN' ? '简体中文' : 'English'}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-3">
              <label className="flex cursor-pointer items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[var(--SmartThemeBodyColor)]">
                    {zh ? 'AI 生成完毕后自动跳到新回复开头' : 'Auto-scroll to start of new reply'}
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--rst-muted)]">
                    {zh
                      ? '流式生成中照常跟随到底部；普通回复/重新生成结束后自动跳到该楼开头，「继续」续写后自动跳到新续写段开头（手动滑动立即让权）。'
                      : 'Follows stream to bottom while generating, then jumps to the top of the new reply (or the start of the continued segment on Continue).'}
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={autoJumpToLatestTop}
                  onChange={(e) => void setAutoJumpToLatestTop(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--rst-accent)]"
                />
              </label>
            </div>

            <div className="rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-3">
              <div className="mb-2 flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-[var(--rst-muted)]">{t.chatWidthLabel}</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[var(--SmartThemeBodyColor)]">
                    {chatMaxWidth <= 0 ? (zh ? '铺满 100%' : 'Full 100%') : `${chatMaxWidth}px`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setChatMaxWidth(chatMaxWidth <= 0 ? 1100 : 0)}
                    className="rounded border border-[var(--SmartThemeBorderColor)] px-2 py-0.5 text-[11px] hover:border-[var(--rst-accent)] hover:text-[var(--rst-accent)]"
                  >
                    {chatMaxWidth <= 0 ? (zh ? '改固定宽' : 'Fixed px') : zh ? '铺满全屏' : 'Full Width'}
                  </button>
                </div>
              </div>
              <input
                type="range"
                min={760}
                max={1800}
                step={20}
                value={chatMaxWidth <= 0 ? 1800 : chatMaxWidth}
                onChange={(e) => setChatMaxWidth(Number(e.target.value))}
                className="w-full accent-[var(--rst-accent)]"
              />
            </div>

            <div className="rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3 text-xs">
              <div className="mb-2 flex items-center justify-between">
                <span className="font-medium text-[var(--rst-muted)]">{t.storageLabel}</span>
                <button
                  type="button"
                  onClick={() => void refreshHealth()}
                  className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[var(--rst-accent)] hover:bg-white/10"
                >
                  <RefreshCw className="h-3 w-3" />
                  {t.healthRefresh}
                </button>
              </div>
              {health.kind === 'ok' ? (
                <div className="space-y-1.5 font-mono text-[11px] text-[var(--SmartThemeEmColor)]">
                  <div className="flex items-center gap-1.5">
                    <Database className="h-3.5 w-3.5 text-[var(--rst-success)]" />
                    <span>
                      {health.data.storage.journal_mode.toUpperCase()} · FTS5:{' '}
                      {health.data.storage.fts5_available ? 'ON' : 'OFF'} · Schema v
                      {health.data.storage.schema_version}
                    </span>
                  </div>
                  <div className="flex items-start gap-1.5 break-all">
                    <FolderOpen className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--rst-accent)]" />
                    <span>{health.data.data_root}</span>
                  </div>
                </div>
              ) : (
                <p className="text-[var(--rst-muted)]">
                  {health.kind === 'loading' ? t.healthConnecting : health.message}
                </p>
              )}
            </div>
          </div>
        )}

        {drawerId === 'extensions' && <ExtensionsHubPanel />}
        {drawerId === 'backgrounds' && <BackgroundsPanel />}
      </div>

      {/* Clear Confirm / Done footer for overlay drawers */}
      {!pinned && onClose && (
        <div className="flex items-center justify-between gap-3 border-t border-[var(--SmartThemeBorderColor)] bg-black/30 px-4 py-2.5 text-xs">
          <span className="truncate text-[11px] text-[var(--rst-muted)]">{footerHint}</span>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--rst-accent)] px-4 py-1.5 font-semibold text-slate-950 hover:brightness-110"
          >
            <Check className="h-3.5 w-3.5" />
            {zh ? '确定 / 完成' : 'Confirm / Done'}
          </button>
        </div>
      )}
    </div>
  );
}
