import { useState } from 'react';
import { X, Layers, BookOpen, Code2, ArrowLeft } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useUiStore } from '@/stores/uiStore';

export function PromptInspectorModal() {
  const locale = useUiStore((s) => s.locale);
  const open = useAppStore((s) => s.promptInspectorOpen);
  const preview = useAppStore((s) => s.promptPreview);
  const close = useAppStore((s) => s.closePromptInspector);
  const [tab, setTab] = useState<'sections' | 'worldinfo' | 'raw'>('sections');

  if (!open || !preview) return null;
  const zh = locale === 'zh-CN';
  const pct = Math.min(100, Math.round((preview.total_tokens / Math.max(1, preview.max_context)) * 100));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3">
      <div className="absolute inset-0" onClick={close} aria-hidden="true" />
      <section
        role="dialog"
        aria-modal="true"
        className="rst-glass relative z-10 flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[var(--SmartThemeBorderColor)] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={close}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2.5 py-1 text-xs font-medium hover:border-[var(--rst-accent)] hover:text-[var(--rst-accent)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {zh ? '返回' : 'Back'}
            </button>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-[var(--SmartThemeBodyColor)]">
                {zh ? 'Prompt Inspector · 逐块 Token 审计' : 'Prompt Inspector · Itemized Prompt'}
              </h2>
              <p className="mt-0.5 font-mono text-[11px] text-[var(--rst-muted)]">
                {preview.total_tokens.toLocaleString()} / {preview.max_context.toLocaleString()} tokens ({pct}%) ·{' '}
                {preview.messages.length} msgs · {preview.triggered_worldinfo.length} WI ·{' '}
                {preview.trimmed_messages} trimmed
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={close}
            className="rounded-md p-1.5 text-[var(--rst-muted)] hover:bg-white/10 hover:text-[var(--SmartThemeBodyColor)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Budget bar */}
        <div className="h-1.5 w-full bg-black/40">
          <div
            className="h-full bg-[var(--rst-accent)] transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>

        {/* Tabs */}
        <div className="flex gap-1 border-b border-[var(--SmartThemeBorderColor)] bg-black/20 px-4 py-2 text-xs">
          <button
            type="button"
            onClick={() => setTab('sections')}
            className={[
              'inline-flex items-center gap-1.5 rounded-md px-3 py-1',
              tab === 'sections'
                ? 'bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
                : 'text-[var(--rst-muted)] hover:bg-white/5',
            ].join(' ')}
          >
            <Layers className="h-3.5 w-3.5" />
            {zh ? `提示词分段 (${preview.sections.length})` : `Sections (${preview.sections.length})`}
          </button>
          <button
            type="button"
            onClick={() => setTab('worldinfo')}
            className={[
              'inline-flex items-center gap-1.5 rounded-md px-3 py-1',
              tab === 'worldinfo'
                ? 'bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
                : 'text-[var(--rst-muted)] hover:bg-white/5',
            ].join(' ')}
          >
            <BookOpen className="h-3.5 w-3.5" />
            {zh
              ? `触发世界书 (${preview.triggered_worldinfo.length})`
              : `Triggered WI (${preview.triggered_worldinfo.length})`}
          </button>
          <button
            type="button"
            onClick={() => setTab('raw')}
            className={[
              'inline-flex items-center gap-1.5 rounded-md px-3 py-1',
              tab === 'raw'
                ? 'bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
                : 'text-[var(--rst-muted)] hover:bg-white/5',
            ].join(' ')}
          >
            <Code2 className="h-3.5 w-3.5" />
            {zh ? '最终发送 JSON' : 'Raw Wire JSON'}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 text-xs">
          {tab === 'sections' && (
            <div className="space-y-2">
              {preview.sections.map((sec, idx) => (
                <div
                  key={`${sec.identifier}-${idx}`}
                  className="rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--rst-accent)]">
                        {sec.role}
                      </span>
                      <span className="font-semibold text-[var(--SmartThemeBodyColor)]">
                        {sec.name}
                      </span>
                      <span className="font-mono text-[10px] text-[var(--rst-muted)]">
                        {sec.identifier}
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-[var(--SmartThemeEmColor)]">
                      {sec.tokens} tok · {sec.char_len} chars
                    </span>
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap break-words font-mono text-[11px] text-[var(--rst-muted)]">
                    {sec.preview}
                  </p>
                </div>
              ))}
            </div>
          )}

          {tab === 'worldinfo' && (
            <div className="space-y-2">
              {typeof preview.worldinfo_budget === 'number' && preview.worldinfo_budget > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-3 py-2 font-mono text-[11px]">
                  <span className="text-[var(--SmartThemeBodyColor)]">
                    {zh
                      ? `世界书预算：已用 ${(preview.worldinfo_tokens ?? 0).toLocaleString()} / ${preview.worldinfo_budget.toLocaleString()} tokens（触发 ${preview.triggered_worldinfo.length} 条）`
                      : `WI Budget: ${(preview.worldinfo_tokens ?? 0).toLocaleString()} / ${preview.worldinfo_budget.toLocaleString()} tokens (${preview.triggered_worldinfo.length} triggered)`}
                  </span>
                  {(preview.worldinfo_skipped_by_budget ?? 0) > 0 && (
                    <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-500">
                      {zh
                        ? `${preview.worldinfo_skipped_by_budget} 条因预算上限被跳过`
                        : `${preview.worldinfo_skipped_by_budget} skipped by budget`}
                    </span>
                  )}
                </div>
              )}
              {preview.triggered_worldinfo.length === 0 ? (
                <p className="text-center text-[var(--rst-muted)]">
                  {zh ? '当前对话未触发任何世界书条目。' : 'No worldbook entries triggered.'}
                </p>
              ) : (
                preview.triggered_worldinfo.map((wi, idx) => (
                  <div
                    key={`${wi.worldbook_name}-${wi.uid}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-2.5"
                  >
                    <div>
                      <div className="font-semibold text-[var(--SmartThemeBodyColor)]">
                        {wi.comment || `Entry #${wi.uid}`}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-[var(--rst-muted)]">
                        {wi.worldbook_name} · reason={wi.reason} · pos={wi.position} · order=
                        {wi.order}
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-[var(--rst-accent)]">
                      {wi.tokens} tok
                    </span>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'raw' && (
            <pre className="whitespace-pre-wrap break-words rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-3 font-mono text-[11px] text-[var(--SmartThemeBodyColor)]">
              {JSON.stringify(preview.messages, null, 2)}
            </pre>
          )}
        </div>

        <div className="flex justify-end border-t border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] px-4 py-2 text-xs">
          <button
            type="button"
            onClick={close}
            className="rounded-lg bg-[var(--rst-accent)] px-4 py-1.5 font-semibold text-slate-950"
          >
            {zh ? '返回对话' : 'Back to Chat'}
          </button>
        </div>
      </section>
    </div>
  );
}
