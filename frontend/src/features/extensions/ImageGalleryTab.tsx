import { useEffect, useRef, useState } from 'react';
import {
  ImagePlus,
  Eye,
  Trash2,
  Upload,
  Loader2,
  Sparkles,
  PlugZap,
  Send,
  Wand2,
  KeyRound,
  Wallpaper,
  FileJson,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import { api } from '@/api/client';
import { m4Api, type GalleryItem } from '@/api/m4Client';
import { StatusBanner, type InlineFeedback } from '@/components/StatusBanner';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useM4Store, type ImageGenProvider } from '@/stores/m4Store';
import { useUiStore } from '@/stores/uiStore';

const PROVIDER_DEFAULTS: Record<ImageGenProvider, { base_url: string; model: string }> = {
  comfyui: { base_url: 'http://127.0.0.1:8188', model: '' },
  openai: { base_url: 'https://api.openai.com/v1', model: 'dall-e-3' },
  a1111: { base_url: 'http://127.0.0.1:7860', model: '' },
  gemini: {
    base_url: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash-image-preview',
  },
  pollinations: { base_url: 'https://image.pollinations.ai/prompt', model: 'flux' },
};

export function ImageGalleryTab() {
  const locale = useUiStore((s) => s.locale);
  const zh = locale === 'zh-CN';

  const activeChat = useAppStore((s) => s.activeChat);
  const activeCharacter = useAppStore((s) => s.activeCharacter);
  const connection = useAppStore((s) => s.connection);
  const secrets = useAppStore((s) => s.secrets);
  const openChat = useAppStore((s) => s.openChat);
  const refreshSecrets = useAppStore((s) => s.refreshSecrets);

  const showToast = useM2Store((s) => s.showToast);
  const setActiveBackgroundUrl = useM2Store((s) => s.setActiveBackgroundUrl);

  const cfg = useM4Store((s) => s.imageGenConfig);
  const setCfg = useM4Store((s) => s.setImageGenConfig);

  const [prompt, setPrompt] = useState('');
  const [generating, setGenerating] = useState(false);
  const [draftingPrompt, setDraftingPrompt] = useState(false);
  const [testing, setTesting] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [imageApiKeyDraft, setImageApiKeyDraft] = useState('');
  const [feedback, setFeedback] = useState<InlineFeedback | null>(null);
  const [lastGeneratedUrl, setLastGeneratedUrl] = useState<string | null>(null);

  const [captionResult, setCaptionResult] = useState('');
  const [captioning, setCaptioning] = useState(false);
  const [gallery, setGallery] = useState<GalleryItem[]>([]);

  const uploadRef = useRef<HTMLInputElement>(null);
  const wfFileRef = useRef<HTMLInputElement>(null);
  const captionFileRef = useRef<HTMLInputElement>(null);
  const folder = activeCharacter?.id ?? 'general';
  const hasImageKey = secrets.some((s) => s.id === 'image_api_key');

  const refreshGallery = async () => {
    try {
      setGallery(await m4Api.listGallery());
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void refreshGallery();
  }, []);

  const handleProviderChange = (nextProvider: ImageGenProvider) => {
    const def = PROVIDER_DEFAULTS[nextProvider];
    setAvailableModels([]);
    void setCfg({
      provider: nextProvider,
      base_url: def.base_url,
      model: def.model,
    });
  };

  const handleFetchModels = async (overrideKey?: string) => {
    if (fetchingModels) return;
    setFetchingModels(true);
    setFeedback(null);
    try {
      const res = await m4Api.listImageModels({
        provider: cfg.provider,
        base_url: cfg.base_url,
        api_key_override: (overrideKey ?? imageApiKeyDraft).trim() || undefined,
      });
      setAvailableModels(res.models);
      if (res.models.length === 0) {
        const msg = zh
          ? '接口连接成功，但未返回任何模型（可手动输入模型 ID）'
          : 'Connected, but no models returned';
        setFeedback({ kind: 'info', text: msg });
        showToast(msg, 'info');
      } else {
        // Auto-select first returned model if current model is blank or default placeholder not in list
        if (!cfg.model.trim() || (cfg.model === 'dall-e-3' && !res.models.includes('dall-e-3'))) {
          const preferred =
            res.models.find((m) => /gpt-image-2\.5$/i.test(m)) ?? res.models[0];
          void setCfg({ model: preferred });
        }
        const msg = zh
          ? `已刷新 ${res.models.length} 个可用生图模型，请在下拉框选择`
          : `Loaded ${res.models.length} image models`;
        setFeedback({ kind: 'success', text: msg });
        showToast(msg, 'success');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'error', text: msg });
      showToast(msg, 'error');
    } finally {
      setFetchingModels(false);
    }
  };

  const handleTestConnection = async () => {
    if (testing) return;
    setTesting(true);
    setFeedback(null);
    try {
      const res = await m4Api.testImageConnection({
        provider: cfg.provider,
        base_url: cfg.base_url,
      });
      setFeedback({
        kind: res.ok ? 'success' : 'error',
        text: `${res.message} (${res.latency_ms}ms)`,
      });
      showToast(res.message, res.ok ? 'success' : 'error');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'error', text: msg });
      showToast(msg, 'error');
    } finally {
      setTesting(false);
    }
  };

  const handleDraftPromptFromChat = async () => {
    if (!activeChat || activeChat.messages.length === 0 || draftingPrompt) return;
    setDraftingPrompt(true);
    setFeedback(null);
    try {
      const recent = activeChat.messages
        .slice(-4)
        .map((m) => `${m.name}: ${m.content.slice(0, 600)}`)
        .join('\n\n');
      const res = await fetch('/api/llm/generate-raw', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          llm: {
            provider: connection.provider,
            base_url: connection.base_url,
            model: connection.model,
          },
          system_prompt:
            'You are an expert illustration prompt writer for ComfyUI/MOSS/Flux/SDXL. Convert the latest roleplay scene into a single vivid English image generation prompt describing visual composition, subject appearance, clothing, pose, expression, setting, and lighting. Output ONLY the prompt text, no markdown or commentary.',
          prompt: `Latest chat excerpt:\n${recent}\n\nWrite one rich English illustration prompt for this scene:`,
          max_tokens: 320,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { text?: string };
      const drafted = (data.text || '').trim();
      if (!drafted) throw new Error(zh ? '模型未返回提示词' : 'Empty prompt response');
      setPrompt(drafted);
      showToast(zh ? '已根据当前剧情提炼画图提示词' : 'Drafted illustration prompt from chat', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'error', text: msg });
      showToast(msg, 'error');
    } finally {
      setDraftingPrompt(false);
    }
  };

  const handleInsertToChat = async (url: string, altText: string) => {
    if (!activeChat) {
      showToast(zh ? '请先打开一个聊天再插入图片' : 'Open a chat first', 'info');
      return;
    }
    const cleanAlt = altText.replace(/[\[\]\r\n]/g, ' ').slice(0, 80) || 'illustration';
    await api.appendMessage(activeChat.id, {
      role: 'assistant',
      name: activeCharacter?.name || activeChat.header.character_name || 'Illustrator',
      content: `![${cleanAlt}](${url})`,
    });
    await openChat(activeChat.id);
    showToast(zh ? '图片已发送到当前聊天' : 'Image sent to active chat', 'success');
  };

  const handleGenerate = async (sendToChatOverride?: boolean) => {
    if (!prompt.trim() || generating) return;
    setGenerating(true);
    setFeedback(null);
    try {
      const res = await m4Api.generateImage({
        provider: cfg.provider,
        base_url: cfg.base_url,
        model: cfg.model,
        prompt: prompt.trim(),
        negative_prompt: cfg.negative_prompt,
        width: cfg.width,
        height: cfg.height,
        steps: cfg.steps,
        cfg_scale: cfg.cfg_scale,
        seed: cfg.seed,
        sampler_name: cfg.sampler_name || undefined,
        scheduler: cfg.scheduler || undefined,
        comfy_workflow_json: cfg.provider === 'comfyui' ? cfg.comfy_workflow_json : undefined,
        timeout_secs: cfg.timeout_secs,
        folder,
      });
      setLastGeneratedUrl(res.url);
      await refreshGallery();
      const shouldSend = sendToChatOverride ?? cfg.auto_send_to_chat;
      if (shouldSend && activeChat) {
        await handleInsertToChat(res.url, prompt.trim());
      } else {
        const msg = zh
          ? `生图完成并存入图库：${res.filename}`
          : `Generated ${res.filename}`;
        setFeedback({ kind: 'success', text: msg });
        showToast(msg, 'success');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'error', text: msg });
      showToast(msg, 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleImportWorkflowFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      JSON.parse(text);
      await setCfg({ comfy_workflow_json: text });
      showToast(
        zh ? `已导入 ComfyUI 工作流：${file.name}` : `Imported workflow: ${file.name}`,
        'success',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(zh ? `工作流 JSON 解析失败：${msg}` : `Invalid workflow JSON: ${msg}`, 'error');
    }
  };

  const handleCaptionFile = async (file: File | undefined) => {
    if (!file) return;
    setCaptioning(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('Read failed'));
        reader.readAsDataURL(file);
      });
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      const res = await m4Api.captionImage({
        image: { mime_type: file.type || 'image/png', base64_data: base64, name: file.name },
        llm: {
          provider: connection.provider,
          base_url: connection.base_url,
          model: connection.model,
        },
      });
      setCaptionResult(res.caption);
      showToast(zh ? '识图完成' : 'Image captioned', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setCaptioning(false);
    }
  };

  return (
    <div className="space-y-3 text-xs">
      {/* Image Generator */}
      <div className="space-y-2.5 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
            <Sparkles className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
            {zh ? 'AI 生图（ComfyUI / OpenAI 兼容 / A1111 / Gemini）' : 'AI Image Generation'}
          </div>
          <button
            type="button"
            disabled={testing}
            onClick={() => void handleTestConnection()}
            className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1 text-[11px] hover:border-[var(--rst-accent)] hover:text-[var(--rst-accent)] disabled:opacity-50"
          >
            {testing ? <Loader2 className="h-3 w-3 animate-spin" /> : <PlugZap className="h-3 w-3" />}
            {zh ? '测试连接' : 'Test'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          <select
            value={cfg.provider}
            onChange={(e) => handleProviderChange(e.target.value as ImageGenProvider)}
            className="rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1.5"
          >
            <option value="comfyui">ComfyUI 自定义工作流（MOSS / Flux / SDXL）</option>
            <option value="openai">OpenAI / 兼容生图 API（/v1/images/generations）</option>
            <option value="a1111">Automatic1111 / Forge WebUI</option>
            <option value="gemini">Google Gemini 原生生图</option>
            <option value="pollinations">Pollinations（免密钥）</option>
          </select>
          <div className="flex items-center gap-1.5">
            <input
              value={cfg.model}
              onChange={(e) => void setCfg({ model: e.target.value })}
              placeholder={
                cfg.provider === 'comfyui'
                  ? zh
                    ? '模型名（使用自定义工作流时可留空）'
                    : 'Checkpoint (optional with custom workflow)'
                  : zh
                    ? '生图模型 ID（或点右侧刷新选择）'
                    : 'Image Model ID'
              }
              className="min-w-0 flex-1 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1.5 font-mono"
            />
            <button
              type="button"
              disabled={fetchingModels}
              title={zh ? '根据当前 API 地址与密钥刷新可用生图模型列表' : 'Fetch available image models'}
              onClick={() => void handleFetchModels()}
              className="inline-flex shrink-0 items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1.5 text-[11px] font-medium hover:border-[var(--rst-accent)] hover:text-[var(--rst-accent)] disabled:opacity-50"
            >
              <RefreshCw className={['h-3.5 w-3.5', fetchingModels ? 'animate-spin text-[var(--rst-accent)]' : ''].join(' ')} />
              <span>{fetchingModels ? (zh ? '刷新中' : 'Loading') : zh ? '刷新模型' : 'Models'}</span>
            </button>
          </div>
          {availableModels.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 sm:col-span-2">
              <span className="shrink-0 text-[11px] text-[var(--rst-muted)]">
                {zh ? `可用模型 (${availableModels.length})：` : `Available (${availableModels.length}):`}
              </span>
              <select
                value={availableModels.includes(cfg.model) ? cfg.model : ''}
                onChange={(e) => {
                  if (e.target.value) void setCfg({ model: e.target.value });
                }}
                className="min-w-0 flex-1 rounded border border-[var(--rst-accent)]/60 bg-[var(--rst-input-bg)] px-2 py-1.5 font-mono text-[11.5px]"
              >
                {!availableModels.includes(cfg.model) && (
                  <option value="">
                    {zh ? '— 请从刷新出的模型中选择一个 —' : '— Select a fetched model —'}
                  </option>
                )}
                {availableModels.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          )}
          <input
            value={cfg.base_url}
            onChange={(e) => void setCfg({ base_url: e.target.value })}
            placeholder="Endpoint URL (e.g. https://1990api.top/v1)"
            className="rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1.5 font-mono sm:col-span-2"
          />
        </div>

        {/* Dedicated Image API Key (stored in backend secrets.json) */}
        {(cfg.provider === 'openai' || cfg.provider === 'gemini' || cfg.provider === 'a1111') && (
          <div className="flex flex-wrap items-center gap-1.5 rounded border border-[var(--SmartThemeBorderColor)] bg-black/10 p-2">
            <KeyRound className="h-3.5 w-3.5 shrink-0 text-[var(--rst-accent)]" />
            <input
              type="password"
              value={imageApiKeyDraft}
              onChange={(e) => setImageApiKeyDraft(e.target.value)}
              placeholder={
                hasImageKey
                  ? zh
                    ? '已保存专用生图密钥（留空继续使用，或输入新密钥覆盖）'
                    : 'Dedicated image_api_key saved'
                  : zh
                    ? '可选：专用生图 API Key（留空自动复用主连接密钥或无密钥直连）'
                    : 'Optional image API key (defaults to main API key)'
              }
              className="min-w-[160px] flex-1 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1 font-mono text-[11px]"
            />
            <button
              type="button"
              disabled={!imageApiKeyDraft.trim()}
              onClick={async () => {
                const nextKey = imageApiKeyDraft.trim();
                await api.putSecret('image_api_key', nextKey);
                await refreshSecrets();
                setImageApiKeyDraft('');
                showToast(zh ? '专用生图 API Key 已安全保存，正在刷新可用模型…' : 'Saved image_api_key', 'success');
                void handleFetchModels(nextKey);
              }}
              className="rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1 text-[11px] hover:border-[var(--rst-accent)] disabled:opacity-40"
            >
              {zh ? '保存密钥' : 'Save Key'}
            </button>
          </div>
        )}

        {/* Dimensions, Steps, CFG, Seed, Timeout */}
        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
          <label className="space-y-0.5">
            <span className="text-[10px] text-[var(--rst-muted)]">{zh ? '宽' : 'Width'}</span>
            <input
              type="number"
              step={64}
              value={cfg.width}
              onChange={(e) => void setCfg({ width: Number(e.target.value) || 1024 })}
              className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-1.5 py-1 font-mono"
            />
          </label>
          <label className="space-y-0.5">
            <span className="text-[10px] text-[var(--rst-muted)]">{zh ? '高' : 'Height'}</span>
            <input
              type="number"
              step={64}
              value={cfg.height}
              onChange={(e) => void setCfg({ height: Number(e.target.value) || 1024 })}
              className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-1.5 py-1 font-mono"
            />
          </label>
          <label className="space-y-0.5">
            <span className="text-[10px] text-[var(--rst-muted)]">{zh ? '步数' : 'Steps'}</span>
            <input
              type="number"
              min={1}
              max={150}
              value={cfg.steps}
              onChange={(e) => void setCfg({ steps: Number(e.target.value) || 24 })}
              className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-1.5 py-1 font-mono"
            />
          </label>
          <label className="space-y-0.5">
            <span className="text-[10px] text-[var(--rst-muted)]">CFG</span>
            <input
              type="number"
              step={0.5}
              value={cfg.cfg_scale ?? ''}
              onChange={(e) =>
                void setCfg({
                  cfg_scale: e.target.value === '' ? null : Number(e.target.value),
                })
              }
              placeholder="auto"
              className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-1.5 py-1 font-mono"
            />
          </label>
          <label className="space-y-0.5">
            <span className="text-[10px] text-[var(--rst-muted)]">{zh ? '种子(-1随机)' : 'Seed'}</span>
            <input
              type="number"
              value={cfg.seed ?? -1}
              onChange={(e) => void setCfg({ seed: Number(e.target.value) })}
              className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-1.5 py-1 font-mono"
            />
          </label>
          <label className="space-y-0.5">
            <span className="text-[10px] text-[var(--rst-muted)]">{zh ? '超时(秒)' : 'Timeout'}</span>
            <input
              type="number"
              min={15}
              max={900}
              value={cfg.timeout_secs}
              onChange={(e) => void setCfg({ timeout_secs: Number(e.target.value) || 300 })}
              className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-1.5 py-1 font-mono"
            />
          </label>
        </div>

        {/* ComfyUI Custom Workflow JSON */}
        {cfg.provider === 'comfyui' && (
          <div className="space-y-1.5 rounded border border-[var(--SmartThemeBorderColor)] bg-black/10 p-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="inline-flex items-center gap-1 font-medium text-[var(--SmartThemeBodyColor)]">
                <FileJson className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
                {zh ? 'ComfyUI API 工作流 JSON（支持 MOSS / Flux / SDXL）' : 'ComfyUI API Workflow JSON'}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => wfFileRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-0.5 text-[11px] hover:border-[var(--rst-accent)]"
                >
                  <Upload className="h-3 w-3" /> {zh ? '导入 API JSON' : 'Import JSON'}
                </button>
                {cfg.comfy_workflow_json && (
                  <button
                    type="button"
                    onClick={() => void setCfg({ comfy_workflow_json: '' })}
                    className="rounded border border-[var(--SmartThemeBorderColor)] px-2 py-0.5 text-[11px] text-[var(--rst-muted)] hover:text-red-400"
                  >
                    {zh ? '清空' : 'Clear'}
                  </button>
                )}
              </div>
              <input
                ref={wfFileRef}
                type="file"
                accept=".json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  void handleImportWorkflowFile(f);
                }}
              />
            </div>
            <p className="text-[10px] leading-relaxed text-[var(--rst-muted)]">
              {zh
                ? '既支持直接导入 ComfyUI「导出 (API)」原始 JSON（自动识别正/负提示词、宽高与 KSampler），也支持显式写 %prompt% / %negative_prompt% / %width% / %height% / %steps% / %cfg% / %seed% 占位符。'
                : 'Supports both raw ComfyUI Export (API) JSON (auto-detects KSampler/CLIP/Latent) and explicit %prompt%/%width%/%seed% placeholders.'}
            </p>
            <textarea
              rows={4}
              value={cfg.comfy_workflow_json}
              onChange={(e) => void setCfg({ comfy_workflow_json: e.target.value })}
              placeholder={
                zh
                  ? '粘贴 ComfyUI API 格式工作流 JSON，或点右上角「导入 API JSON」（留空则使用默认 SD1.5 模板）…'
                  : 'Paste ComfyUI API workflow JSON (leave blank for default SD1.5 graph)…'
              }
              className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] p-2 font-mono text-[10px]"
            />
          </div>
        )}

        {/* Prompt + AI Auto-Draft */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-[var(--SmartThemeBodyColor)]">
              {zh ? '画面提示词 (Prompt)' : 'Image Prompt'}
            </span>
            <button
              type="button"
              disabled={!activeChat || activeChat.messages.length === 0 || draftingPrompt}
              onClick={() => void handleDraftPromptFromChat()}
              className="inline-flex items-center gap-1 rounded border border-[var(--rst-accent)]/60 bg-[var(--rst-accent-soft)] px-2 py-0.5 text-[11px] text-[var(--SmartThemeBodyColor)] hover:border-[var(--rst-accent)] disabled:opacity-40"
            >
              {draftingPrompt ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Wand2 className="h-3 w-3 text-[var(--rst-accent)]" />
              )}
              {zh ? 'AI 从当前剧情提炼提示词' : 'Draft from Chat'}
            </button>
          </div>
          <textarea
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={
              zh
                ? '输入画面描述词（也可以在聊天框直接输入 /sd 画面描述 生成并插入）…'
                : 'Describe the image (or use /sd <prompt> in chat)…'
            }
            className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] p-2"
          />
          {cfg.provider !== 'gemini' && cfg.provider !== 'pollinations' && (
            <input
              value={cfg.negative_prompt}
              onChange={(e) => void setCfg({ negative_prompt: e.target.value })}
              placeholder="Negative Prompt"
              className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1 text-[11px]"
            />
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px]">
            <input
              type="checkbox"
              checked={cfg.auto_send_to_chat}
              onChange={(e) => void setCfg({ auto_send_to_chat: e.target.checked })}
            />
            {zh ? '生成后自动插入当前聊天' : 'Auto-insert into active chat'}
          </label>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!prompt.trim() || generating}
              onClick={() => void handleGenerate()}
              className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-3 py-1.5 font-semibold text-white hover:brightness-110 disabled:opacity-40"
            >
              {generating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ImagePlus className="h-3.5 w-3.5" />
              )}
              {generating
                ? zh
                  ? '生图中…'
                  : 'Generating…'
                : cfg.auto_send_to_chat && activeChat
                  ? zh
                    ? '生成并插入聊天'
                    : 'Generate & Send'
                  : zh
                    ? '生成并存入图库'
                    : 'Generate Image'}
            </button>
          </div>
        </div>

        <StatusBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

        {lastGeneratedUrl && (
          <div className="overflow-hidden rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-2">
            <img
              src={lastGeneratedUrl}
              alt="Generated preview"
              className="mx-auto max-h-64 rounded object-contain"
            />
          </div>
        )}
      </div>

      {/* Image Captioning */}
      <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-3">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
            <Eye className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
            {zh ? 'Image Captioning（多模态识图描述）' : 'Image Captioning'}
          </span>
          <button
            type="button"
            disabled={captioning}
            onClick={() => captionFileRef.current?.click()}
            className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2.5 py-1 hover:border-[var(--rst-accent)]"
          >
            {captioning ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3 w-3" />}
            {zh ? '选图识别' : 'Caption Image'}
          </button>
          <input
            ref={captionFileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              void handleCaptionFile(f);
            }}
          />
        </div>
        {captionResult && (
          <div className="rounded border border-emerald-500/30 bg-emerald-500/10 p-2 text-[11px]">
            {captionResult}
          </div>
        )}
      </div>

      {/* Gallery & CharX Assets */}
      <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-3">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-[var(--SmartThemeBodyColor)]">
            {zh ? `角色图库 & CharX 资产 (${gallery.length})` : `Gallery & Assets (${gallery.length})`}
          </span>
          <button
            type="button"
            onClick={() => uploadRef.current?.click()}
            className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1 hover:border-[var(--rst-accent)]"
          >
            <Upload className="h-3 w-3" /> {zh ? '上传图片' : 'Upload'}
          </button>
          <input
            ref={uploadRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                await m4Api.uploadGallery(f, folder);
                await refreshGallery();
                showToast(zh ? `已上传至图库：${f.name}` : `Uploaded ${f.name}`, 'success');
              } catch (err) {
                showToast(err instanceof Error ? err.message : String(err), 'error');
              }
            }}
          />
        </div>

        {gallery.length === 0 ? (
          <p className="text-[11px] text-[var(--rst-muted)]">
            {zh ? '图库为空。导入 .charx 卡、生成图片或手动上传都会保存在这里。' : 'Gallery is empty.'}
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {gallery.slice(0, 24).map((item) => (
              <div
                key={`${item.folder}/${item.filename}`}
                className="group relative overflow-hidden rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/25"
              >
                <img src={item.url} alt={item.filename} className="h-28 w-full object-cover" />
                <div className="absolute inset-x-0 bottom-0 flex items-center justify-end gap-1 bg-gradient-to-t from-black/80 to-transparent p-1 opacity-100 transition sm:opacity-0 sm:group-hover:opacity-100">
                  {activeChat && (
                    <button
                      type="button"
                      title={zh ? '发送到当前聊天' : 'Send to chat'}
                      onClick={() => void handleInsertToChat(item.url, item.filename)}
                      className="rounded bg-black/70 p-1 text-sky-300 hover:bg-black"
                    >
                      <Send className="h-3 w-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    title={zh ? '设为聊天背景' : 'Set as background'}
                    onClick={async () => {
                      await setActiveBackgroundUrl(item.url);
                      showToast(zh ? '已设为当前聊天背景' : 'Applied as background', 'success');
                    }}
                    className="rounded bg-black/70 p-1 text-emerald-300 hover:bg-black"
                  >
                    <Wallpaper className="h-3 w-3" />
                  </button>
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                    title={zh ? '查看原图' : 'Open full image'}
                    className="rounded bg-black/70 p-1 text-white hover:bg-black"
                  >
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  <button
                    type="button"
                    title={zh ? '删除' : 'Delete'}
                    onClick={async () => {
                      await m4Api.deleteGalleryFile(item.folder, item.filename);
                      await refreshGallery();
                    }}
                    className="rounded bg-black/70 p-1 text-red-300 hover:bg-black"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
