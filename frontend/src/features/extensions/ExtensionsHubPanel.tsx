import { useEffect, useRef, useState } from 'react';
import {
  Regex,
  Braces,
  Zap,
  Puzzle,
  Plus,
  Trash2,
  Upload,
  Play,
  Save,
  ShieldCheck,
  BookText,
  Hash,
  Download,
  Sparkles,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Check,
  X,
  Database,
  Languages,
  ImagePlus,
  Smile,
  RefreshCw,
  ArrowUpCircle,
} from 'lucide-react';
import type { TokenizerKind } from '@/api/client';
import { StatusBanner, type InlineFeedback } from '@/components/StatusBanner';
import { VectorsTab } from '@/features/extensions/VectorsTab';
import { TranslateSpeechTab } from '@/features/extensions/TranslateSpeechTab';
import { ImageGalleryTab } from '@/features/extensions/ImageGalleryTab';
import { ExpressionsStatsTab } from '@/features/extensions/ExpressionsStatsTab';
import {
  m2Api,
  type QuickReplySet,
  type RegexScript,
} from '@/api/m2Client';
import {
  m3Api,
  type ChatSummaryData,
  type TokenBreakdown,
} from '@/api/m3Client';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useM3Store } from '@/stores/m3Store';
import { useUiStore } from '@/stores/uiStore';
import {
  attachClassicExtensionMountNodes,
  detachClassicExtensionMountNodes,
} from '@/compat/stShim';

type ExtTab =
  | 'regex'
  | 'variables'
  | 'qr'
  | 'summary'
  | 'tokenizer'
  | 'vectors'
  | 'speech'
  | 'image'
  | 'expressions'
  | 'compat';

const TOKEN_PILL_COLORS = [
  'bg-sky-500/20 text-sky-200 border-sky-400/30',
  'bg-emerald-500/20 text-emerald-200 border-emerald-400/30',
  'bg-amber-500/20 text-amber-200 border-amber-400/30',
  'bg-purple-500/20 text-purple-200 border-purple-400/30',
  'bg-rose-500/20 text-rose-200 border-rose-400/30',
] as const;

export function ExtensionsHubPanel() {
  const locale = useUiStore((s) => s.locale);
  const t = useUiStore((s) => s.locale);
  const zh = locale === 'zh-CN';
  void t;

  const activeChat = useAppStore((s) => s.activeChat);
  const activeCharacter = useAppStore((s) => s.activeCharacter);
  const connection = useAppStore((s) => s.connection);
  const defaultTokenizer = useAppStore((s) => s.tokenizer);

  const regexScripts = useM2Store((s) => s.regexScripts);
  const presetRegexScripts = useM2Store((s) => s.presetRegexScripts);
  const quickReplySets = useM2Store((s) => s.quickReplySets);
  const globalVars = useM2Store((s) => s.globalVars);
  const chatVars = useM2Store((s) => s.chatVars);
  const allowIframeScripts = useM2Store((s) => s.allowIframeScripts);
  const refreshRegex = useM2Store((s) => s.refreshRegex);
  const refreshQuickReplies = useM2Store((s) => s.refreshQuickReplies);
  const refreshGlobalVars = useM2Store((s) => s.refreshGlobalVars);
  const refreshChatVars = useM2Store((s) => s.refreshChatVars);
  const setAllowIframeScripts = useM2Store((s) => s.setAllowIframeScripts);
  const showToast = useM2Store((s) => s.showToast);

  const extensions = useM3Store((s) => s.extensions);
  const extensionLoadStatus = useM3Store((s) => s.extensionLoadStatus);
  const extensionUpdates = useM3Store((s) => s.extensionUpdates);
  const checkingExtensionUpdates = useM3Store((s) => s.checkingExtensionUpdates);
  const updatingExtensionIds = useM3Store((s) => s.updatingExtensionIds);
  const legacyCompatEnabled = useM3Store((s) => s.legacyCompatEnabled);
  const chatSummary = useM3Store((s) => s.chatSummary);
  const refreshExtensions = useM3Store((s) => s.refreshExtensions);
  const checkExtensionUpdates = useM3Store((s) => s.checkExtensionUpdates);
  const updateSingleExtension = useM3Store((s) => s.updateSingleExtension);
  const updateBatchExtensions = useM3Store((s) => s.updateBatchExtensions);
  const refreshChatSummary = useM3Store((s) => s.refreshChatSummary);
  const setLegacyCompatEnabled = useM3Store((s) => s.setLegacyCompatEnabled);

  const [tab, setTab] = useState<ExtTab>('regex');
  const [editingRegex, setEditingRegex] = useState<RegexScript | null>(null);
  const [pendingRegexImport, setPendingRegexImport] = useState<{
    fileName: string;
    scripts: RegexScript[];
  } | null>(null);
  const [regexFeedback, setRegexFeedback] = useState<InlineFeedback | null>(null);
  const [testInput, setTestInput] = useState('');
  const [testOutput, setTestOutput] = useState('');
  const [varScope, setVarScope] = useState<'chat' | 'global'>('chat');
  const [varJsonDraft, setVarJsonDraft] = useState('');
  const [varNotice, setVarNotice] = useState<string | null>(null);
  const [qrSetDraft, setQrSetDraft] = useState<QuickReplySet | null>(null);

  // M3 Summary state
  const [summaryDraft, setSummaryDraft] = useState<ChatSummaryData>(chatSummary);
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [summaryNotice, setSummaryNotice] = useState<string | null>(null);

  // M3 Token Counter state
  const [tokText, setTokText] = useState('');
  const [tokKind, setTokKind] = useState<TokenizerKind>(defaultTokenizer);
  const [tokResult, setTokResult] = useState<TokenBreakdown | null>(null);

  // M3 Extension Manager state
  const [extUrl, setExtUrl] = useState('');
  const [extBranch, setExtBranch] = useState('');
  const [extBusy, setExtBusy] = useState(false);
  const [extNotice, setExtNotice] = useState<string | null>(null);
  const [extUpdateFeedback, setExtUpdateFeedback] = useState<InlineFeedback | null>(null);
  const [updatedPendingReload, setUpdatedPendingReload] = useState<string[]>([]);

  const regexFileRef = useRef<HTMLInputElement>(null);
  const extZipRef = useRef<HTMLInputElement>(null);
  const classicMountSlotRef = useRef<HTMLDivElement>(null);
  const autoCheckedCompatRef = useRef(false);

  const updatableExtIds = extensions
    .filter((ext) => extensionUpdates[ext.id]?.has_update && extensionUpdates[ext.id]?.can_update)
    .map((ext) => ext.id);
  const anyExtUpdating = updatingExtensionIds.length > 0;

  const handleCheckExtensionUpdates = async (silent = false) => {
    if (checkingExtensionUpdates || extensions.length === 0) return;
    if (!silent) {
      setExtUpdateFeedback(null);
    }
    try {
      const results = await checkExtensionUpdates();
      const avail = results.filter((r) => r.has_update && r.can_update);
      const errCount = results.filter((r) => r.status === 'error').length;
      if (avail.length > 0) {
        const msg = zh
          ? `检测到 ${avail.length} 个扩展有新版本可更新（可单独点“更新”或点“全部更新”）`
          : `${avail.length} extension update(s) available`;
        setExtUpdateFeedback({ kind: 'info', text: msg });
        if (!silent) showToast(msg, 'info');
      } else if (!silent && errCount > 0) {
        const msg = zh
          ? `检测完成：暂无更新（${errCount} 个扩展因网络原因检测失败）`
          : `Checked: no updates (${errCount} failed to reach remote)`;
        setExtUpdateFeedback({ kind: 'error', text: msg });
        showToast(msg, 'error');
      } else if (!silent) {
        const msg = zh ? '检测完成：所有已安装扩展均已是最新版本' : 'All extensions are up to date';
        setExtUpdateFeedback({ kind: 'success', text: msg });
        showToast(msg, 'success');
      }
    } catch (err) {
      if (!silent) {
        const msg = err instanceof Error ? err.message : String(err);
        setExtUpdateFeedback({
          kind: 'error',
          text: zh ? `检测更新失败：${msg}` : `Check failed: ${msg}`,
        });
        showToast(msg, 'error');
      }
    }
  };

  useEffect(() => {
    if (tab !== 'compat') {
      autoCheckedCompatRef.current = false;
      return;
    }
    if (extensions.length > 0 && !autoCheckedCompatRef.current) {
      autoCheckedCompatRef.current = true;
      void handleCheckExtensionUpdates(true);
    }
  }, [tab, extensions.length]);

  const handleUpdateOneExtension = async (id: string, displayName: string) => {
    setExtUpdateFeedback(null);
    try {
      const updated = await updateSingleExtension(id);
      setUpdatedPendingReload((prev) => (prev.includes(displayName) ? prev : [...prev, displayName]));
      const msg = zh
        ? `已更新「${displayName}」${updated.version ? `至 v${updated.version}` : ''}，请点击下方「立即刷新界面」加载新版脚本`
        : `Updated "${displayName}"${updated.version ? ` to v${updated.version}` : ''}. Reload the page to activate the new script.`;
      setExtUpdateFeedback({ kind: 'success', text: msg });
      showToast(msg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setExtUpdateFeedback({ kind: 'error', text: zh ? `更新「${displayName}」失败：${msg}` : `Update failed: ${msg}` });
      showToast(msg, 'error');
    }
  };

  const handleUpdateAllExtensions = async () => {
    if (anyExtUpdating || updatableExtIds.length === 0) return;
    setExtUpdateFeedback(null);
    try {
      const res = await updateBatchExtensions(updatableExtIds);
      const okCount = res.updated.length;
      const failCount = res.failed.length;
      if (okCount > 0) {
        const names = res.updated.map((u) => u.display_name || u.id);
        setUpdatedPendingReload((prev) => Array.from(new Set([...prev, ...names])));
      }
      if (failCount === 0) {
        const msg = zh
          ? `群体更新完成：已成功更新 ${okCount} 个扩展，请点击下方「立即刷新界面」加载新版脚本`
          : `Batch updated ${okCount} extension(s). Reload the page to activate new scripts.`;
        setExtUpdateFeedback({ kind: 'success', text: msg });
        showToast(msg, 'success');
      } else {
        const errNames = res.failed.map((f) => `${f.id}: ${f.error}`).join('；');
        const msg = zh
          ? `群体更新完成：成功 ${okCount} 个，失败 ${failCount} 个（${errNames}）`
          : `Updated ${okCount}, failed ${failCount}`;
        setExtUpdateFeedback({ kind: 'error', text: msg });
        showToast(msg, 'error');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setExtUpdateFeedback({ kind: 'error', text: zh ? `群体更新失败：${msg}` : `Batch update failed: ${msg}` });
      showToast(msg, 'error');
    }
  };

  useEffect(() => {
    setSummaryDraft(chatSummary);
  }, [chatSummary]);

  useEffect(() => {
    attachClassicExtensionMountNodes(classicMountSlotRef.current);
    return () => {
      detachClassicExtensionMountNodes();
    };
  }, []);

  const cardRegexScripts: RegexScript[] = Array.isArray(
    (activeCharacter?.card.data.extensions as { regex_scripts?: RegexScript[] } | undefined)
      ?.regex_scripts,
  )
    ? ((activeCharacter?.card.data.extensions as { regex_scripts: RegexScript[] }).regex_scripts)
    : [];

  const createNewRegex = () => {
    setEditingRegex({
      id: '',
      scriptName: zh ? '新正则脚本' : 'New Regex Script',
      findRegex: '/pattern/g',
      replaceString: '',
      trimStrings: [],
      placement: [2],
      disabled: false,
      markdownOnly: true,
      promptOnly: false,
      runOnEdit: true,
      substituteRegex: 0,
      minDepth: null,
      maxDepth: null,
    });
    setTestOutput('');
  };

  const handleSelectRegexFile = async (file: File | undefined) => {
    if (!file) return;
    setRegexFeedback(null);
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw) as unknown;
      const list = Array.isArray(parsed) ? parsed : [parsed];
      const valid = list.filter(
        (it): it is RegexScript => Boolean(it && typeof it === 'object' && 'findRegex' in it),
      );
      if (valid.length === 0) {
        throw new Error(
          zh ? '未检测到有效的正则脚本字段（findRegex）' : 'No valid regex scripts found',
        );
      }
      setPendingRegexImport({ fileName: file.name, scripts: valid });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setRegexFeedback({ kind: 'error', text: zh ? `解析失败：${msg}` : `Parse failed: ${msg}` });
      showToast(zh ? `正则解析失败：${msg}` : `Regex parse failed: ${msg}`, 'error');
    }
  };

  const handleConfirmRegexImport = async () => {
    if (!pendingRegexImport) return;
    try {
      for (const item of pendingRegexImport.scripts) {
        await m2Api.createRegex(item, 'global');
      }
      await refreshRegex();
      const count = pendingRegexImport.scripts.length;
      setPendingRegexImport(null);
      const msg = zh ? `成功导入 ${count} 条全局正则脚本` : `Imported ${count} global regex script(s)`;
      setRegexFeedback({ kind: 'success', text: msg });
      showToast(msg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setRegexFeedback({ kind: 'error', text: msg });
      showToast(msg, 'error');
    }
  };

  const openVarsTab = (scope: 'chat' | 'global') => {
    setVarScope(scope);
    const data = scope === 'global' ? globalVars : chatVars;
    setVarJsonDraft(JSON.stringify(data, null, 2));
    setVarNotice(null);
  };

  const saveVarsJson = async () => {
    try {
      const parsed = JSON.parse(varJsonDraft || '{}') as Record<string, unknown>;
      if (varScope === 'global') {
        await m2Api.putGlobalVars(parsed);
        await refreshGlobalVars();
      } else if (activeChat) {
        await m2Api.putChatVars(activeChat.id, parsed);
        await refreshChatVars(activeChat.id);
      }
      setVarNotice(zh ? '变量已保存' : 'Variables saved');
      showToast(zh ? '变量 JSON 已保存' : 'Variables saved', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setVarNotice(msg);
      showToast(msg, 'error');
    }
  };

  return (
    <div className="space-y-3 text-xs">
      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1 border-b border-[var(--SmartThemeBorderColor)] pb-2">
        {(
          [
            ['regex', Regex, zh ? '正则' : 'Regex'],
            ['variables', Braces, zh ? '变量' : 'Vars'],
            ['qr', Zap, zh ? '快捷回复' : 'QR'],
            ['summary', BookText, zh ? '总结' : 'Summary'],
            ['tokenizer', Hash, zh ? '分词器' : 'Tokens'],
            ['vectors', Database, zh ? '向量RAG' : 'RAG'],
            ['speech', Languages, zh ? '翻译/语音' : 'Voice'],
            ['image', ImagePlus, zh ? '生图/图库' : 'Image'],
            ['expressions', Smile, zh ? '表情/统计' : 'Stats'],
            ['compat', Puzzle, zh ? '插件/兼容' : 'Compat'],
          ] as const
        ).map(([id, Icon, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setTab(id);
              if (id === 'variables') openVarsTab(activeChat ? 'chat' : 'global');
            }}
            className={[
              'inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 font-medium transition',
              tab === id
                ? 'bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
                : 'text-[var(--rst-muted)] hover:bg-white/5 hover:text-[var(--SmartThemeBodyColor)]',
            ].join(' ')}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: REGEX */}
      {tab === 'regex' && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={createNewRegex}
              className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-2.5 py-1.5 font-medium text-slate-950"
            >
              <Plus className="h-3.5 w-3.5" /> {zh ? '新建全局正则' : 'New Global Regex'}
            </button>
            <button
              type="button"
              onClick={() => regexFileRef.current?.click()}
              className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-white/5 px-2.5 py-1.5 hover:bg-white/10"
            >
              <Upload className="h-3.5 w-3.5" /> {zh ? '导入正则 JSON' : 'Import JSON'}
            </button>
            <input
              ref={regexFileRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                void handleSelectRegexFile(file);
              }}
            />
          </div>

          {pendingRegexImport && (
            <div className="space-y-2 rounded-lg border border-[var(--rst-accent)] bg-[var(--rst-accent-soft)] p-3">
              <div className="font-semibold text-[var(--SmartThemeBodyColor)]">
                {zh ? '待导入正则：' : 'Ready to import: '}
                {pendingRegexImport.fileName}
              </div>
              <div className="text-[11px] text-[var(--SmartThemeEmColor)]">
                {zh
                  ? `检测到 ${pendingRegexImport.scripts.length} 条正则规则`
                  : `Detected ${pendingRegexImport.scripts.length} regex rule(s)`}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingRegexImport(null)}
                  className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2.5 py-1"
                >
                  <X className="h-3.5 w-3.5" /> {zh ? '取消' : 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmRegexImport()}
                  className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-3 py-1 font-semibold text-slate-950"
                >
                  <Check className="h-3.5 w-3.5" /> {zh ? '确认导入' : 'Confirm Import'}
                </button>
              </div>
            </div>
          )}

          <StatusBanner feedback={regexFeedback} onDismiss={() => setRegexFeedback(null)} />

          {editingRegex && (
            <div className="space-y-2 rounded-lg border border-[var(--rst-accent)]/50 bg-black/30 p-3">
              <input
                value={editingRegex.scriptName}
                onChange={(e) => setEditingRegex({ ...editingRegex, scriptName: e.target.value })}
                placeholder={zh ? '脚本名称' : 'Script Name'}
                className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1 font-medium"
              />
              <input
                value={editingRegex.findRegex}
                onChange={(e) => setEditingRegex({ ...editingRegex, findRegex: e.target.value })}
                placeholder="/pattern/gms"
                className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1 font-mono"
              />
              <textarea
                rows={3}
                value={editingRegex.replaceString}
                onChange={(e) =>
                  setEditingRegex({ ...editingRegex, replaceString: e.target.value })
                }
                placeholder={zh ? '替换为（支持 $1 / {{match}} / HTML 状态栏）' : 'Replace with…'}
                className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 p-2 font-mono"
              />

              <div className="flex flex-wrap gap-3 text-[11px]">
                <label className="inline-flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={editingRegex.markdownOnly}
                    onChange={(e) =>
                      setEditingRegex({ ...editingRegex, markdownOnly: e.target.checked })
                    }
                  />
                  {zh ? '影响显示 (Display)' : 'Display Only'}
                </label>
                <label className="inline-flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={editingRegex.promptOnly}
                    onChange={(e) =>
                      setEditingRegex({ ...editingRegex, promptOnly: e.target.checked })
                    }
                  />
                  {zh ? '影响发给AI (Prompt)' : 'Prompt Only'}
                </label>
                <label className="inline-flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={editingRegex.placement.includes(1)}
                    onChange={(e) => {
                      const next = e.target.checked
                        ? [...new Set([...editingRegex.placement, 1])]
                        : editingRegex.placement.filter((x) => x !== 1);
                      setEditingRegex({ ...editingRegex, placement: next });
                    }}
                  />
                  {zh ? '用户输入' : 'User'}
                </label>
                <label className="inline-flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={editingRegex.placement.includes(2)}
                    onChange={(e) => {
                      const next = e.target.checked
                        ? [...new Set([...editingRegex.placement, 2])]
                        : editingRegex.placement.filter((x) => x !== 2);
                      setEditingRegex({ ...editingRegex, placement: next });
                    }}
                  />
                  {zh ? 'AI 输出' : 'AI Output'}
                </label>
              </div>

              {/* Live Rust fancy-regex tester */}
              <div className="space-y-1 border-t border-white/10 pt-2">
                <div className="flex items-center justify-between text-[11px] text-[var(--rst-muted)]">
                  <span>{zh ? '实时测试（Rust fancy-regex）' : 'Live Regex Tester'}</span>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await m2Api.testRegex(editingRegex, testInput);
                      setTestOutput(res.output);
                    }}
                    className="inline-flex items-center gap-1 text-[var(--rst-accent)] hover:underline"
                  >
                    <Play className="h-3 w-3" /> {zh ? '运行测试' : 'Run Test'}
                  </button>
                </div>
                <input
                  value={testInput}
                  onChange={(e) => setTestInput(e.target.value)}
                  placeholder={zh ? '输入测试文本…' : 'Sample text…'}
                  className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1 font-mono text-[11px]"
                />
                {testOutput && (
                  <pre className="whitespace-pre-wrap rounded bg-black/40 p-2 font-mono text-[11px] text-emerald-300">
                    {testOutput}
                  </pre>
                )}
              </div>

              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setEditingRegex(null)}
                  className="rounded border border-[var(--SmartThemeBorderColor)] px-2.5 py-1"
                >
                  {zh ? '取消' : 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (editingRegex.id) {
                      await m2Api.updateRegex(editingRegex.id, editingRegex, 'global');
                    } else {
                      await m2Api.createRegex(editingRegex, 'global');
                    }
                    await refreshRegex();
                    setEditingRegex(null);
                  }}
                  className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-3 py-1 font-medium text-slate-950"
                >
                  <Save className="h-3.5 w-3.5" /> {zh ? '保存' : 'Save'}
                </button>
              </div>
            </div>
          )}

          {/* Global scripts list */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-[var(--rst-muted)]">
              {zh ? `全局正则 (${regexScripts.length})` : `Global Regex (${regexScripts.length})`}
            </div>
            {regexScripts.map((r) => (
              <div
                key={r.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 px-2.5 py-2"
              >
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={!r.script.disabled}
                    onChange={async () => {
                      await m2Api.updateRegex(
                        r.id,
                        { ...r.script, disabled: !r.script.disabled },
                        r.scope,
                      );
                      await refreshRegex();
                    }}
                  />
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[var(--SmartThemeBodyColor)]">
                      {r.name}
                    </div>
                    <div className="truncate font-mono text-[10px] text-[var(--rst-muted)]">
                      {r.script.findRegex}
                    </div>
                  </div>
                </label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setEditingRegex(r.script)}
                    className="rounded px-2 py-0.5 hover:bg-white/10"
                  >
                    {zh ? '编辑' : 'Edit'}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await m2Api.deleteRegex(r.id);
                      await refreshRegex();
                    }}
                    className="rounded p-1 text-[var(--rst-muted)] hover:bg-red-500/20 hover:text-red-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Auto-loaded Preset & Card Scoped Regex summary */}
          {(presetRegexScripts.length > 0 || cardRegexScripts.length > 0) && (
            <div className="rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-2.5 text-[11px] text-[var(--SmartThemeEmColor)]">
              <div className="font-semibold text-[var(--SmartThemeBodyColor)]">
                {zh ? '已自动加载的内嵌正则（无损只读预览）' : 'Auto-Loaded Embedded Regex'}
              </div>
              <div className="mt-1">
                {zh ? '当前预设内嵌：' : 'Preset embedded: '}
                <strong>{presetRegexScripts.length}</strong> ·{' '}
                {zh ? '当前角色卡内嵌：' : 'Card embedded: '}
                <strong>{cardRegexScripts.length}</strong>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: VARIABLES */}
      {tab === 'variables' && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => openVarsTab('chat')}
                disabled={!activeChat}
                className={[
                  'rounded border px-2.5 py-1',
                  varScope === 'chat'
                    ? 'border-[var(--rst-accent)] bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
                    : 'border-[var(--SmartThemeBorderColor)] bg-white/5 disabled:opacity-40',
                ].join(' ')}
              >
                {zh ? '当前聊天局部变量' : 'Chat Local Vars'}
              </button>
              <button
                type="button"
                onClick={() => openVarsTab('global')}
                className={[
                  'rounded border px-2.5 py-1',
                  varScope === 'global'
                    ? 'border-[var(--rst-accent)] bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
                    : 'border-[var(--SmartThemeBorderColor)] bg-white/5',
                ].join(' ')}
              >
                {zh ? '全局变量' : 'Global Vars'}
              </button>
            </div>
            <button
              type="button"
              onClick={() => void saveVarsJson()}
              className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-3 py-1 font-medium text-slate-950"
            >
              <Save className="h-3.5 w-3.5" /> {zh ? '保存 JSON' : 'Save JSON'}
            </button>
          </div>
          <p className="text-[11px] text-[var(--rst-muted)]">
            {zh
              ? '支持嵌套对象与点路径访问，例如 {{getvar::player.hp}}、/setvar key=player.hp 100 或酒馆助手 TavernHelper.getVariables()。'
              : 'Supports nested dot-paths via {{getvar::player.hp}}, /setvar, and TavernHelper.getVariables().'}
          </p>
          <textarea
            rows={12}
            value={varJsonDraft}
            onChange={(e) => setVarJsonDraft(e.target.value)}
            className="w-full rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/35 p-2.5 font-mono text-[11px]"
          />
          {varNotice && <div className="text-[11px] text-[var(--rst-accent)]">{varNotice}</div>}
        </div>
      )}

      {/* TAB 3: QUICK REPLIES */}
      {tab === 'qr' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[var(--rst-muted)]">
              {zh ? '启用的快捷回复按钮会自动显示在底部 #qr--bar' : 'Enabled sets appear in #qr--bar'}
            </span>
            <button
              type="button"
              onClick={() =>
                setQrSetDraft({
                  id: '',
                  name: zh ? '常用快捷指令' : 'My Quick Replies',
                  scope: 'global',
                  enabled: true,
                  items: [
                    {
                      id: crypto.randomUUID(),
                      label: zh ? '状态总结' : 'Status',
                      message: '/echo 已触发快捷回复！',
                      title: '',
                      execute_on_startup: false,
                    },
                  ],
                })
              }
              className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-2.5 py-1 font-medium text-slate-950"
            >
              <Plus className="h-3.5 w-3.5" /> {zh ? '新建集合' : 'New Set'}
            </button>
          </div>

          {qrSetDraft && (
            <div className="space-y-2 rounded-lg border border-[var(--rst-accent)]/50 bg-black/30 p-3">
              <input
                value={qrSetDraft.name}
                onChange={(e) => setQrSetDraft({ ...qrSetDraft, name: e.target.value })}
                className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1 font-medium"
              />
              {qrSetDraft.items.map((item, idx) => (
                <div key={item.id} className="grid grid-cols-12 gap-1.5">
                  <input
                    value={item.label}
                    onChange={(e) => {
                      const items = [...qrSetDraft.items];
                      items[idx] = { ...item, label: e.target.value };
                      setQrSetDraft({ ...qrSetDraft, items });
                    }}
                    placeholder={zh ? '按钮名' : 'Label'}
                    className="col-span-4 rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
                  />
                  <input
                    value={item.message}
                    onChange={(e) => {
                      const items = [...qrSetDraft.items];
                      items[idx] = { ...item, message: e.target.value };
                      setQrSetDraft({ ...qrSetDraft, items });
                    }}
                    placeholder="/send ... | /trigger"
                    className="col-span-7 rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setQrSetDraft({
                        ...qrSetDraft,
                        items: qrSetDraft.items.filter((_, i) => i !== idx),
                      })
                    }
                    className="col-span-1 flex items-center justify-center rounded text-[var(--rst-muted)] hover:text-red-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() =>
                    setQrSetDraft({
                      ...qrSetDraft,
                      items: [
                        ...qrSetDraft.items,
                        {
                          id: crypto.randomUUID(),
                          label: zh ? '新按钮' : 'Button',
                          message: '',
                          title: '',
                          execute_on_startup: false,
                        },
                      ],
                    })
                  }
                  className="text-[var(--rst-accent)] hover:underline"
                >
                  + {zh ? '添加按钮' : 'Add Button'}
                </button>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setQrSetDraft(null)}
                    className="rounded border border-[var(--SmartThemeBorderColor)] px-2.5 py-1"
                  >
                    {zh ? '取消' : 'Cancel'}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await m2Api.upsertQuickReply(qrSetDraft);
                      await refreshQuickReplies();
                      setQrSetDraft(null);
                    }}
                    className="rounded bg-[var(--rst-accent)] px-3 py-1 font-medium text-slate-950"
                  >
                    {zh ? '保存' : 'Save'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {quickReplySets.map((setItem) => (
            <div
              key={setItem.id}
              className="flex items-center justify-between rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 px-3 py-2"
            >
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={setItem.enabled}
                  onChange={async () => {
                    await m2Api.upsertQuickReply({ ...setItem, enabled: !setItem.enabled });
                    await refreshQuickReplies();
                  }}
                />
                <span className="font-medium">{setItem.name}</span>
                <span className="text-[11px] text-[var(--rst-muted)]">({setItem.items.length})</span>
              </label>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => setQrSetDraft(setItem)}
                  className="rounded px-2 py-0.5 hover:bg-white/10"
                >
                  {zh ? '编辑' : 'Edit'}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await m2Api.deleteQuickReply(setItem.id);
                    await refreshQuickReplies();
                  }}
                  className="rounded p-1 text-[var(--rst-muted)] hover:text-red-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TAB 4: MEMORY / SUMMARIZE (M3-5) */}
      {tab === 'summary' && (
        <div className="space-y-3">
          {!activeChat ? (
            <div className="rounded-lg border border-dashed border-[var(--SmartThemeBorderColor)] p-5 text-center text-[var(--rst-muted)]">
              {zh
                ? '请先打开一个对话，再查看或生成长期记忆总结。'
                : 'Open a chat first to edit or generate its memory summary.'}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium">
                  <input
                    type="checkbox"
                    checked={summaryDraft.enabled}
                    onChange={(e) =>
                      setSummaryDraft({ ...summaryDraft, enabled: e.target.checked })
                    }
                  />
                  {zh ? '发送 Prompt 时自动注入总结' : 'Inject summary into prompt'}
                </label>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--rst-muted)]">
                  <span>{zh ? '注入深度' : 'Depth'}</span>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={summaryDraft.depth}
                    onChange={(e) =>
                      setSummaryDraft({ ...summaryDraft, depth: Math.max(0, Number(e.target.value)) })
                    }
                    className="w-14 rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-1.5 py-0.5 text-center font-mono text-[var(--SmartThemeBodyColor)]"
                  />
                </label>
              </div>

              <textarea
                rows={8}
                value={summaryDraft.text}
                onChange={(e) => setSummaryDraft({ ...summaryDraft, text: e.target.value })}
                placeholder={
                  zh
                    ? '在此手写剧情总结，或点击下方「AI 自动总结当前对话」…'
                    : 'Write a plot summary here or click AI Summarize below…'
                }
                className="w-full rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/35 p-2.5 text-xs leading-relaxed"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={summaryBusy}
                  onClick={async () => {
                    setSummaryBusy(true);
                    setSummaryNotice(zh ? '正在调用 LLM 总结近期剧情…' : 'Summarizing with LLM…');
                    try {
                      const saved = await m3Api.summarizeChat(
                        activeChat.id,
                        {
                          provider: connection.provider,
                          base_url: connection.base_url,
                          model: connection.model,
                        },
                        undefined,
                        summaryDraft.depth,
                      );
                      setSummaryDraft(saved);
                      await refreshChatSummary(activeChat.id);
                      const msg = zh ? 'AI 自动总结已生成并保存' : 'AI summary saved';
                      setSummaryNotice(msg);
                      showToast(msg, 'success');
                    } catch (err) {
                      const msg = err instanceof Error ? err.message : String(err);
                      setSummaryNotice(msg);
                      showToast(msg, 'error');
                    } finally {
                      setSummaryBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded border border-[var(--rst-accent)]/60 bg-[var(--rst-accent-soft)] px-3 py-1.5 font-medium text-[var(--rst-accent)] hover:brightness-110 disabled:opacity-45"
                >
                  {summaryBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {zh ? 'AI 自动总结当前对话' : 'AI Auto-Summarize'}
                </button>
                <button
                  type="button"
                  disabled={summaryBusy}
                  onClick={async () => {
                    const saved = await m3Api.putChatSummary(activeChat.id, summaryDraft);
                    setSummaryDraft(saved);
                    await refreshChatSummary(activeChat.id);
                    const msg = zh ? '剧情总结已保存' : 'Summary saved';
                    setSummaryNotice(msg);
                    showToast(msg, 'success');
                  }}
                  className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-3 py-1.5 font-medium text-slate-950 hover:brightness-110 disabled:opacity-45"
                >
                  <Save className="h-3.5 w-3.5" /> {zh ? '保存总结' : 'Save Summary'}
                </button>
              </div>

              {summaryNotice && (
                <div className="text-[11px] text-[var(--SmartThemeEmColor)]">{summaryNotice}</div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 5: TOKEN COUNTER (M3-5) */}
      {tab === 'tokenizer' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={tokKind}
              onChange={(e) => setTokKind(e.target.value as TokenizerKind)}
              className="flex-1 rounded border border-[var(--SmartThemeBorderColor)] bg-slate-900 px-2.5 py-1.5"
            >
              <option value="cl100k_base">cl100k_base (GPT-4 / DeepSeek / 通用)</option>
              <option value="o200k_base">o200k_base (GPT-4o / o-series)</option>
              <option value="char_estimate">{zh ? '极速字数估算' : 'Fast Estimate'}</option>
            </select>
            <button
              type="button"
              onClick={async () => {
                const res = await m3Api.countTokens(tokText, tokKind);
                setTokResult(res);
              }}
              className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-3 py-1.5 font-medium text-slate-950 hover:brightness-110"
            >
              <Play className="h-3.5 w-3.5" /> {zh ? '统计分词' : 'Count Tokens'}
            </button>
          </div>

          <textarea
            rows={5}
            value={tokText}
            onChange={(e) => setTokText(e.target.value)}
            placeholder={
              zh
                ? '粘贴任意提示词、世界书或对话文本，查看 Rust tiktoken 实时分词切片…'
                : 'Paste prompt or lorebook text to inspect token slices…'
            }
            className="w-full rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/35 p-2.5 font-mono text-xs"
          />

          {tokResult && (
            <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/25 p-3">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--rst-muted)]">
                  {zh ? `总字符数：${tokText.length}` : `Chars: ${tokText.length}`}
                </span>
                <span className="font-mono text-sm font-semibold text-[var(--rst-accent)]">
                  {tokResult.count} tokens
                </span>
              </div>
              <div className="flex max-h-48 flex-wrap gap-1 overflow-y-auto pt-1 font-mono text-[11px]">
                {tokResult.tokens.slice(0, 400).map((piece, idx) => (
                  <span
                    key={idx}
                    className={`rounded border px-1 py-0.5 whitespace-pre ${
                      TOKEN_PILL_COLORS[idx % TOKEN_PILL_COLORS.length]
                    }`}
                  >
                    {piece === '\n' ? '↵' : piece}
                  </span>
                ))}
                {tokResult.tokens.length > 400 && (
                  <span className="text-[var(--rst-muted)]">
                    … (+{tokResult.tokens.length - 400})
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* M4 Tabs */}
      {tab === 'vectors' && <VectorsTab />}
      {tab === 'speech' && <TranslateSpeechTab />}
      {tab === 'image' && <ImageGalleryTab />}
      {tab === 'expressions' && <ExpressionsStatsTab />}

      {/* TAB 6: ST-COMPAT & THIRD-PARTY EXTENSIONS (kept mounted for legacy jQuery anchors) */}
      <div className={tab === 'compat' ? 'space-y-3' : 'hidden'}>
        <div className="space-y-2.5 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-3">
          <label className="flex cursor-pointer items-start gap-2.5">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={allowIframeScripts}
              onChange={(e) => void setAllowIframeScripts(e.target.checked)}
            />
            <div>
              <div className="inline-flex items-center gap-1 font-semibold text-[var(--SmartThemeBodyColor)]">
                <ShieldCheck className="h-3.5 w-3.5 text-[var(--rst-success)]" />
                {zh
                  ? '允许状态栏 iframe 运行交互脚本与 TavernHelper API'
                  : 'Allow Status Bar iframe scripts & TavernHelper RPC'}
              </div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--rst-muted)]">
                {zh
                  ? '沙箱 postMessage 桥接聊天变量、斜杠命令与自适应高度；API Key 密钥完全隔离。'
                  : 'Sandboxed postMessage bridge for variables & slash commands; API keys stay isolated.'}
              </p>
            </div>
          </label>

          <label className="flex cursor-pointer items-start gap-2.5 border-t border-[var(--SmartThemeBorderColor)] pt-2.5">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={legacyCompatEnabled}
              onChange={(e) => void setLegacyCompatEnabled(e.target.checked)}
            />
            <div>
              <div className="font-semibold text-[var(--SmartThemeBodyColor)]">
                {zh
                  ? '启用 ST-Compat 老 JS 扩展兼容层（按需 jQuery / Lodash + ES 模块重写）'
                  : 'Enable ST-Compat Legacy JS Extension Runtime (jQuery / Lodash + ES Rewriter)'}
              </div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--rst-muted)]">
                {zh
                  ? '自动重写老扩展（含 Vite 压缩包）对 script.js / scripts/* 的导入，并挂载 SillyTavern.getContext()、Lodash、Toastr 与事件总线。'
                  : 'Automatically rewrites legacy & minified imports (script.js, scripts/*) and provides SillyTavern.getContext(), Lodash, and Toastr.'}
              </p>
            </div>
          </label>
        </div>

        {/* Git-Free Extension Installer */}
        <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-3">
          <div className="font-semibold text-[var(--SmartThemeBodyColor)]">
            {zh ? '安装第三方 SillyTavern 扩展（免 Git，跨端通用）' : 'Install Third-Party Extension (Git-Free)'}
          </div>
          <div className="flex flex-col gap-1.5 sm:flex-row">
            <input
              value={extUrl}
              onChange={(e) => setExtUrl(e.target.value)}
              placeholder="https://github.com/user/st-extension"
              className="flex-1 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--SmartThemeBodyColor)] placeholder:text-[var(--rst-muted)]"
            />
            <input
              value={extBranch}
              onChange={(e) => setExtBranch(e.target.value)}
              placeholder={zh ? '分支(默认 main)' : 'Branch'}
              className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1.5 font-mono text-[11px] text-[var(--SmartThemeBodyColor)] placeholder:text-[var(--rst-muted)] sm:w-28"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={!extUrl.trim() || extBusy}
              onClick={async () => {
                setExtBusy(true);
                setExtNotice(zh ? '正在从 GitHub 下载 ZIP 并解压…' : 'Downloading GitHub ZIP…');
                try {
                  const installed = await m3Api.installExtensionUrl(
                    extUrl.trim(),
                    extBranch.trim() || undefined,
                  );
                  setExtUrl('');
                  setExtBranch('');
                  await refreshExtensions();
                  const msg = zh
                    ? `扩展安装成功：${installed.display_name}`
                    : `Installed: ${installed.display_name}`;
                  setExtNotice(msg);
                  showToast(msg, 'success');
                } catch (err) {
                  const msg = err instanceof Error ? err.message : String(err);
                  setExtNotice(msg);
                  showToast(msg, 'error');
                } finally {
                  setExtBusy(false);
                }
              }}
              className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-3 py-1.5 font-medium text-slate-950 hover:brightness-110 disabled:opacity-40"
            >
              {extBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              {zh ? 'GitHub URL 安装' : 'Install from URL'}
            </button>

            <button
              type="button"
              disabled={extBusy}
              onClick={() => extZipRef.current?.click()}
              className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-white/5 px-3 py-1.5 hover:bg-white/10 disabled:opacity-40"
            >
              <Upload className="h-3.5 w-3.5" />
              {zh ? '导入本地 .zip 扩展包' : 'Install Local .zip'}
            </button>
            <input
              ref={extZipRef}
              type="file"
              accept=".zip"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                setExtBusy(true);
                setExtNotice(zh ? '正在解压安装扩展包…' : 'Installing ZIP…');
                try {
                  const installed = await m3Api.installExtensionZip(file);
                  await refreshExtensions();
                  const msg = zh
                    ? `本地扩展已安装：${installed.display_name}`
                    : `Installed: ${installed.display_name}`;
                  setExtNotice(msg);
                  showToast(msg, 'success');
                } catch (err) {
                  const msg = err instanceof Error ? err.message : String(err);
                  setExtNotice(msg);
                  showToast(msg, 'error');
                } finally {
                  setExtBusy(false);
                }
              }}
            />
          </div>
          {extNotice && (
            <div className="text-[11px] text-[var(--SmartThemeEmColor)]">{extNotice}</div>
          )}
        </div>

        {/* Installed Extensions List */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] font-semibold text-[var(--rst-muted)]">
              {zh
                ? `已安装第三方扩展 (${extensions.length})`
                : `Installed Extensions (${extensions.length})`}
            </div>
            {extensions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {!checkingExtensionUpdates && (updatableExtIds.length > 0 || anyExtUpdating) && (
                  <button
                    type="button"
                    disabled={anyExtUpdating || checkingExtensionUpdates}
                    onClick={() => void handleUpdateAllExtensions()}
                    className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:brightness-110 disabled:opacity-45"
                  >
                    {anyExtUpdating ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <ArrowUpCircle className="h-3 w-3" />
                    )}
                    {zh
                      ? `全部更新 (${updatableExtIds.length})`
                      : `Update All (${updatableExtIds.length})`}
                  </button>
                )}
                <button
                  type="button"
                  disabled={checkingExtensionUpdates || anyExtUpdating}
                  onClick={() => void handleCheckExtensionUpdates(false)}
                  title={zh ? '刷新并检测所有扩展是否有远端更新' : 'Check all extensions for updates'}
                  className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2 py-1 text-[11px] font-medium text-[var(--SmartThemeBodyColor)] hover:border-[var(--rst-accent)] hover:text-[var(--rst-accent)] disabled:opacity-45"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${checkingExtensionUpdates ? 'animate-spin' : ''}`}
                  />
                  {checkingExtensionUpdates
                    ? zh
                      ? '检测中…'
                      : 'Checking…'
                    : zh
                      ? '刷新检测更新'
                      : 'Check Updates'}
                </button>
              </div>
            )}
          </div>

          <StatusBanner
            feedback={extUpdateFeedback}
            onDismiss={() => setExtUpdateFeedback(null)}
          />

          {updatedPendingReload.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/50 bg-amber-500/15 px-3 py-2 text-[11px] text-[var(--SmartThemeBodyColor)]">
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-[var(--rst-warning)]">
                  {zh ? '新版扩展已写入磁盘，需刷新界面以替换内存中的旧脚本' : 'Updated scripts require a page reload'}
                </div>
                <div className="mt-0.5 truncate text-[10px] text-[var(--rst-muted)]">
                  {zh ? '待生效扩展：' : 'Pending reload: '}
                  {updatedPendingReload.join('、')}
                </div>
              </div>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex shrink-0 items-center gap-1 rounded bg-[var(--rst-accent)] px-2.5 py-1.5 text-[11px] font-semibold text-slate-950 hover:brightness-110"
              >
                <RefreshCw className="h-3 w-3" />
                {zh ? '立即刷新界面' : 'Reload Now'}
              </button>
            </div>
          )}

          {extensions.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--SmartThemeBorderColor)] p-4 text-center text-[11px] text-[var(--rst-muted)]">
              {zh
                ? '尚未安装第三方 JS 扩展。支持直接粘贴 GitHub 仓库链接或上传 .zip 包。'
                : 'No third-party JS extensions installed yet.'}
            </div>
          ) : (
            extensions.map((ext) => {
              const st = extensionLoadStatus[ext.id];
              const upd = extensionUpdates[ext.id];
              const isUpdatingThis = updatingExtensionIds.includes(ext.id);
              const showSingleUpdateBtn =
                isUpdatingThis ||
                (!checkingExtensionUpdates && Boolean(upd?.has_update && upd?.can_update));
              return (
                <div
                  key={ext.id}
                  className="space-y-1 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2.5 py-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={ext.enabled}
                        onChange={async () => {
                          await m3Api.toggleExtension(ext.id, !ext.enabled);
                          await refreshExtensions();
                        }}
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate font-medium text-[var(--SmartThemeBodyColor)]">
                            {ext.display_name}
                          </span>
                          {ext.version && (
                            <span className="rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-1 text-[10px] text-[var(--rst-muted)]">
                              v{ext.version}
                            </span>
                          )}
                          {st?.status === 'loaded' && (
                            <span className="inline-flex items-center gap-0.5 rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 text-[10px] font-medium text-[var(--rst-success)]">
                              <CheckCircle2 className="h-2.5 w-2.5" /> Loaded
                            </span>
                          )}
                          {st?.status === 'error' && (
                            <span className="inline-flex items-center gap-0.5 rounded border border-red-500/40 bg-red-500/15 px-1.5 text-[10px] font-medium text-[var(--rst-danger)]">
                              <AlertTriangle className="h-2.5 w-2.5" /> Error
                            </span>
                          )}
                          {upd?.status === 'update_available' && (
                            <span className="inline-flex items-center gap-0.5 rounded border border-amber-500/50 bg-amber-500/15 px-1.5 text-[10px] font-semibold text-[var(--rst-warning)]">
                              <ArrowUpCircle className="h-2.5 w-2.5" />
                              {upd.remote_version
                                ? zh
                                  ? `有更新 v${upd.remote_version}`
                                  : `Update v${upd.remote_version}`
                                : zh
                                  ? '有新提交'
                                  : 'New commit'}
                            </span>
                          )}
                          {upd?.status === 'up_to_date' && (
                            <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 text-[10px] text-[var(--rst-success)]">
                              {zh ? '已是最新' : 'Up to date'}
                            </span>
                          )}
                          {upd?.status === 'no_source' && (
                            <span className="rounded border border-[var(--SmartThemeBorderColor)] px-1.5 text-[10px] text-[var(--rst-muted)]">
                              {zh ? '本地包' : 'Local'}
                            </span>
                          )}
                          {upd?.status === 'error' && (
                            <span
                              title={upd.error ?? ''}
                              className="rounded border border-red-500/35 bg-red-500/10 px-1.5 text-[10px] text-[var(--rst-danger)]"
                            >
                              {zh ? '检测失败' : 'Check failed'}
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[10px] text-[var(--rst-muted)]">
                          {ext.author ? `${ext.author} · ` : ''}
                          {ext.id}
                          {ext.branch ? ` (${ext.branch})` : ''}
                        </div>
                      </div>
                    </label>
                    <div className="flex shrink-0 items-center gap-1">
                      {showSingleUpdateBtn && (
                        <button
                          type="button"
                          disabled={isUpdatingThis || checkingExtensionUpdates}
                          title={
                            zh
                              ? `更新「${ext.display_name}」到最新版`
                              : `Update ${ext.display_name}`
                          }
                          onClick={() => void handleUpdateOneExtension(ext.id, ext.display_name)}
                          className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-2 py-1 text-[11px] font-semibold text-slate-950 hover:brightness-110 disabled:opacity-45"
                        >
                          {isUpdatingThis ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <ArrowUpCircle className="h-3 w-3" />
                          )}
                          {isUpdatingThis
                            ? zh
                              ? '更新中'
                              : 'Updating'
                            : zh
                              ? '更新'
                              : 'Update'}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isUpdatingThis}
                        title={zh ? '卸载扩展' : 'Uninstall'}
                        onClick={async () => {
                          await m3Api.deleteExtension(ext.id);
                          await refreshExtensions();
                        }}
                        className="rounded p-1 text-[var(--rst-muted)] hover:bg-red-500/20 hover:text-[var(--rst-danger)] disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  {st?.status === 'error' && st.error && (
                    <div
                      role="alert"
                      data-kind="error"
                      className="rst-alert-banner max-h-32 overflow-y-auto whitespace-pre-wrap break-all rounded-lg border px-2.5 py-1.5 font-mono text-[11px] leading-relaxed"
                    >
                      {st.error}
                    </div>
                  )}
                  {upd?.status === 'error' && upd.error && (
                    <div
                      role="alert"
                      data-kind="error"
                      className="rst-alert-banner max-h-32 overflow-y-auto whitespace-pre-wrap break-all rounded-lg border px-2.5 py-1.5 font-mono text-[11px] leading-relaxed"
                    >
                      {zh ? `更新检测失败：${upd.error}` : `Update check error: ${upd.error}`}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-3">
          <div className="font-semibold text-[var(--SmartThemeBodyColor)]">
            {zh ? '经典扩展设置挂载区（#extensions_settings）' : 'Classic Extension Mount Zone'}
          </div>
          <p className="mt-1 text-[11px] text-[var(--rst-muted)]">
            {zh
              ? '第三方老 JS 扩展向 #extensions_settings / #extensions_settings2 插入的设置面板将自动显示在下方。'
              : 'Settings panels injected by legacy extensions into #extensions_settings / #extensions_settings2 appear below.'}
          </p>
          <div ref={classicMountSlotRef} className="mt-2 space-y-2" />
        </div>
      </div>
    </div>
  );
}
