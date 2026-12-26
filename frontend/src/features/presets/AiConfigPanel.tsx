import { useEffect, useRef, useState } from 'react';
import {
  Upload,
  Download,
  Trash2,
  Save,
  ArrowUp,
  ArrowDown,
  Check,
  X,
  Loader2,
  FileJson,
  Sliders,
  ChevronDown,
  ChevronRight,
  Plus,
  Search,
  Copy,
  Edit3,
} from 'lucide-react';
import {
  api,
  type ChatCompletionPreset,
  type PromptItem,
  type PromptRole,
  type StoredPreset,
} from '@/api/client';
import { StatusBanner, type InlineFeedback } from '@/components/StatusBanner';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useM4Store } from '@/stores/m4Store';
import { useUiStore } from '@/stores/uiStore';

interface PendingPresetImport {
  fileName: string;
  name: string;
  preset: ChatCompletionPreset;
  promptCount: number;
  regexCount: number;
}

interface DraftNewPrompt {
  name: string;
  role: string;
  content: string;
  injection_position: number;
  injection_depth: number;
  injection_order: number;
  placement: 'bottom' | 'top';
}

export function AiConfigPanel() {
  const locale = useUiStore((s) => s.locale);
  const presets = useAppStore((s) => s.presets);
  const activePresetId = useAppStore((s) => s.activePresetId);
  const authorNote = useAppStore((s) => s.authorNote);
  const setActivePresetId = useAppStore((s) => s.setActivePresetId);
  const setAuthorNote = useAppStore((s) => s.setAuthorNote);
  const refreshPresets = useAppStore((s) => s.refreshPresets);
  const showToast = useM2Store((s) => s.showToast);
  const reasoningAutoExpand = useM2Store((s) => s.reasoningAutoExpand);
  const hideReasoningBlock = useM2Store((s) => s.hideReasoningBlock);
  const autoParseThinkTags = useM2Store((s) => s.autoParseThinkTags);
  const setReasoningAutoExpand = useM2Store((s) => s.setReasoningAutoExpand);
  const setHideReasoningBlock = useM2Store((s) => s.setHideReasoningBlock);
  const setAutoParseThinkTags = useM2Store((s) => s.setAutoParseThinkTags);
  const advancedSamplers = useM4Store((s) => s.advancedSamplers);
  const setAdvancedSamplers = useM4Store((s) => s.setAdvancedSamplers);

  const [loaded, setLoaded] = useState<StoredPreset | null>(null);
  const [advOpen, setAdvOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [pendingImport, setPendingImport] = useState<PendingPresetImport | null>(null);
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState<InlineFeedback | null>(null);
  const [expandedPromptId, setExpandedPromptId] = useState<string | null>(null);
  const [promptSearch, setPromptSearch] = useState('');
  const [draftNewPrompt, setDraftNewPrompt] = useState<DraftNewPrompt | null>(null);
  const [savingNewPrompt, setSavingNewPrompt] = useState(false);
  const [pendingScrollPromptId, setPendingScrollPromptId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const newPromptNameRef = useRef<HTMLInputElement>(null);
  const promptCardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const zh = locale === 'zh-CN';

  useEffect(() => {
    setDirty(false);
    setDraftNewPrompt(null);
    setExpandedPromptId(null);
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

  useEffect(() => {
    if (!draftNewPrompt) return;
    const raf = window.requestAnimationFrame(() => {
      newPromptNameRef.current?.focus();
      newPromptNameRef.current?.select();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [draftNewPrompt !== null]);

  useEffect(() => {
    if (!pendingScrollPromptId) return;
    const target = promptCardRefs.current[pendingScrollPromptId];
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      setPendingScrollPromptId(null);
    }
  }, [pendingScrollPromptId, loaded]);

  const handleSelectFile = async (file: File | undefined) => {
    if (!file) return;
    setFeedback(null);
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(zh ? '文件不是有效的 JSON 对象' : 'File is not a valid JSON object');
      }
      const preset = parsed as ChatCompletionPreset;
      const promptsArr = Array.isArray(preset.prompts) ? preset.prompts : [];
      if (promptsArr.length === 0 && !('temperature' in preset) && !('openai_max_context' in preset)) {
        throw new Error(
          zh
            ? '未检测到 SillyTavern 预设字段（prompts / temperature），请确认未选错世界书或主题文件'
            : 'No SillyTavern preset fields detected (prompts / temperature). Please check the file.',
        );
      }
      const extObj = preset.extensions as { regex_scripts?: unknown[] } | undefined;
      const regexCount = Array.isArray(extObj?.regex_scripts) ? extObj.regex_scripts.length : 0;
      setPendingImport({
        fileName: file.name,
        name: file.name.replace(/\.json$/i, ''),
        preset,
        promptCount: promptsArr.length,
        regexCount,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setPendingImport(null);
      setFeedback({ kind: 'error', text: zh ? `解析失败：${msg}` : `Parse failed: ${msg}` });
      showToast(zh ? `预设解析失败：${msg}` : `Preset parse failed: ${msg}`, 'error');
    }
  };

  const handleConfirmImport = async () => {
    if (!pendingImport || importing) return;
    setImporting(true);
    setFeedback(null);
    try {
      const cleanName = pendingImport.name.trim() || pendingImport.fileName.replace(/\.json$/i, '');
      const saved = await api.importPreset(cleanName, pendingImport.preset);
      await refreshPresets();
      await setActivePresetId(saved.id);
      setLoaded(saved);
      setDirty(false);
      setPendingImport(null);
      const msg = zh
        ? `导入成功！已启用预设「${saved.name}」（${saved.preset.prompts.length} 个提示词模块）`
        : `Imported & activated preset "${saved.name}" (${saved.preset.prompts.length} prompts)`;
      setFeedback({ kind: 'success', text: msg });
      showToast(msg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'error', text: zh ? `导入失败：${msg}` : `Import failed: ${msg}` });
      showToast(zh ? `预设导入失败：${msg}` : `Preset import failed: ${msg}`, 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleSavePreset = async () => {
    if (!loaded) return;
    try {
      const saved = await api.updatePreset(loaded.id, loaded.name, loaded.preset);
      await refreshPresets();
      setLoaded(saved);
      setDirty(false);
      const msg = zh ? `预设「${saved.name}」修改已保存` : `Saved preset "${saved.name}"`;
      setFeedback({ kind: 'success', text: msg });
      showToast(msg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'error', text: msg });
      showToast(msg, 'error');
    }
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
    setDirty(true);
  };

  const updatePromptItem = (identifier: string, patch: Partial<PromptItem>) => {
    if (!loaded) return;
    const exists = loaded.preset.prompts.some((p) => p.identifier === identifier);
    const nextPrompts = exists
      ? loaded.preset.prompts.map((p) => (p.identifier === identifier ? { ...p, ...patch } : p))
      : [
          ...loaded.preset.prompts,
          { identifier, name: identifier, role: 'system', content: '', ...patch },
        ];
    setLoaded({
      ...loaded,
      preset: { ...loaded.preset, prompts: nextPrompts },
    });
    setDirty(true);
  };

  const handleAddPromptEntry = () => {
    if (!loaded) return;
    setDraftNewPrompt((cur) =>
      cur
        ? null
        : {
            name: '',
            role: 'system',
            content: '',
            injection_position: 1,
            injection_depth: 1,
            injection_order: 100,
            placement: 'bottom',
          },
    );
  };

  const handleCommitNewPrompt = async (saveImmediately: boolean) => {
    if (!loaded || !draftNewPrompt || savingNewPrompt) return;
    const cleanName =
      draftNewPrompt.name.trim() || (zh ? '新自定义提示词条目' : 'New Custom Prompt');
    const newId = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newPrompt: PromptItem = {
      identifier: newId,
      name: cleanName,
      enabled: true,
      role: draftNewPrompt.role || 'system',
      content: draftNewPrompt.content,
      system_prompt: false,
      marker: false,
      injection_position: draftNewPrompt.injection_position,
      injection_depth: Math.max(0, Number(draftNewPrompt.injection_depth) || 0),
      injection_order: Math.max(0, Number(draftNewPrompt.injection_order) || 100),
    };
    const { group, order } = getActiveOrderList(loaded.preset);
    const orderEntry = { identifier: newId, enabled: true };
    const nextOrder =
      draftNewPrompt.placement === 'top' ? [orderEntry, ...order] : [...order, orderEntry];
    const nextGroups = group
      ? loaded.preset.prompt_order.map((g) =>
          g.character_id === group.character_id ? { ...g, order: nextOrder } : g,
        )
      : [{ character_id: 100001, order: nextOrder }];
    const nextPreset: ChatCompletionPreset = {
      ...loaded.preset,
      prompts: [...loaded.preset.prompts, newPrompt],
      prompt_order: nextGroups,
    };

    if (saveImmediately) {
      setSavingNewPrompt(true);
      try {
        const saved = await api.updatePreset(loaded.id, loaded.name, nextPreset);
        await refreshPresets();
        setLoaded(saved);
        setDirty(false);
        setDraftNewPrompt(null);
        setPromptSearch('');
        setExpandedPromptId(newId);
        setPendingScrollPromptId(newId);
        const msg = zh
          ? `已新增并保存条目「${cleanName}」`
          : `Added & saved prompt "${cleanName}"`;
        setFeedback({ kind: 'success', text: msg });
        showToast(msg, 'success');
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setFeedback({ kind: 'error', text: msg });
        showToast(msg, 'error');
      } finally {
        setSavingNewPrompt(false);
      }
      return;
    }

    setLoaded({
      ...loaded,
      preset: nextPreset,
    });
    setDraftNewPrompt(null);
    setPromptSearch('');
    setExpandedPromptId(newId);
    setPendingScrollPromptId(newId);
    setDirty(true);
    showToast(
      zh
        ? `已将「${cleanName}」加入列表并自动展开，记得点击「保存修改」`
        : `Added "${cleanName}" to list — click Save to persist`,
      'info',
    );
  };

  const handleDeletePromptEntry = (identifier: string) => {
    if (!loaded) return;
    const target = loaded.preset.prompts.find((p) => p.identifier === identifier);
    if (target?.marker || target?.system_prompt) return;
    const nextPrompts = loaded.preset.prompts.filter((p) => p.identifier !== identifier);
    const nextGroups = loaded.preset.prompt_order.map((g) => ({
      ...g,
      order: g.order.filter((o) => o.identifier !== identifier),
    }));
    setLoaded({
      ...loaded,
      preset: {
        ...loaded.preset,
        prompts: nextPrompts,
        prompt_order: nextGroups,
      },
    });
    if (expandedPromptId === identifier) setExpandedPromptId(null);
    setDirty(true);
  };

  const promptMap = new Map((loaded?.preset.prompts ?? []).map((p) => [p.identifier, p]));
  const activeOrder = loaded ? getActiveOrderList(loaded.preset).order : [];
  const promptQueryLower = promptSearch.trim().toLowerCase();
  const visibleOrderItems = activeOrder
    .map((entry, idx) => ({ entry, idx, item: promptMap.get(entry.identifier) }))
    .filter(({ entry, item }) => {
      if (!promptQueryLower) return true;
      const label = (item?.name || entry.identifier).toLowerCase();
      const body = (item?.content || '').toLowerCase();
      return (
        label.includes(promptQueryLower) ||
        entry.identifier.toLowerCase().includes(promptQueryLower) ||
        body.includes(promptQueryLower)
      );
    });

  const MARKER_HINTS_ZH: Record<string, string> = {
    worldInfoBefore: '动态占位符：自动插入设置为「角色定义前」的已触发世界书条目。',
    worldInfoAfter: '动态占位符：自动插入设置为「角色定义后」的已触发世界书条目。',
    personaDescription: '动态占位符：自动插入当前启用的用户人设描述 ({{persona}})。',
    charDescription: '动态占位符：自动插入当前角色卡的「角色描述 (Description)」。',
    charPersonality: '动态占位符：自动插入当前角色卡的「性格摘要 (Personality)」。',
    scenario: '动态占位符：自动插入当前角色卡的「场景设定 (Scenario)」。',
    dialogueExamples: '动态占位符：自动插入当前角色卡的「对话示例 (mes_example)」。',
    chatHistory: '动态占位符：自动插入当前对话的历史聊天楼层。',
  };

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
              const file = e.target.files?.[0];
              e.target.value = '';
              void handleSelectFile(file);
            }}
          />
        </div>

        {/* Pending Import Confirmation Box */}
        {pendingImport && (
          <div className="space-y-2 rounded-lg border border-[var(--rst-accent)] bg-[var(--rst-accent-soft)] p-3">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
              <FileJson className="h-4 w-4 shrink-0 text-[var(--rst-accent)]" />
              <span className="truncate">
                {zh ? '待导入预设预览：' : 'Ready to import: '}
                {pendingImport.fileName}
              </span>
            </div>
            <div className="text-[11px] text-[var(--SmartThemeEmColor)]">
              {zh
                ? `检测到 ${pendingImport.promptCount} 个提示词模块${pendingImport.regexCount > 0 ? ` · ${pendingImport.regexCount} 条内嵌正则` : ''}`
                : `Detected ${pendingImport.promptCount} prompt items${pendingImport.regexCount > 0 ? ` · ${pendingImport.regexCount} embedded regex` : ''}`}
            </div>
            <label className="block space-y-1">
              <span className="text-[11px] text-[var(--rst-muted)]">
                {zh ? '预设保存名称（可修改）' : 'Preset Name'}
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

        <div className="flex flex-wrap items-center gap-1.5">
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
              <button
                type="button"
                onClick={() => void handleSavePreset()}
                className={[
                  'inline-flex items-center gap-1 rounded border px-2.5 py-1.5 font-medium transition',
                  dirty
                    ? 'border-[var(--rst-accent)] bg-[var(--rst-accent)] text-slate-950'
                    : 'border-[var(--rst-accent)]/50 bg-[var(--rst-accent-soft)] text-[var(--rst-accent)] hover:brightness-110',
                ].join(' ')}
              >
                <Save className="h-3.5 w-3.5" />
                {zh ? (dirty ? '保存修改 *' : '保存修改') : dirty ? 'Save *' : 'Save'}
              </button>
              <a
                href={`/api/presets/${encodeURIComponent(loaded.id)}/export`}
                title={zh ? '导出预设 JSON' : 'Export JSON'}
                className="rounded border border-[var(--SmartThemeBorderColor)] p-1.5 hover:bg-white/10"
              >
                <Download className="h-3.5 w-3.5" />
              </a>
              <button
                type="button"
                title={zh ? '删除预设' : 'Delete'}
                onClick={async () => {
                  const delName = loaded.name;
                  await api.deletePreset(loaded.id);
                  await setActivePresetId(null);
                  await refreshPresets();
                  const msg = zh ? `已删除预设「${delName}」` : `Deleted preset "${delName}"`;
                  setFeedback({ kind: 'info', text: msg });
                  showToast(msg, 'info');
                }}
                className="rounded border border-[var(--SmartThemeBorderColor)] p-1.5 text-[var(--rst-muted)] hover:bg-red-500/20 hover:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>

        <StatusBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

        {loaded && (
          <div className="space-y-3 pt-1">
            {/* Core Samplers */}
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-0.5">
                <span className="text-[11px] text-[var(--rst-muted)]">Temperature</span>
                <input
                  type="number"
                  step={0.05}
                  value={loaded.preset.temperature ?? 0.9}
                  onChange={(e) => {
                    setLoaded({
                      ...loaded,
                      preset: { ...loaded.preset, temperature: Number(e.target.value) },
                    });
                    setDirty(true);
                  }}
                  className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[11px] text-[var(--rst-muted)]">Top-P</span>
                <input
                  type="number"
                  step={0.05}
                  value={loaded.preset.top_p ?? 1}
                  onChange={(e) => {
                    setLoaded({
                      ...loaded,
                      preset: { ...loaded.preset, top_p: Number(e.target.value) },
                    });
                    setDirty(true);
                  }}
                  className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[11px] text-[var(--rst-muted)]">Max Context</span>
                <input
                  type="number"
                  step={1024}
                  value={loaded.preset.openai_max_context ?? 16384}
                  onChange={(e) => {
                    setLoaded({
                      ...loaded,
                      preset: { ...loaded.preset, openai_max_context: Number(e.target.value) },
                    });
                    setDirty(true);
                  }}
                  className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[11px] text-[var(--rst-muted)]">Max Tokens</span>
                <input
                  type="number"
                  step={128}
                  value={loaded.preset.openai_max_tokens ?? 1024}
                  onChange={(e) => {
                    setLoaded({
                      ...loaded,
                      preset: { ...loaded.preset, openai_max_tokens: Number(e.target.value) },
                    });
                    setDirty(true);
                  }}
                  className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[11px] text-[var(--rst-muted)]">Frequency Penalty</span>
                <input
                  type="number"
                  step={0.05}
                  value={loaded.preset.frequency_penalty ?? 0}
                  onChange={(e) => {
                    setLoaded({
                      ...loaded,
                      preset: { ...loaded.preset, frequency_penalty: Number(e.target.value) },
                    });
                    setDirty(true);
                  }}
                  className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[11px] text-[var(--rst-muted)]">Presence Penalty</span>
                <input
                  type="number"
                  step={0.05}
                  value={loaded.preset.presence_penalty ?? 0}
                  onChange={(e) => {
                    setLoaded({
                      ...loaded,
                      preset: { ...loaded.preset, presence_penalty: Number(e.target.value) },
                    });
                    setDirty(true);
                  }}
                  className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[11px] text-[var(--rst-muted)]">Top-A</span>
                <input
                  type="number"
                  step={0.05}
                  value={loaded.preset.top_a ?? 0}
                  onChange={(e) => {
                    setLoaded({
                      ...loaded,
                      preset: { ...loaded.preset, top_a: Number(e.target.value) },
                    });
                    setDirty(true);
                  }}
                  className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[11px] text-[var(--rst-muted)]">
                  {zh ? '思考深度 (Reasoning Effort)' : 'Reasoning Effort'}
                </span>
                <select
                  value={loaded.preset.reasoning_effort ?? 'auto'}
                  onChange={(e) => {
                    setLoaded({
                      ...loaded,
                      preset: { ...loaded.preset, reasoning_effort: e.target.value },
                    });
                    setDirty(true);
                  }}
                  className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
                >
                  <option value="auto">{zh ? '自动 (auto)' : 'Auto'}</option>
                  <option value="min">{zh ? '最低 / 关闭 (min)' : 'Minimal / Off'}</option>
                  <option value="low">{zh ? '低 (low)' : 'Low'}</option>
                  <option value="medium">{zh ? '中 (medium)' : 'Medium'}</option>
                  <option value="high">{zh ? '高 (high)' : 'High'}</option>
                  <option value="max">{zh ? '最高 (max)' : 'Max'}</option>
                </select>
              </label>
            </div>

            {/* Official SillyTavern Chat Completion Toggles */}
            <div className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-[var(--SmartThemeBorderColor)] pt-2.5 text-[11px]">
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  id="stream_toggle"
                  type="checkbox"
                  checked={loaded.preset.stream_openai ?? true}
                  onChange={(e) => {
                    setLoaded({
                      ...loaded,
                      preset: { ...loaded.preset, stream_openai: e.target.checked },
                    });
                    setDirty(true);
                  }}
                />
                <span className="font-medium text-[var(--SmartThemeBodyColor)]">
                  {zh ? '流式输出 (Streaming)' : 'Streaming'}
                </span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  id="openai_show_thoughts"
                  type="checkbox"
                  checked={loaded.preset.show_thoughts ?? true}
                  onChange={(e) => {
                    setLoaded({
                      ...loaded,
                      preset: { ...loaded.preset, show_thoughts: e.target.checked },
                    });
                    setDirty(true);
                  }}
                />
                <span className="font-medium text-[var(--SmartThemeBodyColor)]">
                  {zh ? '请求并显示思考过程' : 'Request Model Reasoning'}
                </span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  id="squash_system_messages"
                  type="checkbox"
                  checked={loaded.preset.squash_system_messages ?? false}
                  onChange={(e) => {
                    setLoaded({
                      ...loaded,
                      preset: { ...loaded.preset, squash_system_messages: e.target.checked },
                    });
                    setDirty(true);
                  }}
                />
                <span>{zh ? '合并连续 System 消息' : 'Squash System Messages'}</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  id="use_sysprompt"
                  type="checkbox"
                  checked={loaded.preset.use_sysprompt ?? true}
                  onChange={(e) => {
                    setLoaded({
                      ...loaded,
                      preset: { ...loaded.preset, use_sysprompt: e.target.checked },
                    });
                    setDirty(true);
                  }}
                />
                <span>{zh ? '启用 System Prompt' : 'Use System Prompt'}</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  id="continue_prefill"
                  type="checkbox"
                  checked={loaded.preset.continue_prefill ?? false}
                  onChange={(e) => {
                    setLoaded({
                      ...loaded,
                      preset: { ...loaded.preset, continue_prefill: e.target.checked },
                    });
                    setDirty(true);
                  }}
                />
                <span>{zh ? '续写预填 (Continue Prefill)' : 'Continue Prefill'}</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  id="openai_media_inlining"
                  type="checkbox"
                  checked={loaded.preset.media_inlining ?? true}
                  onChange={(e) => {
                    setLoaded({
                      ...loaded,
                      preset: { ...loaded.preset, media_inlining: e.target.checked },
                    });
                    setDirty(true);
                  }}
                />
                <span>{zh ? '允许内联图片' : 'Image Inlining'}</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  id="openai_function_calling"
                  type="checkbox"
                  checked={loaded.preset.function_calling ?? false}
                  onChange={(e) => {
                    setLoaded({
                      ...loaded,
                      preset: { ...loaded.preset, function_calling: e.target.checked },
                    });
                    setDirty(true);
                  }}
                />
                <span>{zh ? '启用函数调用 (Tool Call)' : 'Function Calling'}</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  id="openai_enable_web_search"
                  type="checkbox"
                  checked={loaded.preset.enable_web_search ?? false}
                  onChange={(e) => {
                    setLoaded({
                      ...loaded,
                      preset: { ...loaded.preset, enable_web_search: e.target.checked },
                    });
                    setDirty(true);
                  }}
                />
                <span>{zh ? '启用模型联网搜索' : 'Enable Web Search'}</span>
              </label>
            </div>
          </div>
        )}
      </div>

      {/* Global Reasoning Display Preferences (matches SillyTavern reasoning.js) */}
      <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <div className="font-semibold text-[var(--SmartThemeBodyColor)]">
          {zh ? '思考过程展示偏好（原生思考绝不回传污染正文）' : 'Reasoning Display Preferences'}
        </div>
        <div className="space-y-1.5 text-[11px]">
          <label className="flex cursor-pointer items-center gap-2">
            <input
              id="reasoning_auto_expand"
              type="checkbox"
              checked={reasoningAutoExpand}
              onChange={(e) => void setReasoningAutoExpand(e.target.checked)}
            />
            <span>{zh ? '默认自动展开原生思考折叠栏（关闭时默认收起）' : 'Auto-expand reasoning blocks'}</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              id="reasoning_hide_block"
              type="checkbox"
              checked={hideReasoningBlock}
              onChange={(e) => void setHideReasoningBlock(e.target.checked)}
            />
            <span>
              {zh
                ? '界面隐藏原生思考过程（仅隐藏不删除，数据仍保留且不发给 AI）'
                : 'Hide reasoning blocks in chat UI (keep stored, never sent to AI)'}
            </span>
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              id="reasoning_auto_parse"
              type="checkbox"
              checked={autoParseThinkTags}
              onChange={(e) => void setAutoParseThinkTags(e.target.checked)}
            />
            <span>
              {zh
                ? '自动将正文 <think> 块拆入思考栏（使用含思维链美化正则的预设建议关闭）'
                : 'Auto-parse inline <think> tags into reasoning block'}
            </span>
          </label>
        </div>
      </div>

      {/* Advanced Samplers / CFG / Logit Bias / Logprobs / Tool Calling (M4-4) */}
      <div className="rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <button
          type="button"
          onClick={() => setAdvOpen((v) => !v)}
          className="flex w-full items-center justify-between text-left font-semibold text-[var(--SmartThemeBodyColor)]"
        >
          <span className="inline-flex items-center gap-1.5">
            <Sliders className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
            {zh ? '高阶采样 / CFG / Logit Bias / Tool Calling / Logprobs' : 'Advanced Samplers, Logprobs & Tools'}
          </span>
          <span className="text-[11px] text-[var(--rst-muted)]">
            {advOpen ? (zh ? '收起' : 'Hide') : (zh ? '展开' : 'Expand')}
          </span>
        </button>

        {advOpen && (
          <div className="mt-2.5 space-y-2 border-t border-white/10 pt-2.5">
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-0.5">
                <span className="text-[11px] text-[var(--rst-muted)]">Top-K</span>
                <input
                  type="number"
                  value={advancedSamplers.top_k ?? ''}
                  placeholder="0"
                  onChange={(e) =>
                    void setAdvancedSamplers({
                      top_k: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                  className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[11px] text-[var(--rst-muted)]">Min-P</span>
                <input
                  type="number"
                  step={0.01}
                  value={advancedSamplers.min_p ?? ''}
                  placeholder="0.05"
                  onChange={(e) =>
                    void setAdvancedSamplers({
                      min_p: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                  className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[11px] text-[var(--rst-muted)]">Repetition Penalty</span>
                <input
                  type="number"
                  step={0.05}
                  value={advancedSamplers.repetition_penalty ?? ''}
                  placeholder="1.05"
                  onChange={(e) =>
                    void setAdvancedSamplers({
                      repetition_penalty: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                  className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[11px] text-[var(--rst-muted)]">CFG Scale</span>
                <input
                  type="number"
                  step={0.1}
                  value={advancedSamplers.cfg_scale ?? ''}
                  placeholder="1.0"
                  onChange={(e) =>
                    void setAdvancedSamplers({
                      cfg_scale: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                  className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[11px] text-[var(--rst-muted)]">Seed</span>
                <input
                  type="number"
                  value={advancedSamplers.seed ?? ''}
                  placeholder="Random"
                  onChange={(e) =>
                    void setAdvancedSamplers({
                      seed: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                  className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
                />
              </label>
              <label className="flex cursor-pointer items-center gap-1.5 pt-4 text-[11px]">
                <input
                  type="checkbox"
                  checked={advancedSamplers.logprobs}
                  onChange={(e) => void setAdvancedSamplers({ logprobs: e.target.checked })}
                />
                <span>{zh ? '返回 Token Logprobs' : 'Request Logprobs'}</span>
              </label>
            </div>

            <label className="block space-y-0.5">
              <span className="text-[11px] text-[var(--rst-muted)]">
                {zh ? 'Stop Strings（每行一个停止词）' : 'Stop Strings (one per line)'}
              </span>
              <textarea
                rows={2}
                value={advancedSamplers.stop_strings}
                onChange={(e) => void setAdvancedSamplers({ stop_strings: e.target.value })}
                className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 p-1.5 font-mono text-[11px]"
              />
            </label>

            <label className="block space-y-0.5">
              <span className="text-[11px] text-[var(--rst-muted)]">
                Logit Bias JSON ({'{"token_id": -5}'})
              </span>
              <input
                value={advancedSamplers.logit_bias_json}
                onChange={(e) => void setAdvancedSamplers({ logit_bias_json: e.target.value })}
                placeholder='{"50256": -100}'
                className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1 font-mono text-[11px]"
              />
            </label>

            <label className="block space-y-0.5">
              <span className="text-[11px] text-[var(--rst-muted)]">
                Tool Calling Definitions JSON (OpenAI `tools` Array)
              </span>
              <textarea
                rows={2}
                value={advancedSamplers.tools_json}
                onChange={(e) => void setAdvancedSamplers({ tools_json: e.target.value })}
                placeholder='[{"type":"function","function":{"name":"roll_dice","parameters":{"type":"object"}}}]'
                className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 p-1.5 font-mono text-[11px]"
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

      {/* Prompt Manager List (with full inline viewer & editor) */}
      {loaded && (
        <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-semibold text-[var(--SmartThemeBodyColor)]">
                Prompt Manager ({activeOrder.filter((o) => o.enabled).length}/{activeOrder.length})
              </span>
              <span className="ml-2 text-[10px] text-[var(--rst-muted)]">
                {zh ? '点击任意条目即可查看/编辑正文，改完点「保存修改」' : 'Click any item to inspect or edit'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleAddPromptEntry}
                className={[
                  'inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium transition',
                  draftNewPrompt
                    ? 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] text-[var(--SmartThemeBodyColor)]'
                    : 'border-[var(--rst-accent)]/60 bg-[var(--rst-accent-soft)] text-[var(--rst-accent)] hover:brightness-110',
                ].join(' ')}
              >
                {draftNewPrompt ? <X className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                {draftNewPrompt ? (zh ? '收起新建' : 'Cancel New') : zh ? '新增条目' : 'Add Prompt'}
              </button>
              {dirty && (
                <button
                  type="button"
                  onClick={() => void handleSavePreset()}
                  className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-2.5 py-1 text-[11px] font-semibold text-white hover:brightness-110"
                >
                  <Save className="h-3 w-3" />
                  {zh ? '保存修改' : 'Save'}
                </button>
              )}
            </div>
          </div>

          {/* Inline New Prompt Entry Composer — opens immediately under the button! */}
          {draftNewPrompt && (
            <div className="space-y-2.5 rounded-lg border-2 border-[var(--rst-accent)] bg-[var(--rst-bar-bg)] p-3 text-[11px] shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--rst-accent)]">
                  {zh ? '✨ 新建提示词条目' : '✨ New Prompt Entry'}
                </span>
                <button
                  type="button"
                  onClick={() => setDraftNewPrompt(null)}
                  className="rounded p-0.5 text-[var(--rst-muted)] hover:text-[var(--SmartThemeBodyColor)]"
                  title={zh ? '取消' : 'Cancel'}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="block space-y-0.5">
                  <span className="text-[10px] text-[var(--rst-muted)]">
                    {zh ? '条目名称' : 'Entry Name'}
                  </span>
                  <input
                    ref={newPromptNameRef}
                    value={draftNewPrompt.name}
                    onChange={(e) =>
                      setDraftNewPrompt({ ...draftNewPrompt, name: e.target.value })
                    }
                    placeholder={zh ? '例如：角色自主博弈与多样化抉择' : 'e.g. Character Agency Rules'}
                    className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1.5 text-[11px] text-[var(--SmartThemeBodyColor)] focus:border-[var(--rst-accent)] focus:outline-none"
                  />
                </label>

                <label className="block space-y-0.5">
                  <span className="text-[10px] text-[var(--rst-muted)]">
                    {zh ? '角色 (Role)' : 'Role'}
                  </span>
                  <select
                    value={draftNewPrompt.role}
                    onChange={(e) =>
                      setDraftNewPrompt({ ...draftNewPrompt, role: e.target.value })
                    }
                    className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1.5 text-[11px] text-[var(--SmartThemeBodyColor)] focus:border-[var(--rst-accent)] focus:outline-none"
                  >
                    <option value="system">System</option>
                    <option value="user">User</option>
                    <option value="assistant">Assistant</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <label className="block space-y-0.5">
                  <span className="text-[10px] text-[var(--rst-muted)]">
                    {zh ? '注入位置' : 'Position'}
                  </span>
                  <select
                    value={draftNewPrompt.injection_position}
                    onChange={(e) =>
                      setDraftNewPrompt({
                        ...draftNewPrompt,
                        injection_position: Number(e.target.value),
                      })
                    }
                    className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1 text-[11px] text-[var(--SmartThemeBodyColor)] focus:border-[var(--rst-accent)] focus:outline-none"
                  >
                    <option value={1}>{zh ? '聊天深度 (1 · @D)' : 'In-Chat (1)'}</option>
                    <option value={0}>{zh ? '相对顺序 (0)' : 'Relative (0)'}</option>
                  </select>
                </label>

                <label className="block space-y-0.5">
                  <span className="text-[10px] text-[var(--rst-muted)]">
                    {zh ? '深度 (@D)' : 'Depth'}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    disabled={draftNewPrompt.injection_position !== 1}
                    value={draftNewPrompt.injection_depth}
                    onChange={(e) =>
                      setDraftNewPrompt({
                        ...draftNewPrompt,
                        injection_depth: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1 font-mono text-[11px] text-[var(--SmartThemeBodyColor)] disabled:opacity-40"
                  />
                </label>

                <label className="block space-y-0.5">
                  <span className="text-[10px] text-[var(--rst-muted)]">
                    {zh ? '权重 (Order)' : 'Order'}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={9999}
                    disabled={draftNewPrompt.injection_position !== 1}
                    value={draftNewPrompt.injection_order}
                    onChange={(e) =>
                      setDraftNewPrompt({
                        ...draftNewPrompt,
                        injection_order: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1 font-mono text-[11px] text-[var(--SmartThemeBodyColor)] disabled:opacity-40"
                  />
                </label>

                <label className="block space-y-0.5">
                  <span className="text-[10px] text-[var(--rst-muted)]">
                    {zh ? '插入列表位置' : 'Insert At'}
                  </span>
                  <select
                    value={draftNewPrompt.placement}
                    onChange={(e) =>
                      setDraftNewPrompt({
                        ...draftNewPrompt,
                        placement: e.target.value === 'top' ? 'top' : 'bottom',
                      })
                    }
                    className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1 text-[11px] text-[var(--SmartThemeBodyColor)] focus:border-[var(--rst-accent)] focus:outline-none"
                  >
                    <option value="bottom">{zh ? '列表末尾' : 'Bottom'}</option>
                    <option value="top">{zh ? '列表顶部' : 'Top'}</option>
                  </select>
                </label>
              </div>

              <label className="block space-y-1">
                <div className="flex items-center justify-between text-[10px] text-[var(--rst-muted)]">
                  <span>{zh ? '提示词正文 (Content)' : 'Prompt Content'}</span>
                  <span className="font-mono">
                    {draftNewPrompt.content.length} {zh ? '字' : 'chars'}
                  </span>
                </div>
                <textarea
                  rows={5}
                  value={draftNewPrompt.content}
                  onChange={(e) =>
                    setDraftNewPrompt({ ...draftNewPrompt, content: e.target.value })
                  }
                  placeholder={zh ? '在此输入或粘贴新增条目的提示词内容…' : 'Enter prompt content…'}
                  className="w-full rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] p-2 font-mono text-[11px] leading-relaxed text-[var(--SmartThemeBodyColor)] focus:border-[var(--rst-accent)] focus:outline-none"
                />
              </label>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={savingNewPrompt}
                  onClick={() => setDraftNewPrompt(null)}
                  className="rounded border border-[var(--SmartThemeBorderColor)] px-2.5 py-1 text-[11px] text-[var(--SmartThemeBodyColor)] hover:bg-[var(--rst-card-bg)]"
                >
                  {zh ? '取消' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={savingNewPrompt}
                  onClick={() => void handleCommitNewPrompt(false)}
                  className="rounded border border-[var(--rst-accent)]/60 bg-[var(--rst-accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--rst-accent)] hover:brightness-110"
                >
                  {zh ? '仅加入列表' : 'Add to List'}
                </button>
                <button
                  type="button"
                  disabled={savingNewPrompt}
                  onClick={() => void handleCommitNewPrompt(true)}
                  className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-3 py-1 text-[11px] font-semibold text-white hover:brightness-110 disabled:opacity-50"
                >
                  {savingNewPrompt ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Check className="h-3 w-3" />
                  )}
                  {zh ? '确认添加并保存' : 'Add & Save'}
                </button>
              </div>
            </div>
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--rst-muted)]" />
            <input
              value={promptSearch}
              onChange={(e) => setPromptSearch(e.target.value)}
              placeholder={
                zh
                  ? '搜索条目名称或提示词正文（如：用户偏好 / 用户行为）…'
                  : 'Search prompt name or content…'
              }
              className="w-full rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] py-1.5 pl-8 pr-7 text-[11px] text-[var(--SmartThemeBodyColor)] focus:border-[var(--rst-accent)] focus:outline-none"
            />
            {promptSearch && (
              <button
                type="button"
                onClick={() => setPromptSearch('')}
                className="absolute right-2 top-1.5 rounded p-0.5 text-[var(--rst-muted)] hover:text-[var(--SmartThemeBodyColor)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="max-h-[34rem] space-y-1.5 overflow-y-auto pr-1">
            {visibleOrderItems.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[var(--SmartThemeBorderColor)] p-4 text-center text-[11px] text-[var(--rst-muted)]">
                {zh ? '没有匹配的提示词条目。' : 'No matching prompt entries.'}
              </div>
            ) : (
              visibleOrderItems.map(({ entry, idx, item }) => {
                const label = item?.name || entry.identifier;
                const isMarker = Boolean(item?.marker);
                const isExpanded = expandedPromptId === entry.identifier;
                const rawContent = item?.content ?? '';
                const charLen = rawContent.trim().length;
                const isInChat = item?.injection_position === 1;
                const roleLabel = (item?.role || 'system').toUpperCase();

                return (
                  <div
                    key={`${entry.identifier}-${idx}`}
                    ref={(el) => {
                      promptCardRefs.current[entry.identifier] = el;
                    }}
                    className={[
                      'rounded-lg border transition',
                      isExpanded
                        ? 'border-[var(--rst-accent)] bg-[var(--rst-bar-bg)]'
                        : 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)]',
                    ].join(' ')}
                  >
                    <div className="flex items-center justify-between gap-2 px-2 py-1.5">
                      <div className="flex min-w-0 flex-1 items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={entry.enabled}
                          onChange={() =>
                            mutateOrder((arr) =>
                              arr.map((it, i) => (i === idx ? { ...it, enabled: !it.enabled } : it)),
                            )
                          }
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedPromptId((cur) =>
                              cur === entry.identifier ? null : entry.identifier,
                            )
                          }
                          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                        >
                          {isExpanded ? (
                            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--rst-accent)]" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--rst-muted)]" />
                          )}
                          <span
                            className={[
                              'truncate text-[11px] font-medium',
                              entry.enabled
                                ? 'text-[var(--SmartThemeBodyColor)]'
                                : 'text-[var(--rst-muted)] line-through',
                            ].join(' ')}
                          >
                            {label}
                          </span>
                        </button>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        {isMarker ? (
                          <span className="rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-1.5 py-0.2 text-[10px] text-[var(--rst-muted)]">
                            {zh ? '占位符' : 'Marker'}
                          </span>
                        ) : (
                          <>
                            {isInChat && (
                              <span className="rounded border border-[var(--rst-accent)]/40 bg-[var(--rst-accent-soft)] px-1 py-0.2 font-mono text-[10px] text-[var(--rst-accent)]">
                                @D{item?.injection_depth ?? 4}
                              </span>
                            )}
                            <span className="rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-1.5 py-0.2 font-mono text-[10px] text-[var(--rst-muted)]">
                              {charLen > 0 ? `${charLen}${zh ? '字' : 'c'}` : zh ? '空/分组' : 'empty'}
                            </span>
                          </>
                        )}

                        <button
                          type="button"
                          title={zh ? '查看 / 编辑内容' : 'Inspect / Edit'}
                          onClick={() =>
                            setExpandedPromptId((cur) =>
                              cur === entry.identifier ? null : entry.identifier,
                            )
                          }
                          className={[
                            'rounded p-1 transition',
                            isExpanded
                              ? 'bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
                              : 'text-[var(--rst-muted)] hover:bg-[var(--rst-card-bg)] hover:text-[var(--SmartThemeBodyColor)]',
                          ].join(' ')}
                        >
                          <Edit3 className="h-3 w-3" />
                        </button>

                        <button
                          type="button"
                          disabled={idx === 0}
                          title={zh ? '上移' : 'Move Up'}
                          onClick={() =>
                            mutateOrder((arr) => {
                              if (idx <= 0) return arr;
                              const copy = [...arr];
                              [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
                              return copy;
                            })
                          }
                          className="rounded p-0.5 text-[var(--rst-muted)] hover:bg-[var(--rst-card-bg)] disabled:opacity-30"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === activeOrder.length - 1}
                          title={zh ? '下移' : 'Move Down'}
                          onClick={() =>
                            mutateOrder((arr) => {
                              if (idx >= arr.length - 1) return arr;
                              const copy = [...arr];
                              [copy[idx], copy[idx + 1]] = [copy[idx + 1], copy[idx]];
                              return copy;
                            })
                          }
                          className="rounded p-0.5 text-[var(--rst-muted)] hover:bg-[var(--rst-card-bg)] disabled:opacity-30"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    {/* Expanded Prompt Viewer / Editor */}
                    {isExpanded && (
                      <div className="space-y-2 border-t border-[var(--SmartThemeBorderColor)] p-2.5 text-[11px]">
                        {isMarker ? (
                          <div className="space-y-1 text-[var(--rst-muted)]">
                            <div className="font-mono text-[10px]">
                              identifier: <code>{entry.identifier}</code>
                            </div>
                            <p className="leading-relaxed text-[var(--SmartThemeBodyColor)]">
                              {MARKER_HINTS_ZH[entry.identifier] ||
                                (zh
                                  ? '这是预设的内置动态占位符，实际发送时会自动替换为对应的系统/角色/历史内容。'
                                  : 'Built-in dynamic prompt marker populated automatically during assembly.')}
                            </p>
                          </div>
                        ) : (
                          <>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono text-[10px] text-[var(--rst-muted)]">
                                ID: {entry.identifier} · {roleLabel}
                              </span>
                              <div className="flex items-center gap-1.5">
                                {rawContent && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        await navigator.clipboard.writeText(rawContent);
                                        showToast(zh ? '已复制该条目正文' : 'Copied prompt content', 'success');
                                      } catch {
                                        showToast(zh ? '复制失败' : 'Copy failed', 'error');
                                      }
                                    }}
                                    className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2 py-0.5 text-[10px] hover:border-[var(--rst-accent)]"
                                  >
                                    <Copy className="h-3 w-3" />
                                    {zh ? '复制' : 'Copy'}
                                  </button>
                                )}
                                {!item?.system_prompt && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeletePromptEntry(entry.identifier)}
                                    className="inline-flex items-center gap-1 rounded border border-red-500/35 bg-red-500/10 px-2 py-0.5 text-[10px] text-red-500 hover:bg-red-500/20"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                    {zh ? '删除条目' : 'Delete'}
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              <label className="block space-y-0.5">
                                <span className="text-[10px] text-[var(--rst-muted)]">
                                  {zh ? '条目名称' : 'Name'}
                                </span>
                                <input
                                  value={item?.name ?? ''}
                                  onChange={(e) =>
                                    updatePromptItem(entry.identifier, { name: e.target.value })
                                  }
                                  className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1 text-[11px] text-[var(--SmartThemeBodyColor)] focus:border-[var(--rst-accent)] focus:outline-none"
                                />
                              </label>

                              <label className="block space-y-0.5">
                                <span className="text-[10px] text-[var(--rst-muted)]">
                                  {zh ? '角色 (Role)' : 'Role'}
                                </span>
                                <select
                                  value={item?.role ?? 'system'}
                                  onChange={(e) =>
                                    updatePromptItem(entry.identifier, { role: e.target.value })
                                  }
                                  className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1 text-[11px] text-[var(--SmartThemeBodyColor)] focus:border-[var(--rst-accent)] focus:outline-none"
                                >
                                  <option value="system">System</option>
                                  <option value="user">User</option>
                                  <option value="assistant">Assistant</option>
                                </select>
                              </label>
                            </div>

                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                              <label className="block space-y-0.5 sm:col-span-1">
                                <span className="text-[10px] text-[var(--rst-muted)]">
                                  {zh ? '注入位置' : 'Position'}
                                </span>
                                <select
                                  value={item?.injection_position ?? 0}
                                  onChange={(e) =>
                                    updatePromptItem(entry.identifier, {
                                      injection_position: Number(e.target.value),
                                    })
                                  }
                                  className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1 text-[11px] text-[var(--SmartThemeBodyColor)] focus:border-[var(--rst-accent)] focus:outline-none"
                                >
                                  <option value={0}>{zh ? '相对顺序 (0)' : 'Relative (0)'}</option>
                                  <option value={1}>{zh ? '聊天深度 (1 · @D)' : 'In-Chat (1)'}</option>
                                </select>
                              </label>

                              <label className="block space-y-0.5">
                                <span className="text-[10px] text-[var(--rst-muted)]">
                                  {zh ? '深度 (@D)' : 'Depth'}
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  max={999}
                                  disabled={!isInChat}
                                  value={item?.injection_depth ?? 4}
                                  onChange={(e) =>
                                    updatePromptItem(entry.identifier, {
                                      injection_depth: Math.max(0, Number(e.target.value) || 0),
                                    })
                                  }
                                  className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1 font-mono text-[11px] text-[var(--SmartThemeBodyColor)] disabled:opacity-40"
                                />
                              </label>

                              <label className="block space-y-0.5">
                                <span className="text-[10px] text-[var(--rst-muted)]">
                                  {zh ? '排序权重 (Order)' : 'Order'}
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  max={9999}
                                  disabled={!isInChat}
                                  value={item?.injection_order ?? 100}
                                  onChange={(e) =>
                                    updatePromptItem(entry.identifier, {
                                      injection_order: Math.max(0, Number(e.target.value) || 0),
                                    })
                                  }
                                  className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1 font-mono text-[11px] text-[var(--SmartThemeBodyColor)] disabled:opacity-40"
                                />
                              </label>
                            </div>

                            <label className="block space-y-1">
                              <div className="flex items-center justify-between text-[10px] text-[var(--rst-muted)]">
                                <span>{zh ? '提示词正文 (Content)' : 'Prompt Content'}</span>
                                <span className="font-mono">
                                  {rawContent.length} {zh ? '字' : 'chars'}
                                </span>
                              </div>
                              <textarea
                                rows={Math.min(14, Math.max(4, rawContent.split('\n').length + 1))}
                                value={rawContent}
                                onChange={(e) =>
                                  updatePromptItem(entry.identifier, { content: e.target.value })
                                }
                                placeholder={
                                  zh
                                    ? '该条目当前无正文（可能是分组标题分隔条），可在此直接输入提示词内容…'
                                    : 'Empty (divider or blank entry). Type prompt content here…'
                                }
                                className="w-full rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] p-2 font-mono text-[11px] leading-relaxed text-[var(--SmartThemeBodyColor)] focus:border-[var(--rst-accent)] focus:outline-none"
                              />
                            </label>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
