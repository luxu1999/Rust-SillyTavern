import { useRef, useState } from 'react';
import { Upload, Download, Trash2, RotateCcw, Save, Check, X, Loader2, Palette } from 'lucide-react';
import { m2Api, type ThemePreset } from '@/api/m2Client';
import { StatusBanner, type InlineFeedback } from '@/components/StatusBanner';
import { useM2Store } from '@/stores/m2Store';
import { useUiStore } from '@/stores/uiStore';

interface PendingThemeImport {
  fileName: string;
  name: string;
  theme: ThemePreset;
  hasCustomCss: boolean;
}

export function ThemeSettingsSection() {
  const locale = useUiStore((s) => s.locale);
  const themes = useM2Store((s) => s.themes);
  const activeThemeId = useM2Store((s) => s.activeThemeId);
  const userCustomCss = useM2Store((s) => s.userCustomCss);
  const refreshThemes = useM2Store((s) => s.refreshThemes);
  const setActiveThemeId = useM2Store((s) => s.setActiveThemeId);
  const setUserCustomCss = useM2Store((s) => s.setUserCustomCss);
  const showToast = useM2Store((s) => s.showToast);

  const [cssDraft, setCssDraft] = useState(userCustomCss);
  const [pendingImport, setPendingImport] = useState<PendingThemeImport | null>(null);
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState<InlineFeedback | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const zh = locale === 'zh-CN';

  const handleSelectFile = async (file: File | undefined) => {
    if (!file) return;
    setFeedback(null);
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(zh ? '文件不是有效的主题 JSON' : 'Invalid theme JSON');
      }
      const theme = parsed as ThemePreset;
      const name = theme.name?.trim() || file.name.replace(/\.json$/i, '');
      const hasCustomCss = typeof theme.custom_css === 'string' && theme.custom_css.trim().length > 0;
      setPendingImport({ fileName: file.name, name, theme, hasCustomCss });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setPendingImport(null);
      setFeedback({ kind: 'error', text: zh ? `主题解析失败：${msg}` : `Parse failed: ${msg}` });
      showToast(zh ? `主题解析失败：${msg}` : `Theme parse failed: ${msg}`, 'error');
    }
  };

  const handleConfirmImport = async () => {
    if (!pendingImport || importing) return;
    setImporting(true);
    setFeedback(null);
    try {
      const cleanName = pendingImport.name.trim() || pendingImport.fileName.replace(/\.json$/i, '');
      const saved = await m2Api.importTheme(cleanName, pendingImport.theme);
      await refreshThemes();
      await setActiveThemeId(saved.id);
      setPendingImport(null);
      const msg = zh
        ? `导入成功！已应用主题「${saved.name}」`
        : `Imported & applied theme "${saved.name}"`;
      setFeedback({ kind: 'success', text: msg });
      showToast(msg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'error', text: zh ? `导入失败：${msg}` : `Import failed: ${msg}` });
      showToast(zh ? `主题导入失败：${msg}` : `Theme import failed: ${msg}`, 'error');
    } finally {
      setImporting(false);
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
              const file = e.target.files?.[0];
              e.target.value = '';
              void handleSelectFile(file);
            }}
          />
        </div>

        {/* Pending Theme Import Confirmation */}
        {pendingImport && (
          <div className="space-y-2 rounded-lg border border-[var(--rst-accent)] bg-[var(--rst-accent-soft)] p-3">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
              <Palette className="h-4 w-4 shrink-0 text-[var(--rst-accent)]" />
              <span className="truncate">
                {zh ? '待导入主题：' : 'Ready to import: '}
                {pendingImport.fileName}
              </span>
            </div>
            <div className="text-[11px] text-[var(--SmartThemeEmColor)]">
              {pendingImport.hasCustomCss
                ? zh
                  ? '检测到 SmartTheme 配色变量与内嵌 Custom CSS'
                  : 'Includes SmartTheme colors + Custom CSS'
                : zh
                  ? '检测到 SmartTheme 配色方案'
                  : 'SmartTheme color scheme detected'}
            </div>
            <label className="block space-y-1">
              <span className="text-[11px] text-[var(--rst-muted)]">
                {zh ? '主题名称（可修改）' : 'Theme Name'}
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
                    ? '应用中…'
                    : 'Applying…'
                  : zh
                    ? '确认导入并应用'
                    : 'Confirm Import'}
              </button>
            </div>
          </div>
        )}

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

        <StatusBanner feedback={feedback} onDismiss={() => setFeedback(null)} />
      </div>

      <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-[var(--SmartThemeBodyColor)]">Custom CSS</span>
          <button
            type="button"
            onClick={async () => {
              await setUserCustomCss(cssDraft);
              showToast(zh ? 'Custom CSS 已保存并应用' : 'Custom CSS applied', 'success');
            }}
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
