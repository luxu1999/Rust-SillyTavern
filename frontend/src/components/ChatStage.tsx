import { useState } from 'react';
import {
  Menu,
  Wand2,
  Paperclip,
  Send,
  Square,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Sparkles,
} from 'lucide-react';
import { MESSAGES } from '@/i18n/messages';
import { useUiStore } from '@/stores/uiStore';

export function ChatStage() {
  const locale = useUiStore((s) => s.locale);
  const health = useUiStore((s) => s.health);
  const refreshHealth = useUiStore((s) => s.refreshHealth);
  const toggleDrawer = useUiStore((s) => s.toggleDrawer);

  const [reasoningOpen, setReasoningOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);

  const t = MESSAGES[locale];

  const handleSend = () => {
    if (!draft.trim()) return;
    setDraft('');
  };

  return (
    <main
      id="sheld"
      className="relative flex min-h-0 flex-1 flex-col items-center overflow-hidden px-2 pb-[env(safe-area-inset-bottom)] pt-2 sm:px-4"
    >
      <div className="rst-chat-surface flex min-h-0 w-full max-w-[var(--rst-chat-max-width)] flex-1 flex-col overflow-hidden rounded-t-xl border border-b-0 shadow-2xl">
        {/* Status Banner */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--SmartThemeBorderColor)] bg-black/25 px-4 py-2 text-xs">
          <div className="flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
            <span className="font-semibold tracking-wide text-[var(--SmartThemeBodyColor)]">
              {t.appName}
            </span>
            <span className="rounded bg-[var(--rst-accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--rst-accent)]">
              {t.stageTag}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {health.kind === 'loading' && (
              <span className="inline-flex items-center gap-1.5 text-[var(--rst-muted)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {t.healthConnecting}
              </span>
            )}
            {health.kind === 'ok' && (
              <span className="inline-flex items-center gap-1.5 text-[var(--rst-success)]">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>
                  {t.healthConnected} · v{health.data.version} ·{' '}
                  {health.data.storage.journal_mode.toUpperCase()} / FTS5
                </span>
              </span>
            )}
            {health.kind === 'error' && (
              <button
                type="button"
                onClick={() => void refreshHealth()}
                className="inline-flex items-center gap-1.5 text-[var(--rst-warning)] hover:underline"
              >
                <AlertCircle className="h-3.5 w-3.5" />
                <span>
                  {t.healthDisconnected} ({health.message}) · {t.healthRefresh}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Main Chat Message Stream (#chat) */}
        <div id="chat" className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-6">
          {/* Welcome Overview Card */}
          <section className="rounded-xl border border-[var(--SmartThemeBorderColor)] bg-gradient-to-br from-white/[0.05] to-white/[0.02] p-4 shadow-sm">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--rst-accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--rst-accent)]">
              {t.welcomeBadge}
            </div>
            <h1 className="mt-2 text-lg font-semibold text-[var(--SmartThemeBodyColor)]">
              {t.welcomeTitle}
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--SmartThemeEmColor)]">
              {t.welcomeDesc}
            </p>
            <p className="mt-2 text-xs text-[var(--rst-muted)]">{t.milestoneNext}</p>
          </section>

          {/* Sample User Message (.mes[mesid="0"]) */}
          <article
            className="mes flex gap-3 rounded-xl border border-transparent p-3 transition hover:border-[var(--SmartThemeBorderColor)] hover:bg-white/[0.02]"
            data-mesid="0"
            {...{ mesid: '0' }}
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--SmartThemeBorderColor)] bg-indigo-500/20 text-xs font-bold text-indigo-200">
              YOU
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-[var(--SmartThemeBodyColor)]">
                  User
                </span>
                <span className="text-[11px] text-[var(--rst-muted)]">#0</span>
              </div>
              <div className="mes_text mt-1 text-sm leading-relaxed text-[var(--SmartThemeBodyColor)]">
                {t.sampleUserMsg}
              </div>
            </div>
          </article>

          {/* Sample Assistant Message (.mes[mesid="1"]) with collapsible .mes_reasoning & Swipes */}
          <article
            className="mes flex gap-3 rounded-xl border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3.5"
            data-mesid="1"
            {...{ mesid: '1' }}
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--SmartThemeBorderColor)] bg-sky-500/20 text-xs font-bold text-sky-200">
              ST
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-[var(--SmartThemeBodyColor)]">
                    Tavern Keeper
                  </span>
                  <span className="text-[11px] text-[var(--rst-muted)]">#1</span>
                </div>
                <div className="flex items-center gap-1 text-[11px] text-[var(--rst-muted)]">
                  <button
                    type="button"
                    aria-label="Previous swipe"
                    className="rounded p-1 hover:bg-white/10 hover:text-[var(--SmartThemeBodyColor)]"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span className="font-mono">1 / 1</span>
                  <button
                    type="button"
                    aria-label="Next swipe"
                    className="rounded p-1 hover:bg-white/10 hover:text-[var(--SmartThemeBodyColor)]"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Collapsible Reasoning Block (.mes_reasoning) */}
              <div className="mes_reasoning mt-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/25">
                <button
                  type="button"
                  onClick={() => setReasoningOpen((v) => !v)}
                  className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs text-[var(--rst-muted)] hover:text-[var(--SmartThemeBodyColor)]"
                >
                  <span>{t.reasoningTitle}</span>
                  {reasoningOpen ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
                {reasoningOpen && (
                  <div className="border-t border-[var(--SmartThemeBorderColor)] px-3 py-2 text-xs italic leading-relaxed text-[var(--SmartThemeEmColor)]">
                    {t.sampleAssistantReasoning}
                  </div>
                )}
              </div>

              <div className="mes_text mt-2 text-sm leading-relaxed text-[var(--SmartThemeBodyColor)]">
                {t.sampleAssistantMsg}
              </div>
            </div>
          </article>
        </div>

        {/* Quick Reply Bar (#qr--bar) */}
        <div
          id="qr--bar"
          className="flex flex-wrap items-center gap-1.5 border-t border-[var(--SmartThemeBorderColor)] bg-black/20 px-3 py-2"
        >
          {t.quickReplies.map((label) => (
            <button
              key={label}
              type="button"
              onClick={() => setDraft((prev) => (prev ? `${prev} ${label}` : label))}
              className="rounded-md border border-[var(--SmartThemeBorderColor)] bg-white/[0.04] px-2.5 py-1 text-xs text-[var(--SmartThemeEmColor)] transition hover:border-[var(--rst-accent)] hover:bg-[var(--rst-accent-soft)] hover:text-[var(--SmartThemeBodyColor)]"
            >
              {label}
            </button>
          ))}
        </div>

        {/* Bottom Composer (#form_sheld) */}
        <form
          id="form_sheld"
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="flex items-end gap-1.5 border-t border-[var(--SmartThemeBorderColor)] bg-black/35 px-3 py-2.5"
        >
          <button
            id="options_button"
            type="button"
            title={t.optionsMenu}
            onClick={() => toggleDrawer('user-settings')}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--rst-muted)] hover:bg-white/10 hover:text-[var(--SmartThemeBodyColor)]"
          >
            <Menu className="h-4 w-4" />
          </button>

          <button
            id="extensionsMenuButton"
            type="button"
            title={t.extensionsMenu}
            onClick={() => toggleDrawer('extensions')}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--rst-muted)] hover:bg-white/10 hover:text-[var(--SmartThemeBodyColor)]"
          >
            <Wand2 className="h-4 w-4" />
          </button>

          <button
            type="button"
            title={t.attach}
            className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--rst-muted)] hover:bg-white/10 hover:text-[var(--SmartThemeBodyColor)] sm:flex"
          >
            <Paperclip className="h-4 w-4" />
          </button>

          <textarea
            id="send_textarea"
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder={t.composerPlaceholder}
            className="max-h-36 min-h-[40px] flex-1 resize-none rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/35 px-3 py-2 text-sm text-[var(--SmartThemeBodyColor)] placeholder:text-[var(--rst-muted)] focus:border-[var(--rst-accent)] focus:outline-none"
          />

          {isGenerating ? (
            <button
              id="mes_stop"
              type="button"
              title={t.stop}
              onClick={() => setIsGenerating(false)}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-red-500/80 text-white transition hover:bg-red-500"
            >
              <Square className="h-4 w-4 fill-current" />
            </button>
          ) : (
            <button
              id="send_but"
              type="submit"
              title={t.send}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--rst-accent)] text-slate-950 transition hover:brightness-110"
            >
              <Send className="h-4 w-4" />
            </button>
          )}
        </form>
      </div>
    </main>
  );
}
