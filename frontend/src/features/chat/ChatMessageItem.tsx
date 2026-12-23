import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Edit3,
  Eye,
  EyeOff,
  Trash2,
  Check,
  X,
  GitBranch,
  Loader2,
} from 'lucide-react';
import type { StoredMessage } from '@/api/client';
import type { RegexScript } from '@/api/m2Client';
import { stEventSource, ST_EVENT_TYPES } from '@/compat/stShim';
import { applyDisplayRegexScripts, REGEX_PLACEMENT } from '@/features/regex/displayRegex';
import {
  formatSillyTavernMessageHtml,
  looksLikeFrontendHtmlDoc,
} from '@/features/chat/messageFormatting';
import { StatusBarFrame } from '@/features/chat/StatusBarFrame';

interface FallbackFrameMount {
  id: string;
  html: string;
  host: HTMLDivElement;
  pre: HTMLPreElement;
}

export interface InPlaceStreamingOverlay {
  kind: 'regenerate_swipe' | 'continue_append';
  text: string;
  reasoning: string;
  swipeIndex?: number | null;
}

interface ChatMessageItemProps {
  message: StoredMessage;
  /** 0-based index in `activeChat.messages` — official SillyTavern `mesid` contract. */
  messageIndex: number;
  isLastMessage: boolean;
  isPristineGreeting: boolean;
  isGenerating: boolean;
  streamingOverlay?: InPlaceStreamingOverlay | null;
  depthFromNewest: number;
  avatarUrl?: string;
  charName: string;
  userName: string;
  displayRegexScripts: RegexScript[];
  allowIframeScripts: boolean;
  reasoningAutoExpand: boolean;
  hideReasoningBlock: boolean;
  bulkMode: boolean;
  selected: boolean;
  zh: boolean;
  measureRef?: (node: Element | null) => void;
  virtualStyle?: CSSProperties;
  onToggleSelect: (id: number) => void;
  onEdit: (id: number, content: string, mesIndex: number) => Promise<void>;
  onToggleHidden: (id: number, hidden: boolean) => Promise<void>;
  onDelete: (id: number, mesIndex: number) => Promise<void>;
  onSwipe: (id: number, nextSwipeId: number, mesIndex: number) => Promise<void>;
  onOverswipeRegenerate?: () => Promise<void>;
  onBranchHere: (mesIndex: number) => Promise<void>;
}

function isPreClaimedByPlugin(pre: HTMLPreElement, mesTextEl: HTMLElement): boolean {
  if (!pre.isConnected) return true;
  if (pre.closest('.TH-render')) return true;
  if (pre.classList.contains('hidden!') || pre.classList.contains('hidden')) return true;
  if (pre.style.display === 'none') return true;
  const parent = pre.parentElement;
  if (parent && parent.querySelector('iframe:not([data-rst-fallback])')) return true;
  if (mesTextEl.querySelector('iframe:not([data-rst-fallback])')) return true;
  try {
    if (window.getComputedStyle(pre).display === 'none') return true;
  } catch {
    // ignore detached style check
  }
  return false;
}

export function ChatMessageItem({
  message,
  messageIndex,
  isLastMessage,
  isPristineGreeting,
  isGenerating,
  streamingOverlay,
  depthFromNewest,
  avatarUrl,
  charName,
  userName,
  displayRegexScripts,
  allowIframeScripts,
  reasoningAutoExpand,
  hideReasoningBlock,
  bulkMode,
  selected,
  zh,
  measureRef,
  virtualStyle,
  onToggleSelect,
  onEdit,
  onToggleHidden,
  onDelete,
  onSwipe,
  onOverswipeRegenerate,
  onBranchHere,
}: ChatMessageItemProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const [reasoningOpen, setReasoningOpen] = useState(reasoningAutoExpand);
  const [streamReasoningOpen, setStreamReasoningOpen] = useState(true);
  const [fallbackFrames, setFallbackFrames] = useState<FallbackFrameMount[]>([]);
  const mesTextRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setReasoningOpen(reasoningAutoExpand);
  }, [reasoningAutoExpand]);

  const isUser = message.role === 'user';
  const swipeCount = Math.max(1, message.swipes.length);
  const isRegenStreaming = streamingOverlay?.kind === 'regenerate_swipe';
  const isContinueStreaming = streamingOverlay?.kind === 'continue_append';
  const isThisStreaming = isRegenStreaming || isContinueStreaming;

  // Reset live streaming reasoning toggle whenever a new in-place generation begins
  useEffect(() => {
    if (isThisStreaming) {
      setStreamReasoningOpen(true);
    }
  }, [isThisStreaming]);

  const canOverswipeGenerate =
    !isUser &&
    isLastMessage &&
    !isPristineGreeting &&
    !message.is_hidden &&
    Boolean(onOverswipeRegenerate);
  const canLoopPristineGreeting = !isUser && isPristineGreeting && swipeCount > 1;
  const showSwipeControls =
    !isUser && (isRegenStreaming || swipeCount > 1 || canOverswipeGenerate);

  const displaySwipeTotal = isRegenStreaming
    ? Math.max(swipeCount + 1, (streamingOverlay?.swipeIndex ?? swipeCount) + 1)
    : swipeCount;
  const displaySwipeCurrent = isRegenStreaming
    ? displaySwipeTotal
    : Math.min(swipeCount, message.swipe_id + 1);
  const atRightEdge = message.swipe_id >= swipeCount - 1;
  const rightDisabled =
    isGenerating ||
    isThisStreaming ||
    (atRightEdge && !canOverswipeGenerate && !canLoopPristineGreeting);

  // Official SillyTavern display pipeline: Display Regex -> Showdown + DOMPurify + scoped <style>
  const formattedHtml = useMemo(() => {
    const placement = isUser ? REGEX_PLACEMENT.USER_INPUT : REGEX_PLACEMENT.AI_OUTPUT;
    const transformed =
      displayRegexScripts.length > 0
        ? applyDisplayRegexScripts(
            message.content,
            displayRegexScripts,
            placement,
            depthFromNewest,
            { charName, userName },
          )
        : message.content;
    return formatSillyTavernMessageHtml(transformed, {
      isSystem: message.role === 'system',
      charName,
      isUser,
    });
  }, [
    message.content,
    message.role,
    isUser,
    displayRegexScripts,
    depthFromNewest,
    charName,
    userName,
  ]);

  // DOM-isolated `.mes_text` commit + official lifecycle event emission + zero-plugin fallback
  useLayoutEffect(() => {
    const el = mesTextRef.current;
    if (editing || isRegenStreaming || !el) {
      setFallbackFrames([]);
      return undefined;
    }

    let cancelled = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let pluginObserver: MutationObserver | null = null;
    const mountedHosts: FallbackFrameMount[] = [];

    // 1. Write sanitized official HTML directly into `.mes_text` (React never touches children again
    //    unless message/regex inputs change, so plugin DOM nodes like `.TH-render` survive re-renders)
    setFallbackFrames([]);
    el.innerHTML = formattedHtml;

    // 2. Emit official SillyTavern rendered lifecycle event on the next animation frame AFTER
    //    `#chat > .mes` is committed & initial scroll jump has settled, so transient off-screen
    //    items never waste plugin render cycles and visible items are processed natively.
    const emitRafId = window.requestAnimationFrame(() => {
      if (cancelled || !el.isConnected) return;
      void stEventSource.emit(
        isUser ? ST_EVENT_TYPES.USER_MESSAGE_RENDERED : ST_EVENT_TYPES.CHARACTER_MESSAGE_RENDERED,
        messageIndex,
      );
    });

    // 3. Non-invasive fallback: ONLY if a `<pre>` contains a full HTML frontend document AND no
    //    third-party plugin claimed/rendered it after a short grace window, mount our fallback frame.
    const candidatePres = Array.from(el.querySelectorAll('pre')).filter((pre) =>
      looksLikeFrontendHtmlDoc(pre.textContent ?? ''),
    );

    if (candidatePres.length > 0) {
      fallbackTimer = setTimeout(() => {
        if (cancelled || !el.isConnected) return;

        const unclaimed: FallbackFrameMount[] = [];
        for (let idx = 0; idx < candidatePres.length; idx += 1) {
          const pre = candidatePres[idx];
          if (isPreClaimedByPlugin(pre, el)) continue;
          const html = pre.textContent ?? '';
          const host = document.createElement('div');
          host.className = 'rst-fallback-host w-full';
          pre.setAttribute('data-rst-fallback-hidden', 'true');
          pre.style.display = 'none';
          pre.after(host);
          const mount: FallbackFrameMount = {
            id: `${message.id}-${messageIndex}-${idx}`,
            html,
            host,
            pre,
          };
          mountedHosts.push(mount);
          unclaimed.push(mount);
        }

        if (unclaimed.length > 0) {
          setFallbackFrames(unclaimed);

          // If a slow-loading third-party plugin claims `.mes_text` later, yield immediately
          pluginObserver = new MutationObserver(() => {
            const pluginTookOver =
              Boolean(el.querySelector('.TH-render, iframe:not([data-rst-fallback])')) ||
              unclaimed.some((m) => m.pre.closest('.TH-render') !== null);
            if (pluginTookOver) {
              pluginObserver?.disconnect();
              pluginObserver = null;
              for (const m of mountedHosts) {
                if (m.pre.getAttribute('data-rst-fallback-hidden') === 'true') {
                  m.pre.removeAttribute('data-rst-fallback-hidden');
                  m.pre.style.display = '';
                }
                m.host.remove();
              }
              mountedHosts.length = 0;
              setFallbackFrames([]);
            }
          });
          pluginObserver.observe(el, { childList: true, subtree: true });
        }
      }, 320);
    }

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(emitRafId);
      if (fallbackTimer) clearTimeout(fallbackTimer);
      if (pluginObserver) pluginObserver.disconnect();
      for (const m of mountedHosts) {
        m.host.remove();
      }
    };
  }, [formattedHtml, editing, isRegenStreaming, isUser, messageIndex, message.id]);

  return (
    <article
      ref={measureRef}
      data-index={messageIndex}
      style={virtualStyle}
      className={[
        'mes rst-virtual-mes group block w-full rounded-xl border p-3.5 transition-colors',
        isThisStreaming ? 'border-[var(--rst-accent)]/60' : '',
        selected ? 'ring-2 ring-[var(--rst-accent)]' : '',
        message.is_hidden
          ? 'border-dashed border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] opacity-55'
          : isUser
            ? 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)]'
            : 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)]',
      ].join(' ')}
      data-mesid={String(messageIndex)}
      {...{
        mesid: String(messageIndex),
        is_user: String(isUser),
        is_system: String(Boolean(message.is_hidden || message.role === 'system')),
      }}
    >
      {/* Unified full-width header row: Checkbox + Avatar + Speaker Name + Extra Plugin Buttons + Actions */}
      <div className="ch_name flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          {bulkMode && (
            <input
              type="checkbox"
              checked={selected}
              onChange={() => onToggleSelect(message.id)}
              className="h-4 w-4 shrink-0 accent-[var(--rst-accent)]"
            />
          )}

          {avatarUrl && !isUser ? (
            <img
              src={avatarUrl}
              alt={message.name}
              className="h-9 w-9 shrink-0 rounded-full border border-[var(--SmartThemeBorderColor)] object-cover"
            />
          ) : (
            <div
              className={[
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--SmartThemeBorderColor)] text-xs font-bold',
                isUser
                  ? 'bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
                  : 'bg-[var(--rst-bar-bg)] text-[var(--SmartThemeBodyColor)]',
              ].join(' ')}
            >
              {(message.name || (isUser ? 'U' : 'A')).slice(0, 2).toUpperCase()}
            </div>
          )}

          <span className="name_text truncate text-sm font-semibold text-[var(--SmartThemeBodyColor)]">
            {message.name || (isUser ? 'User' : 'Assistant')}
          </span>
          <span className="mesIDDisplay font-mono text-[11px] text-[var(--rst-muted)]">
            #{messageIndex}
          </span>
          {isThisStreaming && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--rst-accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--rst-accent)]">
              <Loader2 className="h-3 w-3 animate-spin" />
              {isRegenStreaming
                ? zh
                  ? '重新生成中…'
                  : 'Regenerating…'
                : zh
                  ? '续写中…'
                  : 'Continuing…'}
            </span>
          )}
          {message.is_hidden && (
            <span className="rounded bg-[var(--rst-bar-bg)] px-1.5 py-0.5 text-[10px] text-[var(--rst-muted)]">
              {zh ? '已隐藏(不发给AI)' : 'Hidden'}
            </span>
          )}
        </div>

        <div className="mes_buttons flex shrink-0 items-center gap-1 opacity-80 transition group-hover:opacity-100">
          {/* Official SillyTavern `.extraMesButtons` anchor for third-party plugins (e.g. memory table) */}
          <div className="extraMesButtons flex items-center gap-1" />

          {showSwipeControls && (
            <div className="mr-1 flex items-center gap-0.5 text-[11px] text-[var(--rst-muted)]">
              <button
                type="button"
                title={zh ? '上一条候选回复' : 'Previous swipe'}
                disabled={isGenerating || isThisStreaming || message.swipe_id <= 0}
                onClick={() => void onSwipe(message.id, message.swipe_id - 1, messageIndex)}
                className="rounded p-1 hover:bg-white/10 disabled:opacity-30"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span
                className={[
                  'swipes-counter font-mono',
                  isRegenStreaming ? 'font-semibold text-[var(--rst-accent)]' : '',
                ].join(' ')}
              >
                {displaySwipeCurrent}/{displaySwipeTotal}
              </span>
              <button
                type="button"
                title={
                  atRightEdge
                    ? canOverswipeGenerate
                      ? zh
                        ? '右滑生成一条新的候选回复 (Swipe)'
                        : 'Generate new swipe'
                      : canLoopPristineGreeting
                        ? zh
                          ? '循环切换备选开场白'
                          : 'Cycle alternate greetings'
                        : zh
                          ? '已是最后一条候选回复'
                          : 'No next swipe'
                    : zh
                      ? '下一条候选回复'
                      : 'Next swipe'
                }
                disabled={rightDisabled}
                onClick={() => {
                  if (!atRightEdge) {
                    void onSwipe(message.id, message.swipe_id + 1, messageIndex);
                  } else if (canOverswipeGenerate && onOverswipeRegenerate) {
                    void onOverswipeRegenerate();
                  } else if (canLoopPristineGreeting) {
                    void onSwipe(message.id, 0, messageIndex);
                  }
                }}
                className={[
                  'rounded p-1 hover:bg-white/10 disabled:opacity-30',
                  atRightEdge && canOverswipeGenerate && !isGenerating
                    ? 'text-[var(--rst-accent)] hover:bg-[var(--rst-accent-soft)]'
                    : '',
                ].join(' ')}
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <button
            type="button"
            disabled={isThisStreaming}
            title={zh ? '从此楼层创建分支' : 'Branch from here'}
            onClick={() => void onBranchHere(message.mes_index)}
            className="rounded p-1 text-[var(--rst-muted)] hover:bg-white/10 hover:text-[var(--rst-accent)] disabled:opacity-30"
          >
            <GitBranch className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={isThisStreaming}
            title={zh ? '编辑' : 'Edit'}
            onClick={() => {
              setDraft(message.content);
              setEditing(true);
            }}
            className="rounded p-1 text-[var(--rst-muted)] hover:bg-white/10 hover:text-[var(--SmartThemeBodyColor)] disabled:opacity-30"
          >
            <Edit3 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={isThisStreaming}
            title={message.is_hidden ? (zh ? '取消隐藏' : 'Unhide') : zh ? '隐藏楼层' : 'Hide'}
            onClick={() => void onToggleHidden(message.id, !message.is_hidden)}
            className="rounded p-1 text-[var(--rst-muted)] hover:bg-white/10 hover:text-[var(--SmartThemeBodyColor)] disabled:opacity-30"
          >
            {message.is_hidden ? (
              <Eye className="h-3.5 w-3.5" />
            ) : (
              <EyeOff className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            disabled={isThisStreaming}
            title={zh ? '删除' : 'Delete'}
            onClick={() => void onDelete(message.id, messageIndex)}
            className="rounded p-1 text-[var(--rst-muted)] hover:bg-red-500/20 hover:text-red-300 disabled:opacity-30"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Collapsible Reasoning block: during in-place regenerate, hide old swipe's reasoning and show live new reasoning */}
      {isRegenStreaming ? (
        !hideReasoningBlock && streamingOverlay?.reasoning && streamingOverlay.reasoning.trim().length > 0 && (
          <div className="mes_reasoning_details mt-2 rounded-lg border border-[var(--rst-accent)]/40 bg-[var(--rst-bar-bg)]">
            <button
              type="button"
              onClick={() => setStreamReasoningOpen((v) => !v)}
              className="mes_reasoning_header flex w-full items-center justify-between px-3 py-1.5 text-left text-xs text-[var(--rst-accent)]"
            >
              <span>{zh ? '思考过程 (Reasoning · 生成中…)' : 'Reasoning (Streaming…)'}</span>
              {streamReasoningOpen ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
            {streamReasoningOpen && (
              <div className="mes_reasoning whitespace-pre-wrap break-words border-t border-[var(--SmartThemeBorderColor)] px-3 py-2 text-xs italic leading-relaxed text-[var(--SmartThemeEmColor)]">
                {streamingOverlay.reasoning}
              </div>
            )}
          </div>
        )
      ) : (
        !hideReasoningBlock &&
        message.reasoning &&
        message.reasoning.trim().length > 0 && (
          <div className="mes_reasoning_details mt-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)]">
            <button
              type="button"
              onClick={() => setReasoningOpen((v) => !v)}
              className="mes_reasoning_header flex w-full items-center justify-between px-3 py-1.5 text-left text-xs text-[var(--rst-muted)] hover:text-[var(--SmartThemeBodyColor)]"
            >
              <span>{zh ? '思考过程 (Reasoning)' : 'Reasoning'}</span>
              {reasoningOpen ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
            {reasoningOpen && (
              <div className="mes_reasoning whitespace-pre-wrap break-words border-t border-[var(--SmartThemeBorderColor)] px-3 py-2 text-xs italic leading-relaxed text-[var(--SmartThemeEmColor)]">
                {message.reasoning}
              </div>
            )}
          </div>
        )
      )}

      {/* Content / Inline Editor / In-Place Streaming Overlay */}
      {isRegenStreaming ? (
        <div className="mes_text prose prose-invert mt-2 w-full max-w-none break-words text-sm leading-relaxed text-[var(--SmartThemeBodyColor)]">
          <Markdown remarkPlugins={[remarkGfm]}>
            {streamingOverlay?.text ||
              (streamingOverlay?.reasoning
                ? zh
                  ? '*思考中…*'
                  : '*Thinking…*'
                : '▍')}
          </Markdown>
        </div>
      ) : editing ? (
        <div className="mt-2 space-y-2">
          <textarea
            id="curEditTextarea"
            rows={Math.min(14, Math.max(3, draft.split('\n').length + 1))}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="w-full rounded-lg border border-[var(--rst-accent)] bg-[var(--rst-input-bg)] p-2.5 text-sm leading-relaxed text-[var(--SmartThemeBodyColor)] focus:outline-none"
          />
          <div className="flex justify-end gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] px-2.5 py-1"
            >
              <X className="h-3.5 w-3.5" /> {zh ? '取消' : 'Cancel'}
            </button>
            <button
              type="button"
              onClick={async () => {
                await onEdit(message.id, draft, messageIndex);
                setEditing(false);
              }}
              className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-3 py-1 font-medium text-slate-950"
            >
              <Check className="h-3.5 w-3.5" /> {zh ? '保存' : 'Save'}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div
            ref={mesTextRef}
            className="mes_text mt-2 w-full max-w-none break-words text-sm leading-relaxed text-[var(--SmartThemeBodyColor)] [&_blockquote]:border-l-2 [&_blockquote]:border-[var(--rst-accent)] [&_blockquote]:pl-3 [&_blockquote]:text-[var(--SmartThemeQuoteColor)] [&_code]:rounded [&_code]:bg-[var(--rst-bar-bg)] [&_code]:px-1 [&_code]:py-0.5 [&_em]:text-[var(--SmartThemeEmColor)] [&_p]:my-1.5 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-[var(--rst-bar-bg)] [&_pre]:p-3 [&_q]:text-[var(--SmartThemeQuoteColor)]"
          />
          {isContinueStreaming && (
            <div className="rst-continue-stream mt-2 border-t border-dashed border-[var(--rst-accent)]/40 pt-2">
              {!hideReasoningBlock && streamingOverlay?.reasoning && (
                <div className="mes_reasoning mb-2 whitespace-pre-wrap break-words rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] p-2.5 text-xs italic leading-relaxed text-[var(--SmartThemeEmColor)]">
                  {streamingOverlay.reasoning}
                </div>
              )}
              <div className="prose prose-invert max-w-none break-words text-sm leading-relaxed text-[var(--SmartThemeBodyColor)]">
                <Markdown remarkPlugins={[remarkGfm]}>{streamingOverlay?.text || '▍'}</Markdown>
              </div>
            </div>
          )}
        </>
      )}

      {/* Zero-plugin fallback frames portaled strictly into unclaimed `<pre>` slots */}
      {fallbackFrames.map((frame) =>
        createPortal(
          <StatusBarFrame
            html={frame.html}
            mesIndex={messageIndex}
            allowScripts={allowIframeScripts}
            zh={zh}
          />,
          frame.host,
          frame.id,
        ),
      )}
    </article>
  );
}
