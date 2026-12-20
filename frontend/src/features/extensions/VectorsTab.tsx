import { useState } from 'react';
import { Database, Search, Trash2, Plus, Sparkles, Loader2 } from 'lucide-react';
import { m4Api, type VectorSearchHit } from '@/api/m4Client';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useM4Store } from '@/stores/m4Store';
import { useUiStore } from '@/stores/uiStore';

export function VectorsTab() {
  const locale = useUiStore((s) => s.locale);
  const zh = locale === 'zh-CN';

  const activeChat = useAppStore((s) => s.activeChat);
  const worldbooks = useAppStore((s) => s.worldbooks);
  const showToast = useM2Store((s) => s.showToast);

  const collections = useM4Store((s) => s.collections);
  const ragConfig = useM4Store((s) => s.ragConfig);
  const refreshCollections = useM4Store((s) => s.refreshCollections);
  const setRagConfig = useM4Store((s) => s.setRagConfig);

  const [selectedWbId, setSelectedWbId] = useState(worldbooks[0]?.id ?? '');
  const [noteTitle, setNoteTitle] = useState('');
  const [noteText, setNoteText] = useState('');
  const [queryText, setQueryText] = useState('');
  const [hits, setHits] = useState<VectorSearchHit[]>([]);
  const [busy, setBusy] = useState(false);

  const handleIndexChat = async () => {
    if (!activeChat) return;
    setBusy(true);
    try {
      const res = await m4Api.indexChatVectors(activeChat.id);
      await refreshCollections();
      showToast(
        zh
          ? `聊天向量索引完成：${res.indexed_chunks} 个切片 (${res.collection})`
          : `Indexed ${res.indexed_chunks} chunks (${res.collection})`,
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleIndexWb = async () => {
    const id = selectedWbId || worldbooks[0]?.id;
    if (!id) return;
    setBusy(true);
    try {
      const res = await m4Api.indexWorldbookVectors(id);
      await refreshCollections();
      showToast(
        zh
          ? `世界书向量化完成：${res.indexed_chunks} 个切片`
          : `Worldbook indexed: ${res.indexed_chunks} chunks`,
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddDataBank = async () => {
    if (!noteText.trim()) return;
    setBusy(true);
    try {
      const res = await m4Api.indexTextVectors({
        collection: 'databank',
        source_name: noteTitle.trim() || 'DataBank Note',
        text: noteText,
      });
      setNoteTitle('');
      setNoteText('');
      await refreshCollections();
      showToast(
        zh
          ? `已写入 Data Bank 向量库（+${res.indexed_chunks} 切片）`
          : `Added ${res.indexed_chunks} Data Bank chunk(s)`,
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleQuery = async () => {
    if (!queryText.trim()) return;
    setBusy(true);
    try {
      const res = await m4Api.queryVectors({
        query: queryText,
        collections: ragConfig.collections,
        top_k: ragConfig.top_k,
        min_score: ragConfig.min_score,
      });
      setHits(res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 text-xs">
      {/* Auto-RAG Toggle */}
      <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <label className="flex cursor-pointer items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
            <Sparkles className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
            {zh ? '发送消息时自动 RAG 向量记忆召回' : 'Auto-Inject RAG Memory on Send'}
          </span>
          <input
            type="checkbox"
            checked={ragConfig.enabled}
            onChange={(e) => void setRagConfig({ enabled: e.target.checked })}
          />
        </label>
        <div className="grid grid-cols-3 gap-2 pt-1 text-[11px]">
          <label className="space-y-0.5">
            <span className="text-[var(--rst-muted)]">Top-K</span>
            <input
              type="number"
              min={1}
              max={15}
              value={ragConfig.top_k}
              onChange={(e) => void setRagConfig({ top_k: Math.max(1, Number(e.target.value)) })}
              className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
            />
          </label>
          <label className="space-y-0.5">
            <span className="text-[var(--rst-muted)]">{zh ? '最低相似度' : 'Min Score'}</span>
            <input
              type="number"
              step={0.05}
              min={0}
              max={1}
              value={ragConfig.min_score}
              onChange={(e) => void setRagConfig({ min_score: Number(e.target.value) })}
              className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
            />
          </label>
          <label className="space-y-0.5">
            <span className="text-[var(--rst-muted)]">{zh ? '注入深度 @D' : 'Depth'}</span>
            <input
              type="number"
              min={0}
              max={20}
              value={ragConfig.depth}
              onChange={(e) => void setRagConfig({ depth: Math.max(0, Number(e.target.value)) })}
              className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
            />
          </label>
        </div>
      </div>

      {/* Index Actions */}
      <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <div className="font-semibold text-[var(--SmartThemeBodyColor)]">
          {zh ? '一键向量化入库（离线 CJK/英文 256 维本地引擎）' : 'Vectorize Sources (Offline Local Engine)'}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            disabled={!activeChat || busy}
            onClick={() => void handleIndexChat()}
            className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-2.5 py-1.5 font-medium text-slate-950 disabled:opacity-40"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Database className="h-3.5 w-3.5" />}
            {zh ? '向量化当前聊天记录' : 'Vectorize Active Chat'}
          </button>
          {worldbooks.length > 0 && (
            <div className="flex flex-1 items-center gap-1">
              <select
                value={selectedWbId || worldbooks[0]?.id || ''}
                onChange={(e) => setSelectedWbId(e.target.value)}
                className="min-w-0 flex-1 rounded border border-[var(--SmartThemeBorderColor)] bg-slate-900 px-2 py-1"
              >
                {worldbooks.map((wb) => (
                  <option key={wb.id} value={wb.id}>
                    {wb.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleIndexWb()}
                className="rounded border border-[var(--SmartThemeBorderColor)] bg-white/5 px-2.5 py-1.5 hover:bg-white/10"
              >
                {zh ? '向量化世界书' : 'Index Lore'}
              </button>
            </div>
          )}
        </div>

        {/* Data Bank custom text */}
        <div className="space-y-1.5 border-t border-white/10 pt-2">
          <input
            value={noteTitle}
            onChange={(e) => setNoteTitle(e.target.value)}
            placeholder={zh ? 'Data Bank 文档/设定名称…' : 'Data Bank source title…'}
            className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
          />
          <textarea
            rows={2}
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder={zh ? '粘贴长文本设定、百科或资料，自动切片写入 Data Bank 向量库…' : 'Paste long lore/document text to chunk & embed…'}
            className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 p-2"
          />
          <button
            type="button"
            disabled={!noteText.trim() || busy}
            onClick={() => void handleAddDataBank()}
            className="inline-flex items-center gap-1 rounded border border-[var(--rst-accent)]/60 bg-[var(--rst-accent-soft)] px-2.5 py-1 text-[var(--rst-accent)] disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" /> {zh ? '切片写入 Data Bank' : 'Add to Data Bank'}
          </button>
        </div>
      </div>

      {/* Collections List */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-semibold text-[var(--rst-muted)]">
          {zh ? `已建向量集合 (${collections.length})` : `Vector Collections (${collections.length})`}
        </div>
        {collections.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--SmartThemeBorderColor)] p-3 text-center text-[11px] text-[var(--rst-muted)]">
            {zh ? '暂无向量数据，点击上方按钮即可建立离线向量索引。' : 'No indexed vector collections yet.'}
          </div>
        ) : (
          collections.map((c) => (
            <div
              key={c.collection}
              className="flex items-center justify-between rounded border border-[var(--SmartThemeBorderColor)] bg-black/20 px-2.5 py-1.5"
            >
              <div className="min-w-0">
                <div className="truncate font-mono text-[11px] text-[var(--SmartThemeBodyColor)]">
                  {c.collection}
                </div>
                <div className="text-[10px] text-[var(--rst-muted)]">
                  {c.chunk_count} chunks · {c.dim}d
                </div>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await m4Api.deleteVectorCollection(c.collection);
                  await refreshCollections();
                  showToast(zh ? `已清空向量集合 ${c.collection}` : `Cleared ${c.collection}`, 'info');
                }}
                className="rounded p-1 text-[var(--rst-muted)] hover:bg-red-500/20 hover:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))
        )}
      </div>

      {/* Semantic Search Tester */}
      <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <div className="font-semibold text-[var(--SmartThemeBodyColor)]">
          {zh ? '语义召回测试' : 'Semantic Recall Tester'}
        </div>
        <div className="flex gap-1.5">
          <input
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleQuery();
            }}
            placeholder={zh ? '输入问题测试向量记忆召回…' : 'Query indexed memories…'}
            className="flex-1 rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2.5 py-1"
          />
          <button
            type="button"
            onClick={() => void handleQuery()}
            className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-3 py-1 font-medium text-slate-950"
          >
            <Search className="h-3.5 w-3.5" /> {zh ? '检索' : 'Search'}
          </button>
        </div>
        {hits.length > 0 && (
          <div className="max-h-44 space-y-1.5 overflow-y-auto pt-1">
            {hits.map((h) => (
              <div
                key={h.id}
                className="rounded border border-white/10 bg-black/30 p-2 text-[11px]"
              >
                <div className="flex items-center justify-between text-[10px] text-[var(--rst-accent)]">
                  <span>{h.collection} · {h.source_id}</span>
                  <span className="font-mono">score {(h.score * 100).toFixed(1)}%</span>
                </div>
                <p className="mt-0.5 text-[var(--SmartThemeBodyColor)]">{h.content}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
