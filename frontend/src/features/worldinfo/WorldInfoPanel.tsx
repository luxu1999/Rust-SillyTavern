import { useEffect, useMemo, useRef, useState } from 'react';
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
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
  Link2,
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

type LampMode = 'green' | 'blue' | 'vector';
type EntryFilter = 'all' | 'blue' | 'green' | 'disabled';
type EntrySort = 'order' | 'uid_desc';

const POSITION_LABELS_ZH: Record<number, string> = {
  0: '角色定义前',
  1: '角色定义后',
  2: '作者注释前',
  3: '作者注释后',
  4: '指定深度 @D',
  5: '示例对话前',
  6: '示例对话后',
};

const POSITION_LABELS_EN: Record<number, string> = {
  0: 'Before Char',
  1: 'After Char',
  2: 'Before AN',
  3: 'After AN',
  4: 'At Depth @D',
  5: 'Before Examples',
  6: 'After Examples',
};

const SELECTIVE_LOGIC_ZH: Record<number, string> = {
  0: '与任意 (AND ANY)',
  1: '非全部 (NOT ALL)',
  2: '非任意 (NOT ANY)',
  3: '与全部 (AND ALL)',
};

const SELECTIVE_LOGIC_EN: Record<number, string> = {
  0: 'AND ANY',
  1: 'NOT ALL',
  2: 'NOT ANY',
  3: 'AND ALL',
};

const PAGE_STEP = 50;

function getLampMode(entry: WorldbookEntry): LampMode {
  if (entry.constant) return 'blue';
  if (entry.vectorized) return 'vector';
  return 'green';
}

function parseKeywords(raw: string): string[] {
  return raw
    .split(/[,，\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Uninterrupted comma-delimited keyword input: keeps raw typing text in local state
 * so typing `,` or `，` never gets eaten mid-edit, while syncing clean arrays upward.
 */
function KeywordInput({
  value,
  onChange,
  placeholder,
  className,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
  className?: string;
}) {
  const joined = value.join(', ');
  const [draft, setDraft] = useState(joined);
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(joined);
    }
  }, [joined]);

  return (
    <input
      value={draft}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onChange={(e) => {
        const nextText = e.target.value;
        setDraft(nextText);
        onChange(parseKeywords(nextText));
      }}
      onBlur={() => {
        focusedRef.current = false;
        const parsed = parseKeywords(draft);
        onChange(parsed);
        setDraft(parsed.join(', '));
      }}
      placeholder={placeholder}
      className={className}
    />
  );
}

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
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [entrySearch, setEntrySearch] = useState('');
  const [entryFilter, setEntryFilter] = useState<EntryFilter>('all');
  const [entrySort, setEntrySort] = useState<EntrySort>('order');
  const [visibleLimit, setVisibleLimit] = useState(PAGE_STEP);
  const [pinnedNewKeys, setPinnedNewKeys] = useState<string[]>([]);
  const [expandedAdvKeys, setExpandedAdvKeys] = useState<Record<string, boolean>>({});
  const [pendingFocusKey, setPendingFocusKey] = useState<string | null>(null);

  const [pendingImport, setPendingImport] = useState<PendingWorldbookImport | null>(null);
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState<InlineFeedback | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const titleInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const zh = locale === 'zh-CN';

  const openEditor = (wb: StoredWorldbook) => {
    setEditing(wb);
    setDirty(false);
    setEntrySearch('');
    setEntryFilter('all');
    setEntrySort('order');
    setVisibleLimit(PAGE_STEP);
    setPinnedNewKeys([]);
    setExpandedAdvKeys({});
    setPendingFocusKey(null);
    setFeedback(null);
  };

  useEffect(() => {
    if (!focusedWorldbookId) return;
    let cancelled = false;
    void api
      .getWorldbook(focusedWorldbookId)
      .then((wb) => {
        if (!cancelled) {
          openEditor(wb);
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

  // Auto-scroll and focus title input immediately after adding a new entry
  useEffect(() => {
    if (!pendingFocusKey) return;
    const raf = window.requestAnimationFrame(() => {
      const card = cardRefs.current[pendingFocusKey];
      card?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      const input = titleInputRefs.current[pendingFocusKey];
      if (input) {
        input.focus();
        input.select();
      }
      setPendingFocusKey(null);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [pendingFocusKey, editing]);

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
    openEditor(saved);
  };

  const handleSave = async () => {
    if (!editing || saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      const saved = await api.updateWorldbook(editing.id, editing.name, editing.worldbook);
      await refreshWorldbooks();
      setEditing(saved);
      setDirty(false);
      const count = Object.keys(saved.worldbook.entries).length;
      const msg = zh
        ? `世界书「${saved.name}」已保存（共 ${count} 条目）`
        : `Saved "${saved.name}" (${count} entries)`;
      setFeedback({ kind: 'success', text: msg });
      showToast(msg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'error', text: zh ? `保存失败：${msg}` : `Save failed: ${msg}` });
      showToast(zh ? `世界书保存失败：${msg}` : `Worldbook save failed: ${msg}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleBackToList = () => {
    if (
      dirty &&
      !window.confirm(
        zh
          ? '当前世界书有尚未保存的修改，确定放弃并返回列表吗？'
          : 'You have unsaved changes. Discard and go back?',
      )
    ) {
      return;
    }
    setEditing(null);
    setDirty(false);
    setPinnedNewKeys([]);
  };

  const entryStats = useMemo(() => {
    if (!editing) return { total: 0, blue: 0, green: 0, disabled: 0 };
    const vals = Object.values(editing.worldbook.entries);
    let blue = 0;
    let green = 0;
    let disabled = 0;
    for (const e of vals) {
      if (e.disable) disabled += 1;
      else if (e.constant) blue += 1;
      else green += 1;
    }
    return { total: vals.length, blue, green, disabled };
  }, [editing]);

  if (editing) {
    const pinnedSet = new Set(pinnedNewKeys);
    const pinnedIndex = new Map(pinnedNewKeys.map((k, idx) => [k, idx]));

    const allEntries = Object.entries(editing.worldbook.entries).sort(([ka, a], [kb, b]) => {
      const pa = pinnedIndex.get(ka);
      const pb = pinnedIndex.get(kb);
      if (pa !== undefined || pb !== undefined) {
        if (pa === undefined) return 1;
        if (pb === undefined) return -1;
        return pa - pb;
      }
      if (entrySort === 'uid_desc') {
        return b.uid - a.uid;
      }
      return a.order - b.order || a.uid - b.uid;
    });

    const q = entrySearch.trim().toLowerCase();
    const visibleEntries = allEntries.filter(([k, e]) => {
      if (pinnedSet.has(k) && !q && entryFilter === 'all') return true;
      if (entryFilter === 'blue' && (e.disable || !e.constant)) return false;
      if (entryFilter === 'green' && (e.disable || e.constant)) return false;
      if (entryFilter === 'disabled' && !e.disable) return false;
      if (!q) return true;
      return (
        e.comment.toLowerCase().includes(q) ||
        e.key.some((kw) => kw.toLowerCase().includes(q)) ||
        e.keysecondary.some((kw) => kw.toLowerCase().includes(q)) ||
        e.content.toLowerCase().includes(q) ||
        String(e.uid) === q
      );
    });

    const shownEntries = visibleEntries.slice(0, visibleLimit);
    const remainingCount = Math.max(0, visibleEntries.length - shownEntries.length);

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
      setDirty(true);
    };

    const setLampMode = (entryKey: string, mode: LampMode) => {
      if (mode === 'blue') {
        updateEntry(entryKey, { constant: true, vectorized: false });
      } else if (mode === 'vector') {
        updateEntry(entryKey, { constant: false, vectorized: true });
      } else {
        updateEntry(entryKey, { constant: false, vectorized: false });
      }
    };

    const addEntry = () => {
      const maxUid = allEntries.reduce((acc, [, e]) => Math.max(acc, Number(e.uid) || 0), -1);
      let nextUid = maxUid + 1;
      while (Object.prototype.hasOwnProperty.call(editing.worldbook.entries, String(nextUid))) {
        nextUid += 1;
      }
      const nextKey = String(nextUid);
      const newEntry: WorldbookEntry = {
        uid: nextUid,
        key: [],
        keysecondary: [],
        comment: zh ? `新条目 #${nextUid}` : `New Entry #${nextUid}`,
        content: '',
        constant: false,
        vectorized: false,
        selective: true,
        selectiveLogic: 0,
        order: 100,
        position: 0,
        disable: false,
        ignoreBudget: false,
        excludeRecursion: false,
        preventRecursion: false,
        depth: 4,
        role: 0,
        probability: 100,
        useProbability: true,
        group: '',
        groupWeight: 100,
      };
      setEditing({
        ...editing,
        worldbook: {
          ...editing.worldbook,
          entries: { ...editing.worldbook.entries, [nextKey]: newEntry },
        },
      });
      setDirty(true);
      setEntrySearch('');
      setEntryFilter('all');
      setPinnedNewKeys((prev) => [nextKey, ...prev.filter((k) => k !== nextKey)]);
      setPendingFocusKey(nextKey);
      const msg = zh
        ? `已新增条目 #${nextUid}（已置顶），编辑完成后请点击「保存」`
        : `Added Entry #${nextUid} at top — click Save when done`;
      setFeedback({ kind: 'info', text: msg });
      showToast(msg, 'info');
    };

    const removeEntry = (entryKey: string) => {
      const nextEntries = { ...editing.worldbook.entries };
      delete nextEntries[entryKey];
      setEditing({
        ...editing,
        worldbook: { ...editing.worldbook, entries: nextEntries },
      });
      setPinnedNewKeys((prev) => prev.filter((k) => k !== entryKey));
      setDirty(true);
    };

    const posLabels = zh ? POSITION_LABELS_ZH : POSITION_LABELS_EN;
    const logicLabels = zh ? SELECTIVE_LOGIC_ZH : SELECTIVE_LOGIC_EN;

    return (
      <div className="space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleBackToList}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] px-2.5 py-1 hover:bg-white/10"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {zh ? '返回世界书列表' : 'Back to List'}
          </button>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={addEntry}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--rst-accent)]/70 bg-[var(--rst-accent-soft)] px-2.5 py-1 font-medium text-[var(--SmartThemeBodyColor)] hover:border-[var(--rst-accent)]"
            >
              <Plus className="h-3.5 w-3.5 text-[var(--rst-accent)]" />{' '}
              {zh ? '新增条目' : 'Add Entry'}
            </button>
            <a
              href={`/api/worldbooks/${encodeURIComponent(editing.id)}/export`}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] px-2.5 py-1 hover:bg-white/10"
            >
              <Download className="h-3.5 w-3.5" /> JSON
            </a>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className={[
                'inline-flex items-center gap-1 rounded-md px-3 py-1 font-semibold transition disabled:opacity-50',
                dirty
                  ? 'bg-[var(--rst-accent)] text-white shadow-sm ring-2 ring-[var(--rst-accent)]/40 hover:brightness-110'
                  : 'bg-[var(--rst-accent)] text-slate-950 hover:brightness-110',
              ].join(' ')}
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {saving
                ? zh
                  ? '保存中…'
                  : 'Saving…'
                : dirty
                  ? zh
                    ? '保存 *'
                    : 'Save *'
                  : zh
                    ? '保存'
                    : 'Save'}
            </button>
          </div>
        </div>

        <input
          value={editing.name}
          onChange={(e) => {
            setEditing({ ...editing, name: e.target.value });
            setDirty(true);
          }}
          className="w-full rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2.5 py-1.5 font-semibold"
        />

        {/* Search + Lamp Filter + Sort Bar */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[180px] flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--rst-muted)]" />
              <input
                value={entrySearch}
                onChange={(e) => {
                  setEntrySearch(e.target.value);
                  setVisibleLimit(PAGE_STEP);
                }}
                placeholder={
                  zh
                    ? `搜索标题 / 关键词 / 正文 / UID（共 ${entryStats.total} 条）…`
                    : `Search title / keys / content / UID (${entryStats.total})…`
                }
                className="w-full rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] py-1.5 pl-8 pr-7"
              />
              {entrySearch && (
                <button
                  type="button"
                  onClick={() => setEntrySearch('')}
                  className="absolute right-2 top-1.5 rounded p-0.5 text-[var(--rst-muted)] hover:text-[var(--SmartThemeBodyColor)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <select
              value={entrySort}
              onChange={(e) => setEntrySort(e.target.value as EntrySort)}
              className="rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1.5 text-[11px]"
            >
              <option value="order">{zh ? '按 Order 顺序' : 'Sort: Order'}</option>
              <option value="uid_desc">{zh ? '最新条目在前 (UID 倒序)' : 'Sort: Newest UID'}</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  ['all', zh ? `全部 (${entryStats.total})` : `All (${entryStats.total})`],
                  ['blue', zh ? `蓝灯常驻 (${entryStats.blue})` : `Blue Const (${entryStats.blue})`],
                  [
                    'green',
                    zh ? `绿灯关键词 (${entryStats.green})` : `Green Key (${entryStats.green})`,
                  ],
                  [
                    'disabled',
                    zh ? `已关闭 (${entryStats.disabled})` : `Off (${entryStats.disabled})`,
                  ],
                ] as [EntryFilter, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setEntryFilter(id);
                    setVisibleLimit(PAGE_STEP);
                  }}
                  className={[
                    'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 transition',
                    entryFilter === id
                      ? 'border-[var(--rst-accent)] bg-[var(--rst-accent-soft)] font-medium text-[var(--SmartThemeBodyColor)]'
                      : 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] text-[var(--rst-muted)] hover:text-[var(--SmartThemeBodyColor)]',
                  ].join(' ')}
                >
                  {id === 'blue' && (
                    <span className="h-2 w-2 rounded-full bg-sky-500 shadow-[0_0_6px_rgba(14,165,233,0.8)]" />
                  )}
                  {id === 'green' && (
                    <span className="h-2 w-2 rounded-full bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.8)]" />
                  )}
                  <span>{label}</span>
                </button>
              ))}
            </div>
            <span className="text-[10px] text-[var(--rst-muted)]">
              {zh
                ? `显示 ${shownEntries.length} / ${visibleEntries.length} 条`
                : `Showing ${shownEntries.length} / ${visibleEntries.length}`}
            </span>
          </div>
        </div>

        <StatusBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

        {shownEntries.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--SmartThemeBorderColor)] p-6 text-center text-[var(--rst-muted)]">
            {entryStats.total === 0
              ? zh
                ? '这本世界书还没有条目，点击右上角「+ 新增条目」开始添加。'
                : 'No entries yet. Click "+ Add Entry" above to create one.'
              : zh
                ? '没有符合当前搜索或筛选条件的条目。'
                : 'No entries match your search or filter.'}
          </div>
        ) : (
          <div className="space-y-2.5">
            {shownEntries.map(([entryKey, entry]) => {
              const lamp = getLampMode(entry);
              const isNewPinned = pinnedSet.has(entryKey);
              const advOpen = Boolean(expandedAdvKeys[entryKey]);

              return (
                <div
                  key={entryKey}
                  ref={(el) => {
                    cardRefs.current[entryKey] = el;
                  }}
                  className={[
                    'world_entry_form space-y-2 rounded-lg border p-2.5 transition',
                    entry.disable
                      ? 'border-white/5 bg-black/15 opacity-60'
                      : isNewPinned
                        ? 'border-[var(--rst-accent)] bg-[var(--rst-accent-soft)]/35 ring-1 ring-[var(--rst-accent)]/40'
                        : 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)]',
                  ].join(' ')}
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    {/* Official ST Lamp Toggle: Blue (常驻) / Green (关键词) / Vector */}
                    <button
                      type="button"
                      title={
                        lamp === 'blue'
                          ? zh
                            ? '当前：蓝灯（常驻注入，无需关键词）— 点击切换为绿灯（关键词触发）'
                            : 'Blue (Constant) — click to switch to Green (Keyword)'
                          : lamp === 'vector'
                            ? zh
                              ? '当前：向量触发 — 点击切换为绿灯（关键词触发）'
                              : 'Vectorized — click to switch to Green (Keyword)'
                            : zh
                              ? '当前：绿灯（关键词触发）— 点击切换为蓝灯（常驻注入）'
                              : 'Green (Keyword) — click to switch to Blue (Constant)'
                      }
                      onClick={() => setLampMode(entryKey, lamp === 'blue' ? 'green' : 'blue')}
                      className={[
                        'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-1 text-[11px] font-medium transition',
                        lamp === 'blue'
                          ? 'border-sky-500/60 bg-sky-500/15 text-sky-600 dark:text-sky-300'
                          : lamp === 'vector'
                            ? 'border-purple-500/60 bg-purple-500/15 text-purple-600 dark:text-purple-300'
                            : 'border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
                      ].join(' ')}
                    >
                      {lamp === 'vector' ? (
                        <Link2 className="h-3 w-3" />
                      ) : (
                        <span
                          className={[
                            'h-2.5 w-2.5 rounded-full',
                            lamp === 'blue'
                              ? 'bg-sky-500 shadow-[0_0_6px_rgba(14,165,233,0.9)]'
                              : 'bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.9)]',
                          ].join(' ')}
                        />
                      )}
                      <span>
                        {lamp === 'blue'
                          ? zh
                            ? '蓝灯·常驻'
                            : 'Blue'
                          : lamp === 'vector'
                            ? zh
                              ? '向量'
                              : 'Vector'
                            : zh
                              ? '绿灯·关键词'
                              : 'Green'}
                      </span>
                    </button>

                    {isNewPinned && (
                      <span className="shrink-0 rounded bg-[var(--rst-accent)] px-1.5 py-0.5 text-[10px] font-semibold text-white">
                        {zh ? '新条目' : 'NEW'}
                      </span>
                    )}

                    <input
                      ref={(el) => {
                        titleInputRefs.current[entryKey] = el;
                      }}
                      value={entry.comment}
                      onChange={(e) => updateEntry(entryKey, { comment: e.target.value })}
                      placeholder={zh ? '条目标题/备注' : 'Entry Title / Memo'}
                      className="min-w-[120px] flex-1 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1 font-medium"
                    />

                    <label className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-[11px]">
                      <input
                        type="checkbox"
                        checked={!entry.disable}
                        onChange={(e) => updateEntry(entryKey, { disable: !e.target.checked })}
                      />
                      {zh ? '启用' : 'On'}
                    </label>

                    <select
                      value={entry.position}
                      onChange={(e) => updateEntry(entryKey, { position: Number(e.target.value) })}
                      className="rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-1.5 py-1 text-[11px]"
                    >
                      {Object.entries(posLabels).map(([pos, label]) => (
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
                        className="w-12 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-1.5 py-1 text-[11px]"
                        title={zh ? '插入深度 @D' : 'Depth @D'}
                      />
                    )}

                    <button
                      type="button"
                      title={zh ? '展开/折叠高级触发设置（顺序/次关键词/概率/递归）' : 'Advanced settings'}
                      onClick={() =>
                        setExpandedAdvKeys((prev) => ({ ...prev, [entryKey]: !prev[entryKey] }))
                      }
                      className={[
                        'inline-flex items-center gap-0.5 rounded border px-1.5 py-1 text-[11px]',
                        advOpen
                          ? 'border-[var(--rst-accent)] bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
                          : 'border-[var(--SmartThemeBorderColor)] text-[var(--rst-muted)] hover:text-[var(--SmartThemeBodyColor)]',
                      ].join(' ')}
                    >
                      <SlidersHorizontal className="h-3 w-3" />
                      {advOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                    </button>

                    <button
                      type="button"
                      title={zh ? '删除该条目' : 'Delete Entry'}
                      onClick={() => removeEntry(entryKey)}
                      className="rounded p-1 text-[var(--rst-muted)] hover:bg-red-500/20 hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Primary keywords (disabled hint when Blue constant lamp is active) */}
                  <KeywordInput
                    value={entry.key}
                    onChange={(next) => updateEntry(entryKey, { key: next })}
                    placeholder={
                      lamp === 'blue'
                        ? zh
                          ? '当前为蓝灯常驻（无需关键词也会始终注入；可留空或按需填写）'
                          : 'Blue/Constant active (always injected regardless of keys)'
                        : zh
                          ? '主触发关键词（用中/英文逗号分隔，支持 /正则/i）'
                          : 'Primary keys (comma separated, supports /regex/i)'
                    }
                    className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1 text-[11px]"
                  />

                  <textarea
                    rows={isNewPinned ? 5 : 3}
                    value={entry.content}
                    onChange={(e) => updateEntry(entryKey, { content: e.target.value })}
                    placeholder={zh ? '在此输入条目正文内容…' : 'Entry content…'}
                    className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] p-2 text-[11px] leading-relaxed"
                  />

                  {/* Collapsible Advanced SillyTavern Entry Controls */}
                  {advOpen && (
                    <div className="space-y-2 rounded-md border border-[var(--SmartThemeBorderColor)] bg-black/10 p-2 text-[11px]">
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-[var(--rst-muted)]">
                            {zh ? '触发模式（灯态）' : 'Strategy'}
                          </span>
                          <select
                            value={lamp}
                            onChange={(e) => setLampMode(entryKey, e.target.value as LampMode)}
                            className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-1.5 py-1"
                          >
                            <option value="green">{zh ? '🟢 绿灯（关键词）' : 'Green (Normal)'}</option>
                            <option value="blue">{zh ? '🔵 蓝灯（常驻）' : 'Blue (Constant)'}</option>
                            <option value="vector">{zh ? '🔗 向量触发' : 'Vectorized'}</option>
                          </select>
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-[var(--rst-muted)]">
                            {zh ? '排序权重 (Order)' : 'Order'}
                          </span>
                          <input
                            type="number"
                            value={entry.order}
                            onChange={(e) => updateEntry(entryKey, { order: Number(e.target.value) })}
                            className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-1.5 py-1"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-[var(--rst-muted)]">
                            {zh ? '触发概率 (%)' : 'Probability %'}
                          </span>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={entry.probability ?? 100}
                            onChange={(e) =>
                              updateEntry(entryKey, {
                                probability: Math.max(0, Math.min(100, Number(e.target.value))),
                                useProbability: true,
                              })
                            }
                            className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-1.5 py-1"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-[var(--rst-muted)]">
                            {zh ? '@D 角色 (Role)' : '@D Role'}
                          </span>
                          <select
                            value={entry.role ?? 0}
                            onChange={(e) => updateEntry(entryKey, { role: Number(e.target.value) })}
                            className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-1.5 py-1"
                          >
                            <option value={0}>System</option>
                            <option value={1}>User</option>
                            <option value={2}>Assistant</option>
                          </select>
                        </label>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <label className="space-y-0.5 sm:col-span-2">
                          <span className="text-[10px] text-[var(--rst-muted)]">
                            {zh ? '次级关键词（可选，逗号分隔）' : 'Secondary Keys'}
                          </span>
                          <KeywordInput
                            value={entry.keysecondary ?? []}
                            onChange={(next) => updateEntry(entryKey, { keysecondary: next })}
                            placeholder={zh ? '次级关键词…' : 'Secondary keys…'}
                            className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-[var(--rst-muted)]">
                            {zh ? '次级逻辑' : 'Logic'}
                          </span>
                          <select
                            value={entry.selectiveLogic ?? 0}
                            onChange={(e) =>
                              updateEntry(entryKey, { selectiveLogic: Number(e.target.value) })
                            }
                            className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-1.5 py-1"
                          >
                            {Object.entries(logicLabels).map(([k, lbl]) => (
                              <option key={k} value={k}>
                                {lbl}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5 text-[11px]">
                        <label className="inline-flex cursor-pointer items-center gap-1">
                          <input
                            type="checkbox"
                            checked={Boolean(entry.ignoreBudget)}
                            onChange={(e) =>
                              updateEntry(entryKey, { ignoreBudget: e.target.checked })
                            }
                          />
                          {zh ? '忽略 Token 预算' : 'Ignore Budget'}
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-1">
                          <input
                            type="checkbox"
                            checked={Boolean(entry.excludeRecursion)}
                            onChange={(e) =>
                              updateEntry(entryKey, { excludeRecursion: e.target.checked })
                            }
                          />
                          {zh ? '不被递归触发' : 'Exclude Recursion'}
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-1">
                          <input
                            type="checkbox"
                            checked={Boolean(entry.preventRecursion)}
                            onChange={(e) =>
                              updateEntry(entryKey, { preventRecursion: e.target.checked })
                            }
                          />
                          {zh ? '阻止进一步递归' : 'Prevent Recursion'}
                        </label>
                        <span className="ml-auto font-mono text-[10px] text-[var(--rst-muted)]">
                          UID #{entry.uid}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {remainingCount > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((n) => n + PAGE_STEP)}
                  className="rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-3 py-1.5 text-xs hover:border-[var(--rst-accent)] hover:text-[var(--rst-accent)]"
                >
                  {zh
                    ? `加载更多（剩余 ${remainingCount} 条）`
                    : `Load More (${remainingCount} left)`}
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleLimit(visibleEntries.length)}
                  className="rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-3 py-1.5 text-xs text-[var(--rst-muted)] hover:border-[var(--rst-accent)] hover:text-[var(--SmartThemeBodyColor)]"
                >
                  {zh ? '全部显示' : 'Show All'}
                </button>
              </div>
            )}
          </div>
        )}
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
                      openEditor(full);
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
