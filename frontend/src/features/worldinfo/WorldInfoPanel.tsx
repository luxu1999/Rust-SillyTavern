import { useEffect, useRef, useState } from 'react';
import {
  Upload,
  Plus,
  Trash2,
  Download,
  Edit3,
  ArrowLeft,
  Save,
  Search,
  Check,
  X,
  Loader2,
  BookOpen,
} from 'lucide-react';
import { api, type StoredWorldbook, type Worldbook, type WorldbookEntry } from '@/api/client';
import { StatusBanner, type InlineFeedback } from '@/components/StatusBanner';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useUiStore } from '@/stores/uiStore';

interface PendingWorldbookImport {
  fileName: string;
  name: string;
  worldbook: Worldbook;
  entryCount: number;
}

const POSITION_LABELS_ZH: Record<number, string> = {
  0: '角色定义前',
  1: '角色定义后',
  2: '作者注释前',
  3: '作者注释后',
  4: '指定深度 @D',
  5: '示例对话前',
  6: '示例对话后',
};

export function WorldInfoPanel() {
  const locale = useUiStore((s) => s.locale);
  const focusedWorldbookId = useUiStore((s) => s.focusedWorldbookId);
  const clearFocusedWorldbook = useUiStore((s) => s.clearFocusedWorldbook);
  const worldbooks = useAppStore((s) => s.worldbooks);
  const activeWorldbookIds = useAppStore((s) => s.activeWorldbookIds);
  const refreshWorldbooks = useAppStore((s) => s.refreshWorldbooks);
  const toggleActiveWorldbook = useAppStore((s) => s.toggleActiveWorldbook);
  const showToast = useM2Store((s) => s.showToast);

  const [editing, setEditing] = useState<StoredWorldbook | null>(null);
  const [entrySearch, setEntrySearch] = useState('');
  const [pendingImport, setPendingImport] = useState<PendingWorldbookImport | null>(null);
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState<InlineFeedback | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const zh = locale === 'zh-CN';

  useEffect(() => {
    if (!focusedWorldbookId) return;
    let cancelled = false;
    void api
      .getWorldbook(focusedWorldbookId)
      .then((wb) => {
        if (!cancelled) {
          setEditing(wb);
          setEntrySearch('');
        }
      })
      .catch(() => {
        // ignore missing worldbook
      })
      .finally(() => {
        clearFocusedWorldbook();
      });
    return () => {
      cancelled = true;
    };
  }, [focusedWorldbookId, clearFocusedWorldbook]);

  const handleSelectFile = async (file: File | undefined) => {
    if (!file) return;
    setFeedback(null);
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(zh ? '文件不是有效的 JSON 对象' : 'Invalid JSON object');
      }
      const wb = parsed as Worldbook;
      const entriesRaw = wb.entries as unknown;
      const entryCount = Array.isArray(entriesRaw)
        ? entriesRaw.length
        : entriesRaw && typeof entriesRaw === 'object'
          ? Object.keys(entriesRaw as Record<string, unknown>).length
          : -1;
      if (entryCount < 0) {
        throw new Error(
          zh
            ? '未检测到世界书 entries 字段，请确认未选错预设或主题 JSON'
            : 'No worldbook entries field found. Please check the selected JSON file.',
        );
      }
      const name = wb.name?.trim() || file.name.replace(/\.json$/i, '');
      setPendingImport({
        fileName: file.name,
        name,
        worldbook: wb,
        entryCount,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setPendingImport(null);
      setFeedback({ kind: 'error', text: zh ? `解析失败：${msg}` : `Parse failed: ${msg}` });
      showToast(zh ? `世界书解析失败：${msg}` : `Worldbook parse failed: ${msg}`, 'error');
    }
  };

  const handleConfirmImport = async () => {
    if (!pendingImport || importing) return;
    setImporting(true);
    setFeedback(null);
    try {
      const cleanName = pendingImport.name.trim() || pendingImport.fileName.replace(/\.json$/i, '');
      const saved = await api.importWorldbook(cleanName, pendingImport.worldbook);
      await refreshWorldbooks();
      if (!activeWorldbookIds.includes(saved.id)) {
        await toggleActiveWorldbook(saved.id);
      }
      setPendingImport(null);
      const count = Object.keys(saved.worldbook.entries).length;
      const msg = zh
        ? `导入成功！已启用世界书「${saved.name}」（共 ${count} 条目）`
        : `Imported & activated "${saved.name}" (${count} entries)`;
      setFeedback({ kind: 'success', text: msg });
      showToast(msg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'error', text: zh ? `导入失败：${msg}` : `Import failed: ${msg}` });
      showToast(zh ? `世界书导入失败：${msg}` : `Worldbook import failed: ${msg}`, 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleCreate = async () => {
    const empty: Worldbook = { name: zh ? '新世界书' : 'New Worldbook', entries: {} };
    const saved = await api.importWorldbook(empty.name, empty);
    await refreshWorldbooks();
    setEditing(saved);
  };

  const handleSave = async () => {
    if (!editing) return;
    const saved = await api.updateWorldbook(editing.id, editing.name, editing.worldbook);
    await refreshWorldbooks();
    setEditing(saved);
    const msg = zh ? `世界书「${saved.name}」已保存` : `Saved "${saved.name}"`;
    setFeedback({ kind: 'success', text: msg });
    showToast(msg, 'success');
  };

  if (editing) {
    const entries = Object.entries(editing.worldbook.entries).sort(
      ([, a], [, b]) => a.order - b.order || a.uid - b.uid,
    );
    const q = entrySearch.trim().toLowerCase();
    const visibleEntries = entries.filter(
      ([, e]) =>
        !q ||
        e.comment.toLowerCase().includes(q) ||
        e.key.some((k) => k.toLowerCase().includes(q)) ||
        e.content.toLowerCase().includes(q),
    );

    const updateEntry = (entryKey: string, patch: Partial<WorldbookEntry>) => {
      const prev = editing.worldbook.entries[entryKey];
      if (!prev) return;
      setEditing({
        ...editing,
        worldbook: {
          ...editing.worldbook,
          entries: {
            ...editing.worldbook.entries,
            [entryKey]: { ...prev, ...patch },
          },
        },
      });
    };

    const addEntry = () => {
      const maxUid = entries.reduce((acc, [, e]) => Math.max(acc, e.uid), -1);
      const nextUid = maxUid + 1;
      const newEntry: WorldbookEntry = {
        uid: nextUid,
        key: [],
        keysecondary: [],
        comment: zh ? `条目 #${nextUid}` : `Entry #${nextUid}`,
        content: '',
        constant: false,
        vectorized: false,
        selective: true,
        selectiveLogic: 0,
        order: 100,
        position: 0,
        disable: false,
        depth: 4,
        role: 0,
        probability: 100,
        useProbability: true,
      };
      setEditing({
        ...editing,
        worldbook: {
          ...editing.worldbook,
          entries: { ...editing.worldbook.entries, [String(nextUid)]: newEntry },
        },
      });
    };

    const removeEntry = (entryKey: string) => {
      const nextEntries = { ...editing.worldbook.entries };
      delete nextEntries[entryKey];
      setEditing({
        ...editing,
        worldbook: { ...editing.worldbook, entries: nextEntries },
      });
    };

    return (
      <div className="space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setEditing(null)}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] px-2.5 py-1 hover:bg-white/10"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {zh ? '返回世界书列表' : 'Back to List'}
          </button>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={addEntry}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] px-2.5 py-1 hover:bg-white/10"
            >
              <Plus className="h-3.5 w-3.5" /> {zh ? '新增条目' : 'Add Entry'}
            </button>
            <a
              href={`/api/worldbooks/${encodeURIComponent(editing.id)}/export`}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] px-2.5 py-1 hover:bg-white/10"
            >
              <Download className="h-3.5 w-3.5" /> JSON
            </a>
            <button
              type="button"
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--rst-accent)] px-3 py-1 font-medium text-slate-950"
            >
              <Save className="h-3.5 w-3.5" /> {zh ? '保存' : 'Save'}
            </button>
          </div>
        </div>

        <input
          value={editing.name}
          onChange={(e) => setEditing({ ...editing, name: e.target.value })}
          className="w-full rounded-md border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2.5 py-1.5 font-semibold"
        />

        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--rst-muted)]" />
          <input
            value={entrySearch}
            onChange={(e) => setEntrySearch(e.target.value)}
            placeholder={
              zh
                ? `过滤条目（共 ${entries.length} 条，显示前 60 条匹配）…`
                : `Filter ${entries.length} entries (showing top 60)…`
            }
            className="w-full rounded-md border border-[var(--SmartThemeBorderColor)] bg-black/30 py-1.5 pl-8 pr-3"
          />
        </div>

        <StatusBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

        <div className="space-y-2.5">
          {visibleEntries.slice(0, 60).map(([entryKey, entry]) => (
            <div
              key={entryKey}
              className={[
                'space-y-2 rounded-lg border p-2.5',
                entry.disable
                  ? 'border-white/5 bg-black/15 opacity-55'
                  : 'border-[var(--SmartThemeBorderColor)] bg-black/25',
              ].join(' ')}
            >
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={entry.comment}
                  onChange={(e) => updateEntry(entryKey, { comment: e.target.value })}
                  placeholder={zh ? '条目标题/备注' : 'Comment'}
                  className="min-w-[120px] flex-1 rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1 font-medium"
                />
                <label className="inline-flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={!entry.disable}
                    onChange={(e) => updateEntry(entryKey, { disable: !e.target.checked })}
                  />
                  {zh ? '启用' : 'On'}
                </label>
                <label className="inline-flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={entry.constant}
                    onChange={(e) => updateEntry(entryKey, { constant: e.target.checked })}
                  />
                  {zh ? '常驻' : 'Const'}
                </label>
                <select
                  value={entry.position}
                  onChange={(e) => updateEntry(entryKey, { position: Number(e.target.value) })}
                  className="rounded border border-[var(--SmartThemeBorderColor)] bg-slate-900 px-1.5 py-1"
                >
                  {Object.entries(POSITION_LABELS_ZH).map(([pos, label]) => (
                    <option key={pos} value={pos}>
                      {label}
                    </option>
                  ))}
                </select>
                {entry.position === 4 && (
                  <input
                    type="number"
                    min={0}
                    max={99}
                    value={entry.depth}
                    onChange={(e) => updateEntry(entryKey, { depth: Number(e.target.value) })}
                    className="w-14 rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-1.5 py-1"
                    title="Depth"
                  />
                )}
                <button
                  type="button"
                  onClick={() => removeEntry(entryKey)}
                  className="rounded p-1 text-[var(--rst-muted)] hover:bg-red-500/20 hover:text-red-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>

              <input
                value={entry.key.join(', ')}
                onChange={(e) =>
                  updateEntry(entryKey, {
                    key: e.target.value
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                placeholder={zh ? '触发关键词（逗号分隔，支持 /正则/i）' : 'Keys (comma separated)'}
                className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1 text-[11px]"
              />

              <textarea
                rows={3}
                value={entry.content}
                onChange={(e) => updateEntry(entryKey, { content: e.target.value })}
                className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 p-2 text-[11px]"
              />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-md bg-[var(--rst-accent)] px-3 py-1.5 font-medium text-slate-950 hover:brightness-110"
        >
          <Upload className="h-3.5 w-3.5" />
          {zh ? '导入世界书 JSON' : 'Import Worldbook JSON'}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            void handleSelectFile(file);
          }}
        />
        <button
          type="button"
          onClick={() => void handleCreate()}
          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--SmartThemeBorderColor)] bg-white/5 px-3 py-1.5 hover:bg-white/10"
        >
          <Plus className="h-3.5 w-3.5" /> {zh ? '新建' : 'New'}
        </button>
      </div>

      {/* Pending Worldbook Import Confirmation */}
      {pendingImport && (
        <div className="space-y-2 rounded-lg border border-[var(--rst-accent)] bg-[var(--rst-accent-soft)] p-3">
          <div className="flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
            <BookOpen className="h-4 w-4 shrink-0 text-[var(--rst-accent)]" />
            <span className="truncate">
              {zh ? '待导入世界书：' : 'Ready to import: '}
              {pendingImport.fileName}
            </span>
          </div>
          <div className="text-[11px] text-[var(--SmartThemeEmColor)]">
            {zh
              ? `检测到 ${pendingImport.entryCount} 个世界书条目`
              : `Detected ${pendingImport.entryCount} lorebook entries`}
          </div>
          <label className="block space-y-1">
            <span className="text-[11px] text-[var(--rst-muted)]">
              {zh ? '世界书保存名称（可修改）' : 'Worldbook Name'}
            </span>
            <input
              value={pendingImport.name}
              onChange={(e) => setPendingImport({ ...pendingImport, name: e.target.value })}
              className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/40 px-2 py-1 text-xs"
            />
          </label>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={importing}
              onClick={() => setPendingImport(null)}
              className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2.5 py-1 hover:bg-white/10"
            >
              <X className="h-3.5 w-3.5" /> {zh ? '取消' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={importing}
              onClick={() => void handleConfirmImport()}
              className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-3 py-1 font-semibold text-slate-950 hover:brightness-110 disabled:opacity-50"
            >
              {importing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              {importing
                ? zh
                  ? '导入中…'
                  : 'Importing…'
                : zh
                  ? '确认导入并启用'
                  : 'Confirm Import'}
            </button>
          </div>
        </div>
      )}

      <StatusBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

      {worldbooks.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--SmartThemeBorderColor)] p-6 text-center text-[var(--rst-muted)]">
          {zh ? '暂无世界书，支持直接导入原版 SillyTavern 世界书 JSON。' : 'No worldbooks yet.'}
        </div>
      ) : (
        <div className="space-y-2">
          {worldbooks.map((wb) => {
            const enabled = activeWorldbookIds.includes(wb.id);
            return (
              <div
                key={wb.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-2.5"
              >
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={() => void toggleActiveWorldbook(wb.id)}
                  />
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-[var(--SmartThemeBodyColor)]">
                      {wb.name}
                    </div>
                    <div className="text-[11px] text-[var(--rst-muted)]">
                      {wb.entry_count} {zh ? '个条目' : 'entries'}
                      {enabled ? (zh ? ' · 已全局启用' : ' · Active') : ''}
                    </div>
                  </div>
                </label>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={async () => {
                      const full = await api.getWorldbook(wb.id);
                      setEditing(full);
                    }}
                    className="rounded p-1.5 text-[var(--rst-muted)] hover:bg-white/10 hover:text-[var(--SmartThemeBodyColor)]"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.deleteWorldbook(wb.id);
                      await refreshWorldbooks();
                    }}
                    className="rounded p-1.5 text-[var(--rst-muted)] hover:bg-red-500/20 hover:text-red-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
