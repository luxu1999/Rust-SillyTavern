import { useState } from 'react';
import { Archive, RotateCcw, Trash2, RefreshCw } from 'lucide-react';
import { m3Api } from '@/api/m3Client';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useM3Store } from '@/stores/m3Store';
import { useUiStore } from '@/stores/uiStore';

export function BackupsSection() {
  const locale = useUiStore((s) => s.locale);
  const closeDrawer = useUiStore((s) => s.closeDrawer);
  const zh = locale === 'zh-CN';

  const activeChat = useAppStore((s) => s.activeChat);
  const refreshChats = useAppStore((s) => s.refreshChats);
  const openChat = useAppStore((s) => s.openChat);
  const showToast = useM2Store((s) => s.showToast);

  const backups = useM3Store((s) => s.backups);
  const refreshBackups = useM3Store((s) => s.refreshBackups);
  const [busy, setBusy] = useState(false);

  const handleCreateBackup = async () => {
    if (!activeChat || busy) return;
    setBusy(true);
    try {
      const entry = await m3Api.createBackup(activeChat.id);
      await refreshBackups();
      showToast(zh ? `已创建快照：${entry.filename}` : `Snapshot saved: ${entry.filename}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async (filename: string) => {
    setBusy(true);
    try {
      const restored = await m3Api.restoreBackup(filename);
      await refreshChats();
      await openChat(restored.id);
      closeDrawer();
      showToast(zh ? `已从备份恢复：${restored.title}` : `Restored: ${restored.title}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2.5 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
          <Archive className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
          {zh ? `聊天记录快照备份 (${backups.length})` : `Chat Backups (${backups.length})`}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void refreshBackups()}
            title={zh ? '刷新列表' : 'Refresh'}
            className="rounded p-1 text-[var(--rst-muted)] hover:bg-white/10 hover:text-[var(--SmartThemeBodyColor)]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!activeChat || busy}
            onClick={() => void handleCreateBackup()}
            className="rounded bg-[var(--rst-accent)] px-2.5 py-1 font-medium text-slate-950 hover:brightness-110 disabled:opacity-40"
          >
            {zh ? '备份当前对话' : 'Backup Active Chat'}
          </button>
        </div>
      </div>

      {backups.length === 0 ? (
        <p className="text-[11px] text-[var(--rst-muted)]">
          {zh
            ? '暂无 JSONL 备份快照。打开对话后点击右上角即可一键快照，支持随时恢复为独立新对话。'
            : 'No JSONL backups yet. Open a chat and click Backup to create a restorable snapshot.'}
        </p>
      ) : (
        <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
          {backups.map((b) => (
            <div
              key={b.filename}
              className="flex items-center justify-between gap-2 rounded border border-white/10 bg-black/25 px-2.5 py-1.5"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-[11px] text-[var(--SmartThemeBodyColor)]">
                  {b.filename}
                </div>
                <div className="text-[10px] text-[var(--rst-muted)]">
                  {(b.size / 1024).toFixed(1)} KB
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRestore(b.filename)}
                  title={zh ? '恢复为新对话' : 'Restore as new chat'}
                  className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-white/5 px-2 py-0.5 text-[11px] hover:border-[var(--rst-accent)] hover:text-[var(--rst-accent)]"
                >
                  <RotateCcw className="h-3 w-3" /> {zh ? '恢复' : 'Restore'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    await m3Api.deleteBackup(b.filename);
                    await refreshBackups();
                  }}
                  title={zh ? '删除备份' : 'Delete backup'}
                  className="rounded p-1 text-[var(--rst-muted)] hover:bg-red-500/20 hover:text-red-300"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
