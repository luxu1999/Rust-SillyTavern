import { GitBranch, X, Check, ArrowLeft } from 'lucide-react';
import { m2Api } from '@/api/m2Client';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useUiStore } from '@/stores/uiStore';

export function BranchTreeModal() {
  const locale = useUiStore((s) => s.locale);
  const open = useM2Store((s) => s.branchModalOpen);
  const setOpen = useM2Store((s) => s.setBranchModalOpen);

  const chats = useAppStore((s) => s.chats);
  const activeChat = useAppStore((s) => s.activeChat);
  const openChat = useAppStore((s) => s.openChat);
  const refreshChats = useAppStore((s) => s.refreshChats);

  if (!open) return null;
  const zh = locale === 'zh-CN';

  // Filter to active character's chats when a character is active; otherwise show all.
  const scopedChats = activeChat?.character_id
    ? chats.filter((c) => c.character_id === activeChat.character_id)
    : chats;

  const byParent = new Map<string | null, typeof scopedChats>();
  for (const c of scopedChats) {
    const key = c.parent_chat_id && scopedChats.some((x) => x.id === c.parent_chat_id)
      ? c.parent_chat_id
      : null;
    const list = byParent.get(key) ?? [];
    list.push(c);
    byParent.set(key, list);
  }

  const renderBranch = (parentId: string | null, depth: number) => {
    const children = byParent.get(parentId) ?? [];
    return children.map((chat) => {
      const isCurrent = activeChat?.id === chat.id;
      return (
        <div key={chat.id} style={{ marginLeft: `${depth * 18}px` }} className="space-y-1.5">
          <button
            type="button"
            onClick={async () => {
              await openChat(chat.id);
              setOpen(false);
            }}
            className={[
              'flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition',
              isCurrent
                ? 'border-[var(--rst-accent)] bg-[var(--rst-accent-soft)]'
                : 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] hover:border-[var(--rst-accent)]/60',
            ].join(' ')}
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
                <GitBranch className="h-3.5 w-3.5 shrink-0 text-[var(--rst-accent)]" />
                <span className="truncate">{chat.title}</span>
                {isCurrent && <Check className="h-3.5 w-3.5 text-emerald-400" />}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--rst-muted)]">
                {chat.message_count} {zh ? '楼' : 'msgs'}
                {chat.branch_from_mes_index !== null &&
                  (zh ? ` · 分支自 #${chat.branch_from_mes_index}` : ` · branched at #${chat.branch_from_mes_index}`)}
              </div>
            </div>
          </button>
          {renderBranch(chat.id, depth + 1)}
        </div>
      );
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3">
      <div className="absolute inset-0" onClick={() => setOpen(false)} aria-hidden="true" />
      <section
        role="dialog"
        aria-modal="true"
        className="rst-glass relative z-10 flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[var(--SmartThemeBorderColor)] px-4 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2.5 py-1 text-xs font-medium hover:border-[var(--rst-accent)] hover:text-[var(--rst-accent)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {zh ? '返回' : 'Back'}
            </button>
            <GitBranch className="h-4 w-4 text-[var(--rst-accent)]" />
            <h2 className="text-sm font-semibold text-[var(--SmartThemeBodyColor)]">
              {zh ? '聊天分支与书签树 (Branches)' : 'Chat Branch Tree'}
            </h2>
          </div>
          <div className="flex items-center gap-2">
            {activeChat && (
              <button
                type="button"
                onClick={async () => {
                  const lastIdx =
                    activeChat.messages[activeChat.messages.length - 1]?.mes_index ?? 0;
                  const created = await m2Api.branchChat(activeChat.id, lastIdx);
                  await refreshChats();
                  await openChat(created.id);
                }}
                className="rounded bg-[var(--rst-accent)] px-2.5 py-1 text-xs font-medium text-slate-950"
              >
                + {zh ? '从当前位置建分支' : 'Branch Here'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded p-1 text-[var(--rst-muted)] hover:bg-white/10"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto p-4">
          {scopedChats.length === 0 ? (
            <p className="text-center text-xs text-[var(--rst-muted)]">
              {zh ? '暂无聊天分支。' : 'No chats yet.'}
            </p>
          ) : (
            renderBranch(null, 0)
          )}
        </div>

        <div className="flex justify-end border-t border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] px-4 py-2 text-xs">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg bg-[var(--rst-accent)] px-4 py-1.5 font-semibold text-slate-950"
          >
            {zh ? '返回对话' : 'Back to Chat'}
          </button>
        </div>
      </section>
    </div>
  );
}
