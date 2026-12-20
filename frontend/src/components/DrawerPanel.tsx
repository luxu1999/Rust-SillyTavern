import { Pin, PinOff, X, RefreshCw, Database, FolderOpen } from 'lucide-react';
import { TOP_BAR_DRAWERS } from '@/app/drawers';
import { MESSAGES, type DrawerId } from '@/i18n/messages';
import { useUiStore } from '@/stores/uiStore';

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

  const t = MESSAGES[locale];
  const info = t.drawers[drawerId];
  const meta = TOP_BAR_DRAWERS.find((d) => d.id === drawerId);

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
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold text-[var(--SmartThemeBodyColor)]">
            {info.title}
          </h2>
          <p className="mt-0.5 text-xs text-[var(--rst-muted)]">{info.subtitle}</p>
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
        {drawerId === 'user-settings' && (
          <div className="space-y-4">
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

            <div className="rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--rst-muted)]">{t.chatWidthLabel}</span>
                <span className="font-mono text-[var(--SmartThemeBodyColor)]">
                  {chatMaxWidth}px
                </span>
              </div>
              <input
                type="range"
                min={600}
                max={1400}
                step={20}
                value={chatMaxWidth}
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

        {drawerId === 'extensions' && (
          <div className="space-y-3">
            <div className="rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
              <div className="text-xs font-semibold text-[var(--SmartThemeBodyColor)]">
                {t.classicExtensionsZone}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[var(--rst-muted)]">
                {t.classicExtensionsHint}
              </p>
              {/* Preserved SillyTavern legacy extension mount points (agent.md Section 4.4) */}
              <div id="extensions_settings" className="mt-2 space-y-2" />
              <div id="extensions_settings2" className="mt-2 space-y-2" />
            </div>
          </div>
        )}

        {drawerId !== 'user-settings' && drawerId !== 'extensions' && (
          <div className="rounded-lg border border-dashed border-[var(--SmartThemeBorderColor)] bg-black/15 p-4 text-xs leading-relaxed text-[var(--rst-muted)]">
            <div className="font-medium text-[var(--SmartThemeBodyColor)]">{info.title}</div>
            <p className="mt-1.5">{info.subtitle}</p>
          </div>
        )}
      </div>
    </div>
  );
}
