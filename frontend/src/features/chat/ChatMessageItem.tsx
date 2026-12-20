import { useMemo, useState } from 'react';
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
} from 'lucide-react';
import type { StoredMessage } from '@/api/client';
import type { RegexScript } from '@/api/m2Client';
import { applyDisplayRegexScripts, REGEX_PLACEMENT } from '@/features/regex/displayRegex';
import { splitMessageSegments, StatusBarFrame } from '@/features/chat/StatusBarFrame';

interface ChatMessageItemProps {
  message: StoredMessage;
  depthFromNewest: number;
  avatarUrl?: string;
  charName: string;
  userName: string;
  displayRegexScripts: RegexScript[];
  allowIframeScripts: boolean;
  bulkMode: boolean;
  selected: boolean;
  zh: boolean;
  onToggleSelect: (id: number) => void;
  onEdit: (id: number, content: string) => Promise<void>;
  onToggleHidden: (id: number, hidden: boolean) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
  onSwipe: (id: number, nextSwipeId: number) => Promise<void>;
  onBranchHere: (mesIndex: number) => Promise<void>;
}

export function ChatMessageItem({
  message,
  depthFromNewest,
  avatarUrl,
  charName,
  userName,
  displayRegexScripts,
  allowIframeScripts,
  bulkMode,
  selected,
  zh,
  onToggleSelect,
  onEdit,
  onToggleHidden,
  onDelete,
  onSwipe,
  onBranchHere,
}: ChatMessageItemProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const [reasoningOpen, setReasoningOpen] = useState(false);

  const isUser = message.role === 'user';
  const swipeCount = Math.max(1, message.swipes.length);

  // Display-channel Regex (runs in browser RegExp without mutating stored source text)
  const displaySegments = useMemo(() => {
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
    return splitMessageSegments(transformed);
  }, [message.content, isUser, displayRegexScripts, depthFromNewest, charName, userName]);

  return (
    <article
      className={[
        'mes group block w-full rounded-xl border p-3.5 transition',
        selected ? 'ring-2 ring-[var(--rst-accent)]' : '',
        message.is_hidden
          ? 'border-dashed border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] opacity-55'
          : isUser
            ? 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)]'
            : 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)]',
      ].join(' ')}
      data-mesid={String(message.mes_index)}
      {...{ mesid: String(message.mes_index), is_user: String(isUser) }}
    >
      {/* Unified full-width header row: Checkbox + Avatar + Speaker Name + Actions */}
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
            #{message.mes_index}
          </span>
          {message.is_hidden && (
            <span className="rounded bg-[var(--rst-bar-bg)] px-1.5 py-0.5 text-[10px] text-[var(--rst-muted)]">
              {zh ? '已隐藏(不发给AI)' : 'Hidden'}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1 opacity-80 transition group-hover:opacity-100">
            {!isUser && swipeCount > 1 && (
              <div className="mr-1 flex items-center gap-0.5 text-[11px] text-[var(--rst-muted)]">
                <button
                  type="button"
                  disabled={message.swipe_id <= 0}
                  onClick={() => void onSwipe(message.id, message.swipe_id - 1)}
                  className="rounded p-1 hover:bg-white/10 disabled:opacity-30"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="font-mono">
                  {message.swipe_id + 1}/{swipeCount}
                </span>
                <button
                  type="button"
                  disabled={message.swipe_id >= swipeCount - 1}
                  onClick={() => void onSwipe(message.id, message.swipe_id + 1)}
                  className="rounded p-1 hover:bg-white/10 disabled:opacity-30"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              title={zh ? '从此楼层创建分支' : 'Branch from here'}
              onClick={() => void onBranchHere(message.mes_index)}
              className="rounded p-1 text-[var(--rst-muted)] hover:bg-white/10 hover:text-[var(--rst-accent)]"
            >
              <GitBranch className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title={zh ? '编辑' : 'Edit'}
              onClick={() => {
                setDraft(message.content);
                setEditing(true);
              }}
              className="rounded p-1 text-[var(--rst-muted)] hover:bg-white/10 hover:text-[var(--SmartThemeBodyColor)]"
            >
              <Edit3 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title={message.is_hidden ? (zh ? '取消隐藏' : 'Unhide') : zh ? '隐藏楼层' : 'Hide'}
              onClick={() => void onToggleHidden(message.id, !message.is_hidden)}
              className="rounded p-1 text-[var(--rst-muted)] hover:bg-white/10 hover:text-[var(--SmartThemeBodyColor)]"
            >
              {message.is_hidden ? (
                <Eye className="h-3.5 w-3.5" />
              ) : (
                <EyeOff className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              type="button"
              title={zh ? '删除' : 'Delete'}
              onClick={() => void onDelete(message.id)}
              className="rounded p-1 text-[var(--rst-muted)] hover:bg-red-500/20 hover:text-red-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Collapsible Reasoning block (.mes_reasoning) */}
        {message.reasoning && message.reasoning.trim().length > 0 && (
          <div className="mes_reasoning mt-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)]">
            <button
              type="button"
              onClick={() => setReasoningOpen((v) => !v)}
              className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs text-[var(--rst-muted)] hover:text-[var(--SmartThemeBodyColor)]"
            >
              <span>{zh ? '思考过程 (Reasoning)' : 'Reasoning'}</span>
              {reasoningOpen ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
            {reasoningOpen && (
              <div className="whitespace-pre-wrap break-words border-t border-[var(--SmartThemeBorderColor)] px-3 py-2 text-xs italic leading-relaxed text-[var(--SmartThemeEmColor)]">
                {message.reasoning}
              </div>
            )}
          </div>
        )}

        {/* Content / Inline Editor (.mes_text) */}
        {editing ? (
          <div className="mt-2 space-y-2">
            <textarea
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
                  await onEdit(message.id, draft);
                  setEditing(false);
                }}
                className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-3 py-1 font-medium text-slate-950"
              >
                <Check className="h-3.5 w-3.5" /> {zh ? '保存' : 'Save'}
              </button>
            </div>
          </div>
        ) : (
          <div className="mes_text mt-2 w-full max-w-none break-words text-sm leading-relaxed text-[var(--SmartThemeBodyColor)] [&_blockquote]:border-l-2 [&_blockquote]:border-[var(--rst-accent)] [&_blockquote]:pl-3 [&_blockquote]:text-[var(--SmartThemeQuoteColor)] [&_code]:rounded [&_code]:bg-[var(--rst-bar-bg)] [&_code]:px-1 [&_code]:py-0.5 [&_em]:text-[var(--SmartThemeEmColor)] [&_p]:my-1.5 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-[var(--rst-bar-bg)] [&_pre]:p-3">
            {displaySegments.map((seg, idx) =>
              seg.kind === 'html' ? (
                <StatusBarFrame
                  key={`html-${idx}`}
                  html={seg.content}
                  mesIndex={message.mes_index}
                  allowScripts={allowIframeScripts}
                  zh={zh}
                />
              ) : (
                <Markdown key={`md-${idx}`} remarkPlugins={[remarkGfm]}>
                  {seg.content}
                </Markdown>
              ),
            )}
          </div>
        )}
    </article>
  );
}
