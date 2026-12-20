import { useRef, useState } from 'react';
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
} from 'lucide-react';
import {
  m2Api,
  type QuickReplySet,
  type RegexScript,
} from '@/api/m2Client';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useUiStore } from '@/stores/uiStore';

type ExtTab = 'regex' | 'variables' | 'qr' | 'compat';

export function ExtensionsHubPanel() {
  const locale = useUiStore((s) => s.locale);
  const t = useUiStore((s) => s.locale);
  const zh = locale === 'zh-CN';
  void t;

  const activeChat = useAppStore((s) => s.activeChat);
  const activeCharacter = useAppStore((s) => s.activeCharacter);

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

  const [tab, setTab] = useState<ExtTab>('regex');
  const [editingRegex, setEditingRegex] = useState<RegexScript | null>(null);
  const [testInput, setTestInput] = useState('');
  const [testOutput, setTestOutput] = useState('');
  const [varScope, setVarScope] = useState<'chat' | 'global'>('chat');
  const [varJsonDraft, setVarJsonDraft] = useState('');
  const [varNotice, setVarNotice] = useState<string | null>(null);
  const [qrSetDraft, setQrSetDraft] = useState<QuickReplySet | null>(null);
  const regexFileRef = useRef<HTMLInputElement>(null);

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

  const handleImportRegexFile = async (file: File | undefined) => {
    if (!file) return;
    const raw = await file.text();
    const parsed = JSON.parse(raw) as RegexScript | RegexScript[];
    const list = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of list) {
      await m2Api.createRegex(item, 'global');
    }
    await refreshRegex();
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
    } catch (err) {
      setVarNotice(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-3 text-xs">
      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1 border-b border-[var(--SmartThemeBorderColor)] pb-2">
        {(
          [
            ['regex', Regex, zh ? '正则' : 'Regex'],
            ['variables', Braces, zh ? '变量' : 'Variables'],
            ['qr', Zap, zh ? '快捷回复' : 'Quick Replies'],
            ['compat', Puzzle, zh ? 'ST 兼容/沙箱' : 'ST-Compat'],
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
                void handleImportRegexFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>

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

      {/* TAB 4: ST-COMPAT & IFRAME SANDBOX */}
      {tab === 'compat' && (
        <div className="space-y-3">
          <div className="rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={allowIframeScripts}
                onChange={(e) => void setAllowIframeScripts(e.target.checked)}
              />
              <div>
                <div className="inline-flex items-center gap-1 font-semibold text-[var(--SmartThemeBodyColor)]">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                  {zh
                    ? '允许状态栏 iframe 运行交互脚本与 TavernHelper API'
                    : 'Allow Status Bar iframe scripts & TavernHelper RPC'}
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-[var(--rst-muted)]">
                  {zh
                    ? '开启后，状态栏卡片可通过沙箱 postMessage 桥接读写聊天变量、触发斜杠命令与自适应高度；API Key 密钥完全隔离，脚本无法访问 secrets.json。'
                    : 'Enables sandboxed postMessage bridge for variables, slash commands, and auto-height; API keys remain strictly isolated.'}
                </p>
              </div>
            </label>
          </div>

          <div className="rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
            <div className="font-semibold text-[var(--SmartThemeBodyColor)]">
              {zh ? '经典扩展兼容挂载区（ST-Compat）' : 'Classic Extension Mount Zone (ST-Compat)'}
            </div>
            <p className="mt-1 text-[11px] text-[var(--rst-muted)]">
              {zh
                ? '此处稳定保留 #extensions_settings 与 #extensions_settings2 锚点，将在 M3 承接第三方老 JS 扩展设置面板。'
                : 'Preserves #extensions_settings & #extensions_settings2 anchors for M3 legacy JS extensions.'}
            </p>
            <div id="extensions_settings" className="mt-2 space-y-2" />
            <div id="extensions_settings2" className="mt-2 space-y-2" />
          </div>
        </div>
      )}
    </div>
  );
}
