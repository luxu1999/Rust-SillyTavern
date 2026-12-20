import { useState } from 'react';
import { Plus, Trash2, Check, Save } from 'lucide-react';
import { api, type PersonaRecord } from '@/api/client';
import { useAppStore } from '@/stores/appStore';
import { useUiStore } from '@/stores/uiStore';

export function PersonasPanel() {
  const locale = useUiStore((s) => s.locale);
  const personas = useAppStore((s) => s.personas);
  const activePersonaId = useAppStore((s) => s.activePersonaId);
  const setActivePersonaId = useAppStore((s) => s.setActivePersonaId);
  const refreshPersonas = useAppStore((s) => s.refreshPersonas);

  const [editing, setEditing] = useState<PersonaRecord | null>(null);
  const zh = locale === 'zh-CN';

  const createNew = () => {
    setEditing({
      id: '',
      name: zh ? '旅者' : 'Traveler',
      avatar_file: '',
      description: '',
      is_default: personas.length === 0,
      position: 0,
      depth: 2,
      role: 0,
    });
  };

  const saveEditing = async () => {
    if (!editing) return;
    const saved = await api.upsertPersona(editing);
    await refreshPersonas();
    await setActivePersonaId(saved.id);
    setEditing(null);
  };

  return (
    <div className="space-y-3 text-xs">
      <div className="flex items-center justify-between">
        <span className="text-[var(--rst-muted)]">
          {zh ? '人设将自动注入 {{user}} 与 {{persona}}' : 'Injected into {{user}} and {{persona}}'}
        </span>
        <button
          type="button"
          onClick={createNew}
          className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-2.5 py-1 font-medium text-slate-950"
        >
          <Plus className="h-3.5 w-3.5" /> {zh ? '新建人设' : 'New Persona'}
        </button>
      </div>

      {editing && (
        <div className="space-y-2 rounded-lg border border-[var(--rst-accent)]/50 bg-black/30 p-3">
          <input
            value={editing.name}
            onChange={(e) => setEditing({ ...editing, name: e.target.value })}
            placeholder={zh ? '人设名称' : 'Persona Name'}
            className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2.5 py-1.5 font-medium"
          />
          <textarea
            rows={4}
            value={editing.description}
            onChange={(e) => setEditing({ ...editing, description: e.target.value })}
            placeholder={zh ? '描述你的角色外貌、身份与背景…' : 'Describe your persona…'}
            className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 p-2"
          />
          <div className="flex items-center justify-between">
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={editing.is_default}
                onChange={(e) => setEditing({ ...editing, is_default: e.target.checked })}
              />
              {zh ? '设为默认人设' : 'Set as default'}
            </label>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded border border-[var(--SmartThemeBorderColor)] px-2.5 py-1"
              >
                {zh ? '取消' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => void saveEditing()}
                className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-3 py-1 font-medium text-slate-950"
              >
                <Save className="h-3.5 w-3.5" /> {zh ? '保存' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {personas.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--SmartThemeBorderColor)] p-6 text-center text-[var(--rst-muted)]">
          {zh ? '还没有人设，点击上方创建一个。' : 'No personas yet.'}
        </div>
      ) : (
        <div className="space-y-2">
          {personas.map((p) => {
            const isActive = activePersonaId === p.id;
            return (
              <div
                key={p.id}
                className={[
                  'rounded-lg border p-2.5 transition',
                  isActive
                    ? 'border-[var(--rst-accent)] bg-[var(--rst-accent-soft)]'
                    : 'border-[var(--SmartThemeBorderColor)] bg-black/20',
                ].join(' ')}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => void setActivePersonaId(p.id)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-semibold"
                  >
                    {isActive && <Check className="h-3.5 w-3.5 text-[var(--rst-accent)]" />}
                    <span className="truncate">{p.name}</span>
                    {p.is_default && (
                      <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-[var(--rst-muted)]">
                        {zh ? '默认' : 'Default'}
                      </span>
                    )}
                  </button>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => setEditing(p)}
                      className="rounded px-2 py-0.5 text-[11px] hover:bg-white/10"
                    >
                      {zh ? '编辑' : 'Edit'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deletePersona(p.id);
                        await refreshPersonas();
                      }}
                      className="rounded p-1 text-[var(--rst-muted)] hover:bg-red-500/20 hover:text-red-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                {p.description && (
                  <p className="mt-1 line-clamp-2 text-[11px] text-[var(--SmartThemeEmColor)]">
                    {p.description}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
