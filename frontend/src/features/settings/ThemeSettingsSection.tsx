import { useRef, useState } from 'react';
import { Upload, Download, Trash2, RotateCcw, Save } from 'lucide-react';
import { m2Api, type ThemePreset } from '@/api/m2Client';
import { useM2Store } from '@/stores/m2Store';
import { useUiStore } from '@/stores/uiStore';

export function ThemeSettingsSection() {
  const locale = useUiStore((s) => s.locale);
  const themes = useM2Store((s) => s.themes);
  const activeThemeId = useM2Store((s) => s.activeThemeId);
  const userCustomCss = useM2Store((s) => s.userCustomCss);
  const refreshThemes = useM2Store((s) => s.refreshThemes);
  const setActiveThemeId = useM2Store((s) => s.setActiveThemeId);
  const setUserCustomCss = useM2Store((s) => s.setUserCustomCss);

  const [cssDraft, setCssDraft] = useState(userCustomCss);
  const [notice, setNotice] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const zh = locale === 'zh-CN';

  const handleImportTheme = async (file: File | undefined) => {
    if (!file) return;
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw) as ThemePreset;
      const name = parsed.name?.trim() || file.name.replace(/\.json$/i, '');
      const saved = await m2Api.importTheme(name, parsed);
      await refreshThemes();
      await setActiveThemeId(saved.id);
      setNotice(zh ? `已导入并应用主题「${saved.name}」` : `Imported & applied "${saved.name}"`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-3 text-xs">
      <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-[var(--SmartThemeBodyColor)]">
            {zh ? '主题方案 (SillyTavern Theme JSON)' : 'SillyTavern Themes'}
          </span>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-2.5 py-1 font-medium text-slate-950"
          >
            <Upload className="h-3.5 w-3.5" /> {zh ? '导入主题 JSON' : 'Import Theme'}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={(e) => {
              void handleImportTheme(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>

        <div className="flex items-center gap-1.5">
          <select
            value={activeThemeId ?? ''}
            onChange={(e) => void setActiveThemeId(e.target.value || null)}
            className="min-w-0 flex-1 rounded border border-[var(--SmartThemeBorderColor)] bg-slate-900 px-2 py-1.5"
          >
            <option value="">{zh ? '默认暗色玻璃拟态' : 'Default Dark Glass'}</option>
            {themes.map((th) => (
              <option key={th.id} value={th.id}>
                {th.name}
              </option>
            ))}
          </select>
          {activeThemeId && (
            <>
              <button
                type="button"
                title={zh ? '恢复默认暗色' : 'Reset'}
                onClick={() => void setActiveThemeId(null)}
                className="rounded border border-[var(--SmartThemeBorderColor)] p-1.5 hover:bg-white/10"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
              <a
                href={`/api/themes/${encodeURIComponent(activeThemeId)}/export`}
                title="Export JSON"
                className="rounded border border-[var(--SmartThemeBorderColor)] p-1.5 hover:bg-white/10"
              >
                <Download className="h-3.5 w-3.5" />
              </a>
              <button
                type="button"
                title={zh ? '删除主题' : 'Delete'}
                onClick={async () => {
                  await m2Api.deleteTheme(activeThemeId);
                  await setActiveThemeId(null);
                  await refreshThemes();
                }}
                className="rounded border border-[var(--SmartThemeBorderColor)] p-1.5 text-[var(--rst-muted)] hover:bg-red-500/20 hover:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>

        {notice && (
          <div className="rounded bg-black/30 px-2 py-1 text-[11px] text-[var(--SmartThemeEmColor)]">
            {notice}
          </div>
        )}
      </div>

      <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-[var(--SmartThemeBodyColor)]">Custom CSS</span>
          <button
            type="button"
            onClick={() => void setUserCustomCss(cssDraft)}
            className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-2.5 py-1 font-medium text-slate-950"
          >
            <Save className="h-3.5 w-3.5" /> {zh ? '应用 CSS' : 'Apply CSS'}
          </button>
        </div>
        <textarea
          rows={5}
          value={cssDraft}
          onChange={(e) => setCssDraft(e.target.value)}
          placeholder="/* #chat .mes { ... } */"
          className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/35 p-2 font-mono text-[11px]"
        />
      </div>
    </div>
  );
}
