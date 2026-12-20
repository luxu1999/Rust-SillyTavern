import { useRef } from 'react';
import { Upload, Trash2, Check, X } from 'lucide-react';
import { m2Api } from '@/api/m2Client';
import { useM2Store } from '@/stores/m2Store';
import { useUiStore } from '@/stores/uiStore';

export function BackgroundsPanel() {
  const locale = useUiStore((s) => s.locale);
  const backgrounds = useM2Store((s) => s.backgrounds);
  const activeBackgroundUrl = useM2Store((s) => s.activeBackgroundUrl);
  const refreshBackgrounds = useM2Store((s) => s.refreshBackgrounds);
  const setActiveBackgroundUrl = useM2Store((s) => s.setActiveBackgroundUrl);
  const showToast = useM2Store((s) => s.showToast);
  const fileRef = useRef<HTMLInputElement>(null);
  const zh = locale === 'zh-CN';

  const handleUpload = async (files: File[]) => {
    if (files.length === 0) return;
    try {
      for (const file of files) {
        const uploaded = await m2Api.uploadBackground(file);
        await setActiveBackgroundUrl(uploaded.url);
      }
      await refreshBackgrounds();
      showToast(
        zh ? `已上传并应用 ${files.length} 张背景图` : `Uploaded ${files.length} background(s)`,
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="inline-flex items-center gap-1.5 rounded bg-[var(--rst-accent)] px-3 py-1.5 font-medium text-slate-950"
        >
          <Upload className="h-3.5 w-3.5" /> {zh ? '上传背景图' : 'Upload Background'}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          multiple
          className="hidden"
          onChange={(e) => {
            const picked = Array.from(e.target.files ?? []);
            e.target.value = '';
            void handleUpload(picked);
          }}
        />
        {activeBackgroundUrl && (
          <button
            type="button"
            onClick={() => void setActiveBackgroundUrl(null)}
            className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-white/5 px-2.5 py-1.5 hover:bg-white/10"
          >
            <X className="h-3.5 w-3.5" /> {zh ? '恢复默认暗色背景' : 'Clear Background'}
          </button>
        )}
      </div>

      {backgrounds.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--SmartThemeBorderColor)] p-6 text-center text-[var(--rst-muted)]">
          {zh ? '还没有背景图，支持 PNG / JPG / WebP / GIF。' : 'No backgrounds uploaded yet.'}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2.5">
          {backgrounds.map((bg) => {
            const selected = activeBackgroundUrl === bg.url;
            return (
              <div
                key={bg.filename}
                className={[
                  'group relative overflow-hidden rounded-lg border',
                  selected ? 'border-[var(--rst-accent)] ring-1 ring-[var(--rst-accent)]' : 'border-[var(--SmartThemeBorderColor)]',
                ].join(' ')}
              >
                <button
                  type="button"
                  onClick={() => void setActiveBackgroundUrl(bg.url)}
                  className="block w-full"
                >
                  <img
                    src={bg.url}
                    alt={bg.filename}
                    className="h-28 w-full object-cover transition group-hover:scale-105"
                  />
                </button>
                {selected && (
                  <span className="absolute left-1.5 top-1.5 rounded-full bg-[var(--rst-accent)] p-1 text-slate-950">
                    <Check className="h-3 w-3" />
                  </span>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    await m2Api.deleteBackground(bg.filename);
                    if (selected) await setActiveBackgroundUrl(null);
                    await refreshBackgrounds();
                  }}
                  className="absolute right-1.5 top-1.5 rounded bg-black/65 p-1 text-red-300 opacity-0 transition group-hover:opacity-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
