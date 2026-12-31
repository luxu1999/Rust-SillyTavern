import { useState } from 'react';
import { KeyRound, RefreshCw, Zap, CheckCircle2, XCircle, Trash2, BookmarkPlus } from 'lucide-react';
import {
  api,
  type ConnectionTestResult,
  type ModelInfo,
  type ProviderKind,
} from '@/api/client';
import { m2Api } from '@/api/m2Client';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useM4Store } from '@/stores/m4Store';
import { useUiStore } from '@/stores/uiStore';

const QUICK_PRESETS: { label: string; provider: ProviderKind; base_url: string; model: string }[] =
  [
    {
      label: 'OpenAI',
      provider: 'open_ai_compatible',
      base_url: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
    },
    {
      label: 'DeepSeek',
      provider: 'open_ai_compatible',
      base_url: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
    },
    {
      label: 'OpenRouter',
      provider: 'open_ai_compatible',
      base_url: 'https://openrouter.ai/api/v1',
      model: 'openai/gpt-4o-mini',
    },
    {
      label: 'Ollama',
      provider: 'open_ai_compatible',
      base_url: 'http://127.0.0.1:11434/v1',
      model: 'qwen2.5:14b',
    },
    {
      label: 'Anthropic Claude',
      provider: 'anthropic',
      base_url: 'https://api.anthropic.com',
      model: 'claude-sonnet-4-20250514',
    },
    {
      label: 'Google Gemini',
      provider: 'google_gemini',
      base_url: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-2.5-flash',
    },
    {
      label: 'Volcengine 火山',
      provider: 'open_ai_compatible',
      base_url: 'https://ark.cn-beijing.volces.com/api/v3',
      model: 'doubao-1-5-pro-32k',
    },
    {
      label: 'MiniMax',
      provider: 'open_ai_compatible',
      base_url: 'https://api.minimax.chat/v1',
      model: 'MiniMax-Text-01',
    },
    {
      label: 'xAI Grok',
      provider: 'open_ai_compatible',
      base_url: 'https://api.x.ai/v1',
      model: 'grok-2-latest',
    },
    {
      label: 'Groq',
      provider: 'open_ai_compatible',
      base_url: 'https://api.groq.com/openai/v1',
      model: 'llama-3.3-70b-versatile',
    },
    {
      label: 'Mistral',
      provider: 'open_ai_compatible',
      base_url: 'https://api.mistral.ai/v1',
      model: 'mistral-large-latest',
    },
    {
      label: 'llama.cpp (Text)',
      provider: 'text_completion',
      base_url: 'http://127.0.0.1:8080',
      model: 'local-gguf',
    },
    {
      label: 'KoboldCpp (Text)',
      provider: 'text_completion',
      base_url: 'http://127.0.0.1:5001',
      model: 'koboldcpp',
    },
    {
      label: 'NovelAI',
      provider: 'novel_ai',
      base_url: 'https://text.novelai.net',
      model: 'kayra-v1',
    },
    {
      label: 'AI Horde',
      provider: 'ai_horde',
      base_url: 'https://aihorde.net/api/v2',
      model: 'auto',
    },
  ];

function secretIdForProvider(provider: ProviderKind): string {
  if (provider === 'anthropic') return 'anthropic_api_key';
  if (provider === 'google_gemini') return 'gemini_api_key';
  if (provider === 'novel_ai') return 'novelai_api_key';
  if (provider === 'ai_horde') return 'horde_api_key';
  return 'openai_api_key';
}

export function ApiConnectionsPanel() {
  const locale = useUiStore((s) => s.locale);
  const connection = useAppStore((s) => s.connection);
  const secrets = useAppStore((s) => s.secrets);
  const setConnection = useAppStore((s) => s.setConnection);
  const refreshSecrets = useAppStore((s) => s.refreshSecrets);
  const activePresetId = useAppStore((s) => s.activePresetId);
  const setActivePresetId = useAppStore((s) => s.setActivePresetId);
  const profiles = useM2Store((s) => s.profiles);
  const refreshProfiles = useM2Store((s) => s.refreshProfiles);
  const showToast = useM2Store((s) => s.showToast);
  const promptCaching = useM4Store((s) => s.advancedSamplers.prompt_caching);
  const setAdvancedSamplers = useM4Store((s) => s.setAdvancedSamplers);

  const [profileName, setProfileName] = useState('');
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const zh = locale === 'zh-CN';
  const secretId = secretIdForProvider(connection.provider);
  const currentMask = secrets.find((s) => s.id === secretId);

  const saveKey = async () => {
    if (!apiKeyDraft.trim()) return;
    try {
      await api.putSecret(secretId, apiKeyDraft.trim());
      setApiKeyDraft('');
      await refreshSecrets();
      showToast(zh ? 'API Key 已加密保存至 secrets.json' : 'API Key saved', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const fetchModels = async () => {
    setLoadingModels(true);
    setErrMsg(null);
    try {
      const list = await api.listModels({
        provider: connection.provider,
        base_url: connection.base_url,
        model: connection.model,
        secret_id: secretId,
        api_key_override: apiKeyDraft.trim() || undefined,
      });
      setModels(list);
      if (list.length > 0 && !connection.model) {
        await setConnection({ ...connection, model: list[0].id });
      }
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingModels(false);
    }
  };

  const runTest = async () => {
    setTesting(true);
    setErrMsg(null);
    setTestResult(null);
    try {
      const res = await api.testConnection({
        provider: connection.provider,
        base_url: connection.base_url,
        model: connection.model,
        secret_id: secretId,
        api_key_override: apiKeyDraft.trim() || undefined,
      });
      setTestResult(res);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-4 text-xs">
      {/* Quick provider templates */}
      <div className="flex flex-wrap gap-1.5">
        {QUICK_PRESETS.map((qp) => (
          <button
            key={qp.label}
            type="button"
            onClick={() =>
              void setConnection({
                provider: qp.provider,
                base_url: qp.base_url,
                model: qp.model,
              })
            }
            className="rounded-md border border-[var(--SmartThemeBorderColor)] bg-white/5 px-2.5 py-1 text-[11px] hover:border-[var(--rst-accent)] hover:bg-[var(--rst-accent-soft)]"
          >
            {qp.label}
          </button>
        ))}
      </div>

      {/* Provider & endpoint */}
      <div className="space-y-2.5 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <label className="block space-y-1">
          <span className="text-[var(--rst-muted)]">{zh ? '接口协议类型' : 'Provider Protocol'}</span>
          <select
            value={connection.provider}
            onChange={(e) =>
              void setConnection({ ...connection, provider: e.target.value as ProviderKind })
            }
            className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-slate-900 px-2.5 py-1.5"
          >
            <option value="open_ai_compatible">OpenAI Compatible (OpenAI / DeepSeek / OpenRouter / 火山 / MiniMax / Mistral / xAI / Groq / Ollama)</option>
            <option value="anthropic">Anthropic Claude (Messages API + Prompt Caching)</option>
            <option value="google_gemini">Google Gemini (Native v1beta)</option>
            <option value="text_completion">Text Completion (Ollama / llama.cpp / KoboldCpp)</option>
            <option value="novel_ai">NovelAI (Kayra / Clio / Erato)</option>
            <option value="ai_horde">AI Horde (Distributed Community Workers)</option>
          </select>
        </label>

        <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[var(--SmartThemeEmColor)]">
          <input
            type="checkbox"
            checked={promptCaching}
            onChange={(e) => void setAdvancedSamplers({ prompt_caching: e.target.checked })}
          />
          <span>
            {zh
              ? '启用 Prompt Caching 缓存断点（Claude 系统提示词缓存降本提速）'
              : 'Enable Prompt Caching breakpoints (Claude ephemeral system cache)'}
          </span>
        </label>

        <label className="block space-y-1">
          <span className="text-[var(--rst-muted)]">Base URL</span>
          <input
            value={connection.base_url}
            onChange={(e) => void setConnection({ ...connection, base_url: e.target.value })}
            placeholder="https://api.openai.com/v1"
            className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2.5 py-1.5 font-mono"
          />
        </label>

        {/* Isolated Secrets API Key */}
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1 text-[var(--rst-muted)]">
              <KeyRound className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
              {zh ? 'API Key（隔离存储于 secrets.json）' : 'API Key (isolated in secrets.json)'}
            </span>
            {currentMask?.is_set && (
              <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--rst-success)]">
                {currentMask.preview}
                <button
                  type="button"
                  onClick={async () => {
                    await api.deleteSecret(secretId);
                    await refreshSecrets();
                  }}
                  className="rounded p-0.5 text-[var(--rst-muted)] hover:text-red-300"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </span>
            )}
          </div>
          <div className="flex gap-1.5">
            <input
              type="password"
              value={apiKeyDraft}
              onChange={(e) => setApiKeyDraft(e.target.value)}
              placeholder={
                currentMask?.is_set
                  ? zh
                    ? '已保存密钥，留空保持不变或输入新密钥覆盖…'
                    : 'Key stored; enter new key to replace…'
                  : 'sk-...'
              }
              className="flex-1 rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2.5 py-1.5 font-mono"
            />
            <button
              type="button"
              onClick={() => void saveKey()}
              disabled={!apiKeyDraft.trim()}
              className="rounded bg-[var(--rst-accent)] px-3 py-1.5 font-medium text-slate-950 disabled:opacity-40"
            >
              {zh ? '保存密钥' : 'Save Key'}
            </button>
          </div>
        </div>

        {/* Model selector */}
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[var(--rst-muted)]">{zh ? '模型名称 (Model)' : 'Model ID'}</span>
            <button
              type="button"
              onClick={() => void fetchModels()}
              disabled={loadingModels}
              className="inline-flex items-center gap-1 text-[11px] text-[var(--rst-accent)] hover:underline"
            >
              <RefreshCw className={`h-3 w-3 ${loadingModels ? 'animate-spin' : ''}`} />
              {zh ? '拉取模型列表' : 'Fetch Models'}
            </button>
          </div>
          <input
            value={connection.model}
            onChange={(e) => void setConnection({ ...connection, model: e.target.value })}
            placeholder="gpt-4o-mini / deepseek-chat / claude-sonnet-4-20250514"
            className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2.5 py-1.5 font-mono"
          />
          {models.length > 0 && (
            <select
              value={connection.model}
              onChange={(e) => void setConnection({ ...connection, model: e.target.value })}
              className="mt-1 w-full rounded border border-[var(--SmartThemeBorderColor)] bg-slate-900 px-2 py-1 font-mono text-[11px]"
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Test Connection */}
        <div className="pt-1">
          <button
            type="button"
            onClick={() => void runTest()}
            disabled={testing}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--rst-accent)]/60 bg-[var(--rst-accent-soft)] px-3 py-1.5 font-medium text-[var(--rst-accent)] hover:bg-[var(--rst-accent)] hover:text-slate-950 disabled:opacity-50"
          >
            <Zap className="h-3.5 w-3.5" />
            {testing
              ? zh
                ? '正在测试连通性…'
                : 'Testing…'
              : zh
                ? '测试 API 连通性'
                : 'Test Connection'}
          </button>
        </div>

        {errMsg && (
          <div
            role="alert"
            data-kind="error"
            className="rst-alert-banner rounded-xl border p-2.5 text-xs leading-relaxed shadow-md"
          >
            <div className="max-h-36 overflow-y-auto whitespace-pre-wrap break-all font-medium">
              {errMsg}
            </div>
          </div>
        )}

        {testResult && (
          <div
            role={testResult.ok ? 'status' : 'alert'}
            data-kind={testResult.ok ? 'success' : 'error'}
            className="rst-alert-banner rounded-xl border p-2.5 text-xs leading-relaxed shadow-md"
          >
            <div className="flex items-center justify-between gap-2 font-medium">
              <div className="flex items-center gap-1.5">
                {testResult.ok ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>
                  {testResult.ok
                    ? zh
                      ? `连通成功 (${testResult.latency_ms} ms)`
                      : `Connected (${testResult.latency_ms} ms)`
                    : zh
                      ? `连通失败 (${testResult.latency_ms} ms)`
                      : `Failed (${testResult.latency_ms} ms)`}
                </span>
              </div>
              {testResult.error && (
                <button
                  type="button"
                  onClick={() => void navigator.clipboard?.writeText(testResult.error ?? '')}
                  className="rounded border px-1.5 py-0.5 text-[10px] hover:bg-white/15"
                >
                  {zh ? '复制' : 'Copy'}
                </button>
              )}
            </div>
            {testResult.reply_preview && (
              <p className="mt-1 opacity-90">{testResult.reply_preview}</p>
            )}
            {testResult.error && (
              <p className="mt-1 max-h-36 overflow-y-auto whitespace-pre-wrap break-all">
                {testResult.error}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Connection Profiles */}
      <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <div className="font-semibold text-[var(--SmartThemeBodyColor)]">
          {zh ? '连接方案 (Connection Profiles)' : 'Connection Profiles'}
        </div>
        <div className="flex gap-1.5">
          <input
            value={profileName}
            onChange={(e) => setProfileName(e.target.value)}
            placeholder={zh ? '为当前连接+预设命名…' : 'Profile name…'}
            className="flex-1 rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
          />
          <button
            type="button"
            onClick={async () => {
              const name = profileName.trim() || `${connection.model || connection.provider}`;
              await m2Api.upsertProfile({
                id: '',
                name,
                provider: connection.provider,
                base_url: connection.base_url,
                model: connection.model,
                secret_id: secretId,
                preset_id: activePresetId,
              });
              setProfileName('');
              await refreshProfiles();
              showToast(zh ? `已保存连接方案「${name}」` : `Saved profile "${name}"`, 'success');
            }}
            className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-2.5 py-1 font-medium text-slate-950"
          >
            <BookmarkPlus className="h-3.5 w-3.5" /> {zh ? '存为方案' : 'Save'}
          </button>
        </div>
        {profiles.length > 0 && (
          <div className="space-y-1">
            {profiles.map((prof) => (
              <div
                key={prof.id}
                className="flex items-center justify-between gap-2 rounded border border-white/5 bg-black/25 px-2.5 py-1.5"
              >
                <button
                  type="button"
                  onClick={async () => {
                    await setConnection({
                      provider: prof.provider as ProviderKind,
                      base_url: prof.base_url,
                      model: prof.model,
                    });
                    if (prof.preset_id) await setActivePresetId(prof.preset_id);
                    showToast(
                      zh ? `已切换连接方案「${prof.name}」` : `Switched to "${prof.name}"`,
                      'success',
                    );
                  }}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="truncate font-medium text-[var(--SmartThemeBodyColor)]">
                    {prof.name}
                  </div>
                  <div className="truncate font-mono text-[10px] text-[var(--rst-muted)]">
                    {prof.provider} · {prof.model}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await m2Api.deleteProfile(prof.id);
                    await refreshProfiles();
                  }}
                  className="rounded p-1 text-[var(--rst-muted)] hover:text-red-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
