import { useRef, useState } from 'react';
import {
  Plus,
  Trash2,
  Check,
  Save,
  Upload,
  Download,
  X,
  FileJson,
  Loader2,
  Globe,
  ExternalLink,
  Edit3,
} from 'lucide-react';
import { api, type PersonaRecord } from '@/api/client';
import { StatusBanner, type InlineFeedback } from '@/components/StatusBanner';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useUiStore } from '@/stores/uiStore';

interface PendingPersonaImport {
  fileName: string;
  items: PersonaRecord[];
}

const POSITION_OPTIONS_ZH: Array<{ value: number; label: string }> = [
  { value: 0, label: '主提示词中 (IN_PROMPT)' },
  { value: 2, label: '作者注释前 (TOP_AN)' },
  { value: 3, label: '作者注释后 (BOTTOM_AN)' },
  { value: 4, label: '指定聊天深度 (@D)' },
  { value: 9, label: '仅提供 {{user}} 名字，不注入描述' },
];

const POSITION_OPTIONS_EN: Array<{ value: number; label: string }> = [
  { value: 0, label: 'In Prompt (IN_PROMPT)' },
  { value: 2, label: "Top of Author's Note" },
  { value: 3, label: "Bottom of Author's Note" },
  { value: 4, label: 'At Depth (@D)' },
  { value: 9, label: 'None (Name Only)' },
];

function decodeBase64Utf8(b64: string): string {
  const cleaned = b64.replace(/\s+/g, '');
  const bin = atob(cleaned);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

/** Extracts SillyTavern `ccv3` or `chara` tEXt chunk from a PNG file if present. */
function extractCardJsonFromPng(buf: ArrayBuffer): Record<string, unknown> | null {
  const bytes = new Uint8Array(buf);
  if (bytes.length < 16 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
    return null;
  }
  const view = new DataView(buf);
  let pos = 8;
  let charaB64: string | null = null;
  let ccv3B64: string | null = null;

  while (pos + 12 <= bytes.length) {
    const len = view.getUint32(pos, false);
    const type = String.fromCharCode(
      bytes[pos + 4],
      bytes[pos + 5],
      bytes[pos + 6],
      bytes[pos + 7],
    );
    const dataStart = pos + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > bytes.length) break;

    if (type === 'tEXt') {
      let nul = -1;
      for (let i = dataStart; i < dataEnd; i += 1) {
        if (bytes[i] === 0) {
          nul = i;
          break;
        }
      }
      if (nul > dataStart) {
        const keyword = new TextDecoder('latin1').decode(bytes.subarray(dataStart, nul)).toLowerCase();
        const text = new TextDecoder('latin1').decode(bytes.subarray(nul + 1, dataEnd));
        if (keyword === 'ccv3') ccv3B64 = text;
        else if (keyword === 'chara') charaB64 = text;
      }
    }
    if (type === 'IEND') break;
    pos = dataEnd + 4;
  }

  const chosen = ccv3B64 || charaB64;
  if (!chosen) return null;
  try {
    const parsed = JSON.parse(decodeBase64Utf8(chosen)) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0xac00 && code <= 0xd7af)
    ) {
      cjk += 1;
    } else {
      other += 1;
    }
  }
  return Math.ceil(cjk * 1.45 + other / 4);
}

export function PersonasPanel() {
  const locale = useUiStore((s) => s.locale);
  const openWorldbookEditor = useUiStore((s) => s.openWorldbookEditor);
  const personas = useAppStore((s) => s.personas);
  const worldbooks = useAppStore((s) => s.worldbooks);
  const activePersonaId = useAppStore((s) => s.activePersonaId);
  const setActivePersonaId = useAppStore((s) => s.setActivePersonaId);
  const refreshPersonas = useAppStore((s) => s.refreshPersonas);
  const showToast = useM2Store((s) => s.showToast);

  const [editing, setEditing] = useState<PersonaRecord | null>(null);
  const [pendingImport, setPendingImport] = useState<PendingPersonaImport | null>(null);
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState<InlineFeedback | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const zh = locale === 'zh-CN';

  const resolveWorldbookIdByName = (nameOrId: unknown): string | null => {
    if (typeof nameOrId !== 'string' || !nameOrId.trim()) return null;
    const clean = nameOrId.trim();
    const found = worldbooks.find(
      (w) => w.id === clean || w.name.trim().toLowerCase() === clean.toLowerCase(),
    );
    return found ? found.id : clean;
  };

  const createNew = () => {
    setFeedback(null);
    setEditing({
      id: '',
      name: zh ? '旅者' : 'Traveler',
      avatar_file: '',
      description: '',
      is_default: personas.length === 0,
      position: 0,
      depth: 2,
      role: 0,
      lorebook_id: null,
    });
  };

  const saveEditing = async () => {
    if (!editing) return;
    try {
      const saved = await api.upsertPersona(editing);
      await refreshPersonas();
      await setActivePersonaId(saved.id);
      setEditing(null);
      const msg = zh ? `人设「${saved.name}」已保存并启用` : `Saved & activated "${saved.name}"`;
      setFeedback({ kind: 'success', text: msg });
      showToast(msg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'error', text: msg });
      showToast(msg, 'error');
    }
  };

  const handleSelectImportFile = async (file: File | undefined) => {
    if (!file) return;
    setFeedback(null);
    try {
      const lowerName = file.name.toLowerCase();
      const baseName = file.name.replace(/\.(json|png|txt|md)$/i, '') || (zh ? '导入人设' : 'Imported Persona');

      // 1. PNG character card -> convert to Persona
      if (lowerName.endsWith('.png')) {
        const buf = await file.arrayBuffer();
        const cardObj = extractCardJsonFromPng(buf);
        if (!cardObj) {
          throw new Error(
            zh
              ? '该 PNG 中未检测到 SillyTavern 角色卡元数据 (chara/ccv3)'
              : 'No SillyTavern character card metadata found in PNG',
          );
        }
        const dataObj =
          cardObj.data && typeof cardObj.data === 'object'
            ? (cardObj.data as Record<string, unknown>)
            : cardObj;
        const name = typeof dataObj.name === 'string' && dataObj.name.trim() ? dataObj.name.trim() : baseName;
        const descParts = [
          typeof dataObj.description === 'string' ? dataObj.description.trim() : '',
          typeof dataObj.personality === 'string' && dataObj.personality.trim()
            ? `Personality: ${dataObj.personality.trim()}`
            : '',
        ].filter(Boolean);
        setPendingImport({
          fileName: file.name,
          items: [
            {
              id: '',
              name,
              avatar_file: '',
              description: descParts.join('\n\n'),
              is_default: personas.length === 0,
              position: 0,
              depth: 2,
              role: 0,
              lorebook_id: null,
            },
          ],
        });
        return;
      }

      // 2. Plain text / Markdown -> single Persona
      if (lowerName.endsWith('.txt') || lowerName.endsWith('.md')) {
        const text = (await file.text()).trim();
        if (!text) {
          throw new Error(zh ? '文本文件为空' : 'Text file is empty');
        }
        setPendingImport({
          fileName: file.name,
          items: [
            {
              id: '',
              name: baseName,
              avatar_file: '',
              description: text,
              is_default: personas.length === 0,
              position: 0,
              depth: 2,
              role: 0,
              lorebook_id: null,
            },
          ],
        });
        return;
      }

      // 3. JSON: supports Official ST personas_YYYYMMDD.json backup, array, single Persona, or Character Card JSON
      const rawText = await file.text();
      const parsed = JSON.parse(rawText) as unknown;
      const items: PersonaRecord[] = [];

      const coerceRecord = (obj: Record<string, unknown>, fallbackName: string, isDef = false): PersonaRecord => ({
        id: '',
        name:
          typeof obj.name === 'string' && obj.name.trim()
            ? obj.name.trim()
            : fallbackName,
        avatar_file: typeof obj.avatar_file === 'string' ? obj.avatar_file : '',
        description: typeof obj.description === 'string' ? obj.description : '',
        is_default: typeof obj.is_default === 'boolean' ? obj.is_default : isDef,
        position: typeof obj.position === 'number' ? obj.position : 0,
        depth: typeof obj.depth === 'number' ? obj.depth : 2,
        role: typeof obj.role === 'number' ? obj.role : 0,
        lorebook_id: resolveWorldbookIdByName(obj.lorebook_id ?? obj.lorebook),
      });

      if (Array.isArray(parsed)) {
        for (let i = 0; i < parsed.length; i += 1) {
          const entry = parsed[i];
          if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
            items.push(
              coerceRecord(
                entry as Record<string, unknown>,
                `${baseName} #${i + 1}`,
                personas.length === 0 && i === 0,
              ),
            );
          }
        }
      } else if (parsed && typeof parsed === 'object') {
        const root = parsed as Record<string, unknown>;

        // Official SillyTavern Persona Backup JSON: { personas: { avatarKey: name }, persona_descriptions: { avatarKey: { description, position, depth, role, lorebook } }, default_persona }
        if (
          root.personas &&
          typeof root.personas === 'object' &&
          !Array.isArray(root.personas)
        ) {
          const nameMap = root.personas as Record<string, unknown>;
          const descMap =
            root.persona_descriptions &&
            typeof root.persona_descriptions === 'object' &&
            !Array.isArray(root.persona_descriptions)
              ? (root.persona_descriptions as Record<string, unknown>)
              : {};
          const defaultKey = typeof root.default_persona === 'string' ? root.default_persona : '';
          const allKeys = Array.from(new Set([...Object.keys(nameMap), ...Object.keys(descMap)]));
          for (const key of allKeys) {
            const pName =
              typeof nameMap[key] === 'string' && nameMap[key].trim()
                ? (nameMap[key] as string).trim()
                : key.replace(/\.[^.]+$/, '') || baseName;
            const dObj =
              descMap[key] && typeof descMap[key] === 'object' && !Array.isArray(descMap[key])
                ? (descMap[key] as Record<string, unknown>)
                : {};
            items.push({
              id: '',
              name: pName,
              avatar_file: '',
              description: typeof dObj.description === 'string' ? dObj.description : '',
              is_default: Boolean(defaultKey && key === defaultKey),
              position: typeof dObj.position === 'number' ? dObj.position : 0,
              depth: typeof dObj.depth === 'number' ? dObj.depth : 2,
              role: typeof dObj.role === 'number' ? dObj.role : 0,
              lorebook_id: resolveWorldbookIdByName(dObj.lorebook),
            });
          }
        } else if (root.data && typeof root.data === 'object' && !Array.isArray(root.data)) {
          // SillyTavern Character Card v2/v3 JSON converted into a Persona
          const d = root.data as Record<string, unknown>;
          items.push(coerceRecord(d, baseName, personas.length === 0));
        } else if ('name' in root || 'description' in root) {
          items.push(coerceRecord(root, baseName, personas.length === 0));
        }
      }

      if (items.length === 0) {
        throw new Error(
          zh
            ? '未识别到有效的人设字段（支持酒馆 personas 备份 JSON、单个人设 JSON、角色卡 PNG/JSON 或 TXT/MD）'
            : 'No valid persona records found in file',
        );
      }

      setPendingImport({ fileName: file.name, items });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setPendingImport(null);
      setFeedback({ kind: 'error', text: zh ? `解析失败：${msg}` : `Parse failed: ${msg}` });
      showToast(zh ? `人设导入失败：${msg}` : `Persona import failed: ${msg}`, 'error');
    }
  };

  const handleConfirmImport = async () => {
    if (!pendingImport || importing) return;
    setImporting(true);
    setFeedback(null);
    try {
      let lastSaved: PersonaRecord | null = null;
      let defaultSaved: PersonaRecord | null = null;
      for (const item of pendingImport.items) {
        const saved = await api.upsertPersona(item);
        lastSaved = saved;
        if (saved.is_default) defaultSaved = saved;
      }
      await refreshPersonas();
      const target = defaultSaved ?? lastSaved;
      if (target && !activePersonaId) {
        await setActivePersonaId(target.id);
      }
      const count = pendingImport.items.length;
      setPendingImport(null);
      const msg = zh
        ? `成功导入 ${count} 个用户人设！`
        : `Imported ${count} persona(s)!`;
      setFeedback({ kind: 'success', text: msg });
      showToast(msg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'error', text: msg });
      showToast(msg, 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleExportBackup = () => {
    const personasMap: Record<string, string> = {};
    const descriptionsMap: Record<string, Record<string, unknown>> = {};
    let defaultKey = '';
    for (const p of personas) {
      const key = p.avatar_file || `${p.id}.png`;
      personasMap[key] = p.name;
      const wbName = p.lorebook_id
        ? (worldbooks.find((w) => w.id === p.lorebook_id)?.name ?? p.lorebook_id)
        : '';
      descriptionsMap[key] = {
        description: p.description,
        position: p.position,
        depth: p.depth,
        role: p.role,
        ...(wbName ? { lorebook: wbName } : {}),
      };
      if (p.is_default && !defaultKey) {
        defaultKey = key;
      }
    }
    const payload = JSON.stringify(
      {
        personas: personasMap,
        persona_descriptions: descriptionsMap,
        default_persona: defaultKey,
      },
      null,
      2,
    );
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `personas_${stamp}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(
      zh ? `已导出 ${personas.length} 个人设（兼容原版酒馆备份格式）` : `Exported ${personas.length} persona(s)`,
      'success',
    );
  };

  const fieldCls =
    'w-full rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2.5 py-1.5 text-xs text-[var(--SmartThemeBodyColor)] focus:border-[var(--rst-accent)] focus:outline-none';

  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[var(--rst-muted)]">
          {zh ? '人设将自动注入 {{user}} 与 {{persona}}' : 'Injected into {{user}} and {{persona}}'}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={createNew}
            className="inline-flex items-center gap-1 rounded-md bg-[var(--rst-accent)] px-2.5 py-1.5 font-semibold text-white hover:brightness-110"
          >
            <Plus className="h-3.5 w-3.5" /> {zh ? '新建人设' : 'New'}
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            title={
              zh
                ? '支持原版酒馆 personas 备份 JSON、单个人设 JSON、角色卡 PNG/JSON 或 TXT/MD'
                : 'Import SillyTavern personas JSON backup, single JSON, PNG card, or TXT/MD'
            }
            className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2.5 py-1.5 font-medium text-[var(--SmartThemeBodyColor)] hover:border-[var(--rst-accent)] hover:text-[var(--rst-accent)]"
          >
            <Upload className="h-3.5 w-3.5" /> {zh ? '导入人设' : 'Import'}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,.png,.txt,.md"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              void handleSelectImportFile(file);
            }}
          />
          {personas.length > 0 && (
            <button
              type="button"
              onClick={handleExportBackup}
              title={zh ? '导出为原版酒馆兼容的 personas_*.json 备份' : 'Export SillyTavern personas backup JSON'}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2 py-1.5 text-[var(--rst-muted)] hover:border-[var(--rst-accent)] hover:text-[var(--SmartThemeBodyColor)]"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{zh ? '导出备份' : 'Backup'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Pending Persona Import Confirmation */}
      {pendingImport && (
        <div className="space-y-2 rounded-xl border border-[var(--rst-accent)] bg-[var(--rst-accent-soft)] p-3">
          <div className="flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
            <FileJson className="h-4 w-4 shrink-0 text-[var(--rst-accent)]" />
            <span className="truncate">
              {zh
                ? `待导入人设：${pendingImport.fileName}（共 ${pendingImport.items.length} 项）`
                : `Ready to import ${pendingImport.items.length} persona(s) from ${pendingImport.fileName}`}
            </span>
          </div>
          <ul className="max-h-28 space-y-0.5 overflow-y-auto text-[11px] text-[var(--SmartThemeEmColor)]">
            {pendingImport.items.map((it, idx) => (
              <li key={idx} className="truncate">
                • <strong>{it.name}</strong>
                {it.description
                  ? ` — ${it.description.replace(/\s+/g, ' ').slice(0, 60)}`
                  : zh
                    ? '（无描述）'
                    : ' (no description)'}
              </li>
            ))}
          </ul>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={importing}
              onClick={() => setPendingImport(null)}
              className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2.5 py-1 hover:border-[var(--rst-accent)]"
            >
              <X className="h-3.5 w-3.5" /> {zh ? '取消' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={importing}
              onClick={() => void handleConfirmImport()}
              className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-3 py-1 font-semibold text-white hover:brightness-110 disabled:opacity-50"
            >
              {importing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              {importing ? (zh ? '导入中…' : 'Importing…') : zh ? '确认导入人设' : 'Confirm Import'}
            </button>
          </div>
        </div>
      )}

      <StatusBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

      {/* Persona Editor */}
      {editing && (
        <div className="space-y-2.5 rounded-xl border border-[var(--rst-accent)]/60 bg-[var(--rst-card-bg)] p-3">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[var(--SmartThemeBodyColor)]">
              {editing.id ? (zh ? '编辑用户人设' : 'Edit Persona') : zh ? '新建用户人设' : 'New Persona'}
            </span>
            <span className="font-mono text-[10px] text-[var(--rst-muted)]">
              {editing.description.length} {zh ? '字' : 'c'} · ~{estimateTokens(editing.description)} tok
            </span>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] text-[var(--rst-muted)]">{zh ? '人设名称 ({{user}})' : 'Persona Name'}</span>
            <input
              value={editing.name}
              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              placeholder={zh ? '如：魔王 / 旅者' : 'Persona Name'}
              className={`${fieldCls} font-medium`}
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-[var(--rst-muted)]">{zh ? '人设描述 ({{persona}})' : 'Persona Description'}</span>
            <textarea
              rows={5}
              value={editing.description}
              onChange={(e) => setEditing({ ...editing, description: e.target.value })}
              placeholder={zh ? '描述你的角色外貌、身份、性格与背景…' : 'Describe your persona…'}
              className={`${fieldCls} leading-relaxed`}
            />
          </label>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className="block space-y-1 sm:col-span-2">
              <span className="text-[11px] text-[var(--rst-muted)]">{zh ? '注入位置' : 'Position'}</span>
              <select
                value={editing.position}
                onChange={(e) => setEditing({ ...editing, position: Number(e.target.value) })}
                className={fieldCls}
              >
                {(zh ? POSITION_OPTIONS_ZH : POSITION_OPTIONS_EN).map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] text-[var(--rst-muted)]">{zh ? '深度 (@D)' : 'Depth'}</span>
              <input
                type="number"
                min={0}
                max={999}
                disabled={editing.position !== 4}
                value={editing.depth}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    depth: Math.max(0, Math.min(999, Number(e.target.value) || 0)),
                  })
                }
                className={`${fieldCls} font-mono disabled:opacity-45`}
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-[11px] text-[var(--rst-muted)]">{zh ? '注入角色 (Role)' : 'Role'}</span>
              <select
                value={editing.role}
                onChange={(e) => setEditing({ ...editing, role: Number(e.target.value) })}
                className={fieldCls}
              >
                <option value={0}>System</option>
                <option value={1}>User</option>
                <option value={2}>Assistant</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] text-[var(--rst-muted)]">
                {zh ? '人设专属世界书（可选）' : 'Persona Lorebook (Optional)'}
              </span>
              <select
                value={editing.lorebook_id ?? ''}
                onChange={(e) =>
                  setEditing({ ...editing, lorebook_id: e.target.value.trim() || null })
                }
                className={fieldCls}
              >
                <option value="">{zh ? '— 不绑定世界书 —' : '— None —'}</option>
                {worldbooks.map((wb) => (
                  <option key={wb.id} value={wb.id}>
                    {wb.name} ({wb.entry_count})
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--SmartThemeBodyColor)]">
              <input
                type="checkbox"
                checked={editing.is_default}
                onChange={(e) => setEditing({ ...editing, is_default: e.target.checked })}
              />
              {zh ? '设为全局默认人设' : 'Set as global default'}
            </label>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2.5 py-1 hover:border-[var(--rst-accent)]"
              >
                {zh ? '取消' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => void saveEditing()}
                className="inline-flex items-center gap-1 rounded-md bg-[var(--rst-accent)] px-3 py-1 font-semibold text-white hover:brightness-110"
              >
                <Save className="h-3.5 w-3.5" /> {zh ? '保存并启用' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Personas List */}
      {personas.length === 0 ? (
        <div className="space-y-2 rounded-xl border border-dashed border-[var(--SmartThemeBorderColor)] p-6 text-center text-[var(--rst-muted)]">
          <div>
            {zh
              ? '还没有用户人设。可点击上方「新建人设」，或点「导入人设」直接导入原版酒馆导出的 personas_*.json / 角色卡 PNG / TXT。'
              : 'No personas yet. Create one or import a SillyTavern personas JSON / PNG / TXT file.'}
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {personas.map((p) => {
            const isActive = activePersonaId === p.id;
            const boundWb = p.lorebook_id
              ? worldbooks.find((w) => w.id === p.lorebook_id || w.name === p.lorebook_id)
              : null;
            return (
              <div
                key={p.id}
                className={[
                  'rounded-xl border p-2.5 transition',
                  isActive
                    ? 'border-[var(--rst-accent)] bg-[var(--rst-accent-soft)]'
                    : 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)]',
                ].join(' ')}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => void setActivePersonaId(p.id)}
                    className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-left font-semibold text-[var(--SmartThemeBodyColor)]"
                  >
                    {isActive && <Check className="h-3.5 w-3.5 text-[var(--rst-accent)]" />}
                    <span className="truncate">{p.name}</span>
                    {p.is_default && (
                      <span className="rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] px-1.5 py-0.5 text-[10px] font-normal text-[var(--rst-muted)]">
                        {zh ? '默认' : 'Default'}
                      </span>
                    )}
                    {boundWb && (
                      <span className="inline-flex items-center gap-0.5 rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-normal text-emerald-600 dark:text-emerald-400">
                        <Globe className="h-2.5 w-2.5" />
                        {boundWb.name}
                      </span>
                    )}
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    {boundWb && (
                      <button
                        type="button"
                        title={zh ? '打开编辑该人设绑定的世界书' : 'Edit bound worldbook'}
                        onClick={() => openWorldbookEditor(boundWb.id)}
                        className="rounded p-1 text-emerald-600 hover:bg-[var(--rst-bar-bg)] dark:text-emerald-400"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setEditing({ ...p })}
                      className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-[var(--SmartThemeBodyColor)] hover:bg-[var(--rst-bar-bg)]"
                    >
                      <Edit3 className="h-3 w-3" />
                      {zh ? '编辑' : 'Edit'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!window.confirm(zh ? `确定删除人设「${p.name}」吗？` : `Delete "${p.name}"?`)) {
                          return;
                        }
                        await api.deletePersona(p.id);
                        await refreshPersonas();
                      }}
                      className="rounded p-1 text-[var(--rst-muted)] hover:bg-red-500/20 hover:text-red-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                {p.description && (
                  <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[var(--rst-muted)]">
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
