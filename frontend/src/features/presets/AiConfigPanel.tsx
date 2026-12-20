import { useEffect, useRef, useState } from 'react';
import { Upload, Download, Trash2, Save, ArrowUp, ArrowDown } from 'lucide-react';
import { api, type ChatCompletionPreset, type PromptRole, type StoredPreset } from '@/api/client';
import { useAppStore } from '@/stores/appStore';
import { useUiStore } from '@/stores/uiStore';

export function AiConfigPanel() {
  const locale = useUiStore((s) => s.locale);
  const presets = useAppStore((s) => s.presets);
  const activePresetId = useAppStore((s) => s.activePresetId);
  const authorNote = useAppStore((s) => s.authorNote);
  const setActivePresetId = useAppStore((s) => s.setActivePresetId);
  const setAuthorNote = useAppStore((s) => s.setAuthorNote);
  const refreshPresets = useAppStore((s) => s.refreshPresets);

  const [loaded, setLoaded] = useState<StoredPreset | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const zh = locale === 'zh-CN';

  useEffect(() => {
    if (!activePresetId) {
      setLoaded(null);
      return;
    }
    let cancelled = false;
    void api.getPreset(activePresetId).then((res) => {
      if (!cancelled) setLoaded(res);
    });
    return () => {
      cancelled = true;
    };
  }, [activePresetId]);

  const handleImport = async (file: File | undefined) => {
    if (!file) return;
    try {
      const raw = await file.text();
      const preset = JSON.parse(raw) as ChatCompletionPreset;
      const name = file.name.replace(/\.json$/i, '');
      const saved = await api.importPreset(name, preset);
      await refreshPresets();
      await setActivePresetId(saved.id);
      setLoaded(saved);
      setStatusMsg(
        zh
          ? `已导入预设「${saved.name}」（${saved.preset.prompts.length} 个提示词模块）`
          : `Imported preset "${saved.name}" (${saved.preset.prompts.length} prompts)`,
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSavePreset = async () => {
    if (!loaded) return;
    const saved = await api.updatePreset(loaded.id, loaded.name, loaded.preset);
    await refreshPresets();
    setLoaded(saved);
    setStatusMsg(zh ? '预设已保存' : 'Preset saved');
  };

  const getActiveOrderList = (preset: ChatCompletionPreset) => {
    const group =
      preset.prompt_order.find((g) => g.character_id === 100001) ??
      preset.prompt_order.find((g) => g.character_id === 100000) ??
      preset.prompt_order[0];
    if (group) return { group, order: group.order };
    return {
      group: null,
      order: preset.prompts.map((p) => ({ identifier: p.identifier, enabled: p.enabled ?? true })),
    };
  };

  const mutateOrder = (
    mutator: (order: { identifier: string; enabled: boolean }[]) => { identifier: string; enabled: boolean }[],
  ) => {
    if (!loaded) return;
    const { group, order } = getActiveOrderList(loaded.preset);
    const nextOrder = mutator([...order]);
    const nextGroups = group
      ? loaded.preset.prompt_order.map((g) =>
          g.character_id === group.character_id ? { ...g, order: nextOrder } : g,
        )
      : [{ character_id: 100001, order: nextOrder }];
    setLoaded({
      ...loaded,
      preset: { ...loaded.preset, prompt_order: nextGroups },
    });
  };

  const promptMap = new Map((loaded?.preset.prompts ?? []).map((p) => [p.identifier, p]));
  const activeOrder = loaded ? getActiveOrderList(loaded.preset).order : [];

  return (
    <div className="space-y-4 text-xs">
      {/* Preset selector + import/export */}
      <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-[var(--SmartThemeBodyColor)]">
            {zh ? 'Chat Completion 预设' : 'Chat Completion Preset'}
          </span>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-2.5 py-1 font-medium text-slate-950"
          >
            <Upload className="h-3.5 w-3.5" /> {zh ? '导入预设 JSON' : 'Import JSON'}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={(e) => {
              void handleImport(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>

        <div className="flex items-center gap-1.5">
          <select
            value={activePresetId ?? ''}
            onChange={(e) => void setActivePresetId(e.target.value || null)}
            className="min-w-0 flex-1 rounded border border-[var(--SmartThemeBorderColor)] bg-slate-900 px-2 py-1.5"
          >
            <option value="">{zh ? '（内置默认预设）' : '(Built-in Default)'}</option>
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.prompt_count})
              </option>
            ))}
          </select>
          {loaded && (
            <>
              <a
                href={`/api/presets/${encodeURIComponent(loaded.id)}/export`}
                title="Export JSON"
                className="rounded border border-[var(--SmartThemeBorderColor)] p-1.5 hover:bg-white/10"
              >
                <Download className="h-3.5 w-3.5" />
              </a>
              <button
                type="button"
                title={zh ? '保存修改' : 'Save'}
                onClick={() => void handleSavePreset()}
                className="rounded border border-[var(--rst-accent)]/50 bg-[var(--rst-accent-soft)] p-1.5 text-[var(--rst-accent)]"
              >
                <Save className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title={zh ? '删除预设' : 'Delete'}
                onClick={async () => {
                  await api.deletePreset(loaded.id);
                  await setActivePresetId(null);
                  await refreshPresets();
                }}
                className="rounded border border-[var(--SmartThemeBorderColor)] p-1.5 text-[var(--rst-muted)] hover:bg-red-500/20 hover:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>

        {statusMsg && (
          <div className="rounded bg-black/30 px-2 py-1 text-[11px] text-[var(--SmartThemeEmColor)]">
            {statusMsg}
          </div>
        )}

        {loaded && (
          <div className="grid grid-cols-2 gap-2 pt-1">
            <label className="space-y-0.5">
              <span className="text-[11px] text-[var(--rst-muted)]">Temperature</span>
              <input
                type="number"
                step={0.05}
                value={loaded.preset.temperature ?? 0.9}
                onChange={(e) =>
                  setLoaded({
                    ...loaded,
                    preset: { ...loaded.preset, temperature: Number(e.target.value) },
                  })
                }
                className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[11px] text-[var(--rst-muted)]">Top-P</span>
              <input
                type="number"
                step={0.05}
                value={loaded.preset.top_p ?? 1}
                onChange={(e) =>
                  setLoaded({
                    ...loaded,
                    preset: { ...loaded.preset, top_p: Number(e.target.value) },
                  })
                }
                className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[11px] text-[var(--rst-muted)]">Max Context</span>
              <input
                type="number"
                step={1024}
                value={loaded.preset.openai_max_context ?? 16384}
                onChange={(e) =>
                  setLoaded({
                    ...loaded,
                    preset: { ...loaded.preset, openai_max_context: Number(e.target.value) },
                  })
                }
                className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[11px] text-[var(--rst-muted)]">Max Tokens</span>
              <input
                type="number"
                step={128}
                value={loaded.preset.openai_max_tokens ?? 1024}
                onChange={(e) =>
                  setLoaded({
                    ...loaded,
                    preset: { ...loaded.preset, openai_max_tokens: Number(e.target.value) },
                  })
                }
                className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
              />
            </label>
          </div>
        )}
      </div>

      {/* Author's Note */}
      <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-[var(--SmartThemeBodyColor)]">
            {zh ? "作者注释 (Author's Note)" : "Author's Note"}
          </span>
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-[var(--rst-muted)]">@D</span>
            <input
              type="number"
              min={0}
              max={99}
              value={authorNote.depth}
              onChange={(e) => void setAuthorNote({ ...authorNote, depth: Number(e.target.value) })}
              className="w-12 rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-1.5 py-0.5"
            />
            <select
              value={authorNote.role}
              onChange={(e) =>
                void setAuthorNote({ ...authorNote, role: e.target.value as PromptRole })
              }
              className="rounded border border-[var(--SmartThemeBorderColor)] bg-slate-900 px-1.5 py-0.5"
            >
              <option value="system">System</option>
              <option value="user">User</option>
              <option value="assistant">Assistant</option>
            </select>
          </div>
        </div>
        <textarea
          rows={3}
          value={authorNote.content}
          onChange={(e) => void setAuthorNote({ ...authorNote, content: e.target.value })}
          placeholder={zh ? '输入要按深度注入对话的作者注释…' : "Enter Author's Note…"}
          className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 p-2"
        />
      </div>

      {/* Prompt Manager List */}
      {loaded && activeOrder.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
          <div className="mb-1 flex items-center justify-between">
            <span className="font-semibold text-[var(--SmartThemeBodyColor)]">
              Prompt Manager ({activeOrder.filter((o) => o.enabled).length}/{activeOrder.length})
            </span>
            <span className="text-[10px] text-[var(--rst-muted)]">
              {zh ? '修改后点击上方保存图标' : 'Click Save above to persist'}
            </span>
          </div>
          <div className="max-h-72 space-y-1 overflow-y-auto pr-1">
            {activeOrder.map((entry, idx) => {
              const item = promptMap.get(entry.identifier);
              const label = item?.name || entry.identifier;
              return (
                <div
                  key={`${entry.identifier}-${idx}`}
                  className="flex items-center justify-between gap-2 rounded border border-white/5 bg-black/25 px-2 py-1"
                >
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={entry.enabled}
                      onChange={() =>
                        mutateOrder((arr) =>
                          arr.map((it, i) => (i === idx ? { ...it, enabled: !it.enabled } : it)),
                        )
                      }
                    />
                    <span
                      className={[
                        'truncate text-[11px]',
                        entry.enabled
                          ? 'text-[var(--SmartThemeBodyColor)]'
                          : 'text-[var(--rst-muted)] line-through',
                      ].join(' ')}
                    >
                      {label}
                    </span>
                  </label>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() =>
                        mutateOrder((arr) => {
                          if (idx <= 0) return arr;
                          const copy = [...arr];
                          [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
                          return copy;
                        })
                      }
                      className="rounded p-0.5 text-[var(--rst-muted)] hover:bg-white/10 disabled:opacity-30"
                    >
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === activeOrder.length - 1}
                      onClick={() =>
                        mutateOrder((arr) => {
                          if (idx >= arr.length - 1) return arr;
                          const copy = [...arr];
                          [copy[idx], copy[idx + 1]] = [copy[idx + 1], copy[idx]];
                          return copy;
                        })
                      }
                      className="rounded p-0.5 text-[var(--rst-muted)] hover:bg-white/10 disabled:opacity-30"
                    >
                      <ArrowDown className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
