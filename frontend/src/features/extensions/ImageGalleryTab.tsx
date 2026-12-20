import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Eye, Trash2, Upload, Loader2, Sparkles } from 'lucide-react';
import { m4Api, type GalleryItem } from '@/api/m4Client';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useUiStore } from '@/stores/uiStore';

export function ImageGalleryTab() {
  const locale = useUiStore((s) => s.locale);
  const zh = locale === 'zh-CN';

  const activeCharacter = useAppStore((s) => s.activeCharacter);
  const connection = useAppStore((s) => s.connection);
  const showToast = useM2Store((s) => s.showToast);

  const [provider, setProvider] = useState<'openai' | 'a1111' | 'comfyui'>('openai');
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [model, setModel] = useState('dall-e-3');
  const [prompt, setPrompt] = useState('');
  const [negPrompt, setNegPrompt] = useState('lowres, bad anatomy, blurry');
  const [generating, setGenerating] = useState(false);

  const [captionResult, setCaptionResult] = useState('');
  const [captioning, setCaptioning] = useState(false);
  const [gallery, setGallery] = useState<GalleryItem[]>([]);

  const uploadRef = useRef<HTMLInputElement>(null);
  const captionFileRef = useRef<HTMLInputElement>(null);
  const folder = activeCharacter?.id ?? 'general';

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

  const handleGenerate = async () => {
    if (!prompt.trim() || generating) return;
    setGenerating(true);
    try {
      const res = await m4Api.generateImage({
        provider,
        base_url: baseUrl,
        model,
        prompt,
        negative_prompt: negPrompt,
        folder,
      });
      await refreshGallery();
      showToast(zh ? `生图完成并存入图库：${res.filename}` : `Generated ${res.filename}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setGenerating(false);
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
      <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <div className="flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
          <Sparkles className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
          {zh ? 'AI 生图（OpenAI / A1111 WebUI / ComfyUI）' : 'Image Generation'}
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <select
            value={provider}
            onChange={(e) => {
              const p = e.target.value as 'openai' | 'a1111' | 'comfyui';
              setProvider(p);
              if (p === 'openai') {
                setBaseUrl('https://api.openai.com/v1');
                setModel('dall-e-3');
              } else if (p === 'a1111') {
                setBaseUrl('http://127.0.0.1:7860');
                setModel('');
              } else {
                setBaseUrl('http://127.0.0.1:8188');
                setModel('v1-5-pruned-emaonly.safetensors');
              }
            }}
            className="rounded border border-[var(--SmartThemeBorderColor)] bg-slate-900 px-2 py-1"
          >
            <option value="openai">OpenAI Images / 兼容接口</option>
            <option value="a1111">Automatic1111 WebUI</option>
            <option value="comfyui">ComfyUI API</option>
          </select>
          <input
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder={zh ? '模型 / Checkpoint' : 'Model / Checkpoint'}
            className="rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1 font-mono"
          />
          <input
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="Endpoint URL"
            className="col-span-2 rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1 font-mono"
          />
        </div>
        <textarea
          rows={2}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={zh ? '输入画面描述词 (Prompt)…' : 'Image prompt…'}
          className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 p-2"
        />
        {provider !== 'openai' && (
          <input
            value={negPrompt}
            onChange={(e) => setNegPrompt(e.target.value)}
            placeholder="Negative Prompt"
            className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1 text-[11px]"
          />
        )}
        <button
          type="button"
          disabled={!prompt.trim() || generating}
          onClick={() => void handleGenerate()}
          className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-3 py-1.5 font-medium text-slate-950 disabled:opacity-40"
        >
          {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />}
          {generating ? (zh ? '生图中…' : 'Generating…') : zh ? '生成并存入图库' : 'Generate Image'}
        </button>
      </div>

      {/* Image Captioning */}
      <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
            <Eye className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
            {zh ? 'Image Captioning（多模态识图描述）' : 'Image Captioning'}
          </span>
          <button
            type="button"
            disabled={captioning}
            onClick={() => captionFileRef.current?.click()}
            className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-white/5 px-2.5 py-1 hover:bg-white/10"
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
      <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-[var(--SmartThemeBodyColor)]">
            {zh ? `角色图库 & CharX 资产 (${gallery.length})` : `Gallery & Assets (${gallery.length})`}
          </span>
          <button
            type="button"
            onClick={() => uploadRef.current?.click()}
            className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-white/5 px-2 py-1 hover:bg-white/10"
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
          <div className="grid grid-cols-3 gap-2">
            {gallery.slice(0, 18).map((item) => (
              <div
                key={`${item.folder}/${item.filename}`}
                className="group relative overflow-hidden rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/30"
              >
                <img src={item.url} alt={item.filename} className="h-24 w-full object-cover" />
                <button
                  type="button"
                  onClick={async () => {
                    await m4Api.deleteGalleryFile(item.folder, item.filename);
                    await refreshGallery();
                  }}
                  className="absolute right-1 top-1 rounded bg-black/70 p-1 text-red-300 opacity-0 group-hover:opacity-100"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
