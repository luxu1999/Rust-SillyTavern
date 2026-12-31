import { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Camera,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Link2,
  Loader2,
  MessageSquare,
  Plus,
  Regex,
  Save,
  ShieldAlert,
  Smile,
  Sparkles,
  Star,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { api, type CharacterCard, type StoredCharacter } from '@/api/client';
import { StatusBanner, type InlineFeedback } from '@/components/StatusBanner';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useUiStore } from '@/stores/uiStore';

type EditorTab = 'basic' | 'advanced' | 'links';

interface DepthPromptExt {
  prompt: string;
  depth: number;
  role: 'system' | 'user' | 'assistant';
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

function readDepthPrompt(card: CharacterCard): DepthPromptExt {
  const raw = card.data.extensions?.depth_prompt;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    const rawRole = obj.role;
    const role: DepthPromptExt['role'] =
      rawRole === 1 || rawRole === 'user'
        ? 'user'
        : rawRole === 2 || rawRole === 'assistant'
          ? 'assistant'
          : 'system';
    const depthNum = Number(obj.depth);
    return {
      prompt: typeof obj.prompt === 'string' ? obj.prompt : '',
      depth: Number.isFinite(depthNum) ? Math.max(0, Math.min(999, Math.floor(depthNum))) : 4,
      role,
    };
  }
  return { prompt: '', depth: 4, role: 'system' };
}

function getEmbeddedBookInfo(card: CharacterCard): { name: string; count: number } | null {
  const raw = card.data.character_book;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const entries = obj.entries;
  const count = Array.isArray(entries)
    ? entries.length
    : entries && typeof entries === 'object'
      ? Object.keys(entries as Record<string, unknown>).length
      : 0;
  const name =
    typeof obj.name === 'string' && obj.name.trim()
      ? obj.name.trim()
      : `${card.data.name || 'Character'} Lorebook`;
  return { name, count };
}

function readStringArrayExt(card: CharacterCard, key: string): string[] {
  const raw = card.data.extensions?.[key];
  if (!Array.isArray(raw)) return [];
  return raw.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
}

interface CharacterEditorViewProps {
  character: StoredCharacter;
  onChange: (next: StoredCharacter) => void;
  onBack: () => void;
  onSaved: (saved: StoredCharacter) => void;
  onDuplicated: (copy: StoredCharacter) => void;
  onDeleted: (id: string) => void;
}

export function CharacterEditorView({
  character,
  onChange,
  onBack,
  onSaved,
  onDuplicated,
  onDeleted,
}: CharacterEditorViewProps) {
  const locale = useUiStore((s) => s.locale);
  const closeDrawer = useUiStore((s) => s.closeDrawer);
  const toggleDrawer = useUiStore((s) => s.toggleDrawer);
  const openWorldbookEditor = useUiStore((s) => s.openWorldbookEditor);
  const zh = locale === 'zh-CN';

  const worldbooks = useAppStore((s) => s.worldbooks);
  const personas = useAppStore((s) => s.personas);
  const activeChat = useAppStore((s) => s.activeChat);
  const refreshCharacters = useAppStore((s) => s.refreshCharacters);
  const refreshWorldbooks = useAppStore((s) => s.refreshWorldbooks);
  const selectCharacterAndOpenChat = useAppStore((s) => s.selectCharacterAndOpenChat);
  const syncActiveCharacter = useAppStore((s) => s.syncActiveCharacter);
  const setChatLorebook = useAppStore((s) => s.setChatLorebook);
  const showToast = useM2Store((s) => s.showToast);

  const [tab, setTab] = useState<EditorTab>('basic');
  const [notesExpanded, setNotesExpanded] = useState(
    Boolean(character.card.data.creator_notes?.trim()),
  );
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [extractingLore, setExtractingLore] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [feedback, setFeedback] = useState<InlineFeedback | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  const d = character.card.data;
  const embeddedBook = useMemo(() => getEmbeddedBookInfo(character.card), [character.card]);
  const depthPrompt = useMemo(() => readDepthPrompt(character.card), [character.card]);

  const linkedWorldName =
    typeof d.extensions?.world === 'string' ? d.extensions.world.trim() : '';
  const extraWorldNames = useMemo(
    () => readStringArrayExt(character.card, 'extra_worlds'),
    [character.card],
  );
  const disableEmbeddedBook = d.extensions?.rst_disable_embedded_book === true;
  const linkedPersonaId =
    typeof d.extensions?.rst_linked_persona_id === 'string'
      ? d.extensions.rst_linked_persona_id.trim()
      : '';
  const cardRegexCount = Array.isArray(d.extensions?.regex_scripts)
    ? d.extensions.regex_scripts.length
    : 0;

  const matchedPrimaryWb = useMemo(
    () =>
      worldbooks.find(
        (w) =>
          w.id === linkedWorldName ||
          w.name.trim().toLowerCase() === linkedWorldName.toLowerCase(),
      ) ?? null,
    [worldbooks, linkedWorldName],
  );

  const activeChatWorldName =
    typeof activeChat?.header.chat_metadata?.world_info === 'string'
      ? activeChat.header.chat_metadata.world_info.trim()
      : '';
  const matchedChatWb = useMemo(
    () =>
      worldbooks.find(
        (w) =>
          w.id === activeChatWorldName ||
          w.name.trim().toLowerCase() === activeChatWorldName.toLowerCase(),
      ) ?? null,
    [worldbooks, activeChatWorldName],
  );

  const hasCharLore = Boolean(
    matchedPrimaryWb ||
      linkedWorldName ||
      extraWorldNames.length > 0 ||
      (embeddedBook && embeddedBook.count > 0 && !disableEmbeddedBook),
  );

  const totalCardTokens = useMemo(
    () =>
      estimateTokens(
        [
          d.description,
          d.personality,
          d.scenario,
          d.mes_example,
          d.system_prompt,
          d.post_history_instructions,
          depthPrompt.prompt,
        ].join('\n'),
      ),
    [
      d.description,
      d.personality,
      d.scenario,
      d.mes_example,
      d.system_prompt,
      d.post_history_instructions,
      depthPrompt.prompt,
    ],
  );

  const patchData = (patch: Partial<typeof d>) => {
    setDirty(true);
    onChange({
      ...character,
      name: patch.name ?? character.name,
      tags: patch.tags ?? character.tags,
      card: {
        ...character.card,
        data: { ...d, ...patch },
      },
    });
  };

  const patchExtensions = (extPatch: Record<string, unknown>) => {
    setDirty(true);
    const nextExt: Record<string, unknown> = { ...(d.extensions ?? {}) };
    for (const [k, v] of Object.entries(extPatch)) {
      if (v === undefined || v === null) {
        delete nextExt[k];
      } else {
        nextExt[k] = v;
      }
    }
    onChange({
      ...character,
      card: {
        ...character.card,
        data: { ...d, extensions: nextExt },
      },
    });
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      const saved = await api.updateCharacter(character.id, {
        card: character.card,
        is_favorite: character.is_favorite,
      });
      await refreshCharacters();
      syncActiveCharacter(saved);
      setDirty(false);
      onSaved(saved);
      const msg = zh ? `角色卡「${saved.name}」已保存` : `Saved "${saved.name}"`;
      setFeedback({ kind: 'success', text: msg });
      showToast(msg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'error', text: msg });
      showToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleFavorite = async () => {
    const nextFav = !character.is_favorite;
    onChange({ ...character, is_favorite: nextFav });
    try {
      const saved = await api.updateCharacter(character.id, { is_favorite: nextFav });
      await refreshCharacters();
      syncActiveCharacter(saved);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleUploadAvatar = async (file: File | undefined) => {
    if (!file) return;
    setUploadingAvatar(true);
    setFeedback(null);
    try {
      const updated = await api.uploadCharacterAvatar(character.id, file);
      await refreshCharacters();
      syncActiveCharacter(updated);
      onChange({ ...character, avatar_file: updated.avatar_file });
      const msg = zh ? '角色头像已更新' : 'Avatar updated';
      setFeedback({ kind: 'success', text: msg });
      showToast(msg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'error', text: zh ? `更换头像失败：${msg}` : `Avatar failed: ${msg}` });
      showToast(msg, 'error');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleExtractEmbeddedLorebook = async () => {
    if (extractingLore) return;
    setExtractingLore(true);
    setFeedback(null);
    try {
      const res = await api.importCharacterLorebook(character.id);
      await Promise.all([refreshWorldbooks(), refreshCharacters()]);
      syncActiveCharacter(res.character);
      onChange(res.character);
      setDirty(false);
      const count = Object.keys(res.worldbook.worldbook.entries).length;
      const msg = res.already_existed
        ? zh
          ? `世界书库中已存在「${res.worldbook.name}」，已自动关联绑定（${count} 条）`
          : `Linked existing "${res.worldbook.name}" (${count} entries)`
        : zh
          ? `已提取卡内世界书「${res.worldbook.name}」（${count} 条）到世界书库并完成绑定，可随时点开编辑`
          : `Extracted & linked "${res.worldbook.name}" (${count} entries)`;
      setFeedback({ kind: 'success', text: msg });
      showToast(msg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'error', text: msg });
      showToast(msg, 'error');
    } finally {
      setExtractingLore(false);
    }
  };

  const handleDuplicate = async () => {
    try {
      const copy = await api.duplicateCharacter(character.id);
      await refreshCharacters();
      const msg = zh ? `已复制角色卡：${copy.name}` : `Duplicated: ${copy.name}`;
      showToast(msg, 'success');
      onDuplicated(copy);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleDelete = async () => {
    if (
      !window.confirm(
        zh
          ? `确定永久删除角色卡「${character.name}」吗？（不会删除历史聊天记录）`
          : `Delete character "${character.name}"?`,
      )
    ) {
      return;
    }
    try {
      await api.deleteCharacter(character.id);
      await refreshCharacters();
      showToast(zh ? `已删除角色卡「${character.name}」` : `Deleted "${character.name}"`, 'info');
      onDeleted(character.id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const fieldCls =
    'w-full rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2.5 py-1.5 text-xs text-[var(--SmartThemeBodyColor)] focus:border-[var(--rst-accent)] focus:outline-none';

  return (
    <div className="space-y-3 text-xs">
      {/* Top Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2.5 py-1 text-[var(--SmartThemeBodyColor)] hover:border-[var(--rst-accent)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          {zh ? '返回列表' : 'Back'}
        </button>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={async () => {
              await selectCharacterAndOpenChat(character.id);
              closeDrawer();
            }}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2.5 py-1 text-[var(--SmartThemeBodyColor)] hover:border-[var(--rst-accent)] hover:text-[var(--rst-accent)]"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            {zh ? '进入聊天' : 'Chat'}
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1 rounded-md bg-[var(--rst-accent)] px-3 py-1 font-semibold text-white hover:brightness-110 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            {dirty ? (zh ? '保存修改 *' : 'Save *') : zh ? '保存' : 'Save'}
          </button>
        </div>
      </div>

      {/* Character Identity Card + Official SillyTavern Action Toolbar */}
      <div className="rounded-xl border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-3">
        <div className="flex items-start gap-3">
          {/* Avatar with click-to-change */}
          <div className="relative shrink-0">
            <button
              type="button"
              disabled={uploadingAvatar}
              title={zh ? '点击更换角色头像 (PNG/JPG/WebP)' : 'Click to change avatar'}
              onClick={() => avatarInputRef.current?.click()}
              className="group relative block h-20 w-20 overflow-hidden rounded-xl border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)]"
            >
              {character.avatar_file ? (
                <img
                  src={`/api/thumbnails/${encodeURIComponent(character.avatar_file)}`}
                  alt={character.name}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-lg font-bold text-[var(--rst-muted)]">
                  {(character.name || '?').slice(0, 2)}
                </div>
              )}
              <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-white opacity-0 transition group-hover:opacity-100">
                {uploadingAvatar ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <Camera className="h-5 w-5" />
                )}
              </span>
            </button>
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                void handleUploadAvatar(file);
              }}
            />
          </div>

          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="truncate text-sm font-bold text-[var(--SmartThemeBodyColor)]">
                {character.name || (zh ? '未命名角色' : 'Unnamed')}
              </h3>
              <span className="rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--rst-muted)]">
                {character.spec_version}
              </span>
              <span
                title={zh ? '角色卡核心定义估算 Token 总数' : 'Estimated tokens across character definitions'}
                className="rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--rst-muted)]"
              >
                ~{totalCardTokens} tok
              </span>
            </div>

            {/* Official ST-style Icon Action Bar */}
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                title={zh ? '收藏 / 取消收藏角色卡' : 'Toggle Favorite'}
                onClick={() => void handleToggleFavorite()}
                className={[
                  'inline-flex h-8 w-8 items-center justify-center rounded-lg border transition',
                  character.is_favorite
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-500'
                    : 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] text-[var(--rst-muted)] hover:border-[var(--rst-accent)] hover:text-[var(--SmartThemeBodyColor)]',
                ].join(' ')}
              >
                <Star className={`h-4 w-4 ${character.is_favorite ? 'fill-amber-400' : ''}`} />
              </button>

              <button
                type="button"
                title={zh ? '高级定义（性格/场景/示例对话/系统提示词/深度提示词）' : 'Advanced Definitions'}
                onClick={() => setTab('advanced')}
                className={[
                  'inline-flex h-8 w-8 items-center justify-center rounded-lg border transition',
                  tab === 'advanced'
                    ? 'border-[var(--rst-accent)] bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
                    : 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] text-[var(--rst-muted)] hover:border-[var(--rst-accent)] hover:text-[var(--SmartThemeBodyColor)]',
                ].join(' ')}
              >
                <BookOpen className="h-4 w-4" />
              </button>

              <button
                type="button"
                title={
                  hasCharLore
                    ? zh
                      ? `角色专属世界书（已联动${matchedPrimaryWb ? `：${matchedPrimaryWb.name}` : embeddedBook ? `：内嵌 ${embeddedBook.count} 条` : ''}）`
                      : 'Character Lorebook (Linked)'
                    : zh
                      ? '角色专属世界书联动（未绑定）'
                      : 'Link Character Lorebook'
                }
                onClick={() => setTab('links')}
                className={[
                  'inline-flex h-8 w-8 items-center justify-center rounded-lg border transition',
                  hasCharLore
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-500 hover:brightness-110'
                    : 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] text-[var(--rst-muted)] hover:border-[var(--rst-accent)] hover:text-[var(--SmartThemeBodyColor)]',
                ].join(' ')}
              >
                <Globe className="h-4 w-4" />
              </button>

              <button
                type="button"
                title={
                  activeChatWorldName
                    ? zh
                      ? `当前聊天专属世界书：${activeChatWorldName}`
                      : `Chat Lorebook: ${activeChatWorldName}`
                    : zh
                      ? '当前聊天专属世界书（点此设置）'
                      : 'Chat Lorebook'
                }
                onClick={() => setTab('links')}
                className={[
                  'inline-flex h-8 w-8 items-center justify-center rounded-lg border transition',
                  activeChatWorldName
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-500 hover:brightness-110'
                    : 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] text-[var(--rst-muted)] hover:border-[var(--rst-accent)] hover:text-[var(--SmartThemeBodyColor)]',
                ].join(' ')}
              >
                <Link2 className="h-4 w-4" />
              </button>

              <button
                type="button"
                title={
                  linkedPersonaId
                    ? zh
                      ? '已绑定默认用户人设（切卡自动切换）'
                      : 'Linked Persona active'
                    : zh
                      ? '绑定默认用户人设 (Persona)'
                      : 'Link Persona'
                }
                onClick={() => setTab('links')}
                className={[
                  'inline-flex h-8 w-8 items-center justify-center rounded-lg border transition',
                  linkedPersonaId
                    ? 'border-[var(--rst-accent)] bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
                    : 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] text-[var(--rst-muted)] hover:border-[var(--rst-accent)] hover:text-[var(--SmartThemeBodyColor)]',
                ].join(' ')}
              >
                <Smile className="h-4 w-4" />
              </button>

              <div className="relative">
                <button
                  type="button"
                  title={zh ? '导出角色卡 (PNG / JSON / CharX)' : 'Export Character Card'}
                  onClick={() => setExportOpen((v) => !v)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 text-[var(--rst-muted)] hover:border-[var(--rst-accent)] hover:text-[var(--SmartThemeBodyColor)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span className="text-[11px]">{zh ? '导出' : 'Export'}</span>
                </button>
                {exportOpen && (
                  <div className="rst-glass absolute right-0 top-full z-20 mt-1 w-32 rounded-lg border border-[var(--SmartThemeBorderColor)] p-1 shadow-xl">
                    {(['png', 'json', 'charx'] as const).map((fmt) => (
                      <a
                        key={fmt}
                        href={`/api/characters/${encodeURIComponent(character.id)}/export?format=${fmt}`}
                        onClick={() => setExportOpen(false)}
                        className="flex items-center gap-1.5 rounded px-2 py-1.5 text-[11px] uppercase text-[var(--SmartThemeBodyColor)] hover:bg-[var(--rst-accent-soft)]"
                      >
                        <Download className="h-3 w-3 text-[var(--rst-accent)]" />
                        {fmt}
                      </a>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                title={zh ? '复制角色卡副本' : 'Duplicate Character'}
                onClick={() => void handleDuplicate()}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] text-[var(--rst-muted)] hover:border-[var(--rst-accent)] hover:text-[var(--SmartThemeBodyColor)]"
              >
                <Copy className="h-4 w-4" />
              </button>

              <button
                type="button"
                title={zh ? '删除角色卡' : 'Delete Character'}
                onClick={() => void handleDelete()}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-red-500/35 bg-red-500/10 text-red-500 hover:bg-red-500/20"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Sub-navigation Tabs */}
        <div className="mt-3 flex gap-1 border-t border-[var(--SmartThemeBorderColor)] pt-2.5">
          {(
            [
              ['basic', zh ? '基础设定 & 开场白' : 'Core & Greetings'],
              ['advanced', zh ? '高级定义' : 'Advanced'],
              [
                'links',
                zh
                  ? `世界书 & 人设联动${hasCharLore || activeChatWorldName ? ' ●' : ''}`
                  : 'Lore & Persona',
              ],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={[
                'flex-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition',
                tab === id
                  ? 'bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
                  : 'text-[var(--rst-muted)] hover:bg-[var(--rst-bar-bg)] hover:text-[var(--SmartThemeBodyColor)]',
              ].join(' ')}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <StatusBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

      {/* TAB 1: BASIC DEFINITIONS & GREETINGS */}
      {tab === 'basic' && (
        <div className="space-y-3">
          {/* Creator's Notes (Collapsible spoiler-free card matching ST) */}
          <div className="rounded-xl border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)]">
            <button
              type="button"
              onClick={() => setNotesExpanded((v) => !v)}
              className="flex w-full items-center justify-between px-3 py-2 text-left font-semibold text-[var(--SmartThemeBodyColor)]"
            >
              <span className="inline-flex items-center gap-1.5">
                {notesExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-[var(--rst-muted)]" />
                )}
                {zh ? "创作者注释 (Creator's Notes)" : "Creator's Notes"}
                {d.creator_notes?.trim() ? (
                  <span className="rounded bg-[var(--rst-accent-soft)] px-1.5 py-0.5 text-[10px] font-normal text-[var(--rst-accent)]">
                    {d.creator_notes.length} {zh ? '字' : 'chars'}
                  </span>
                ) : (
                  <span className="text-[10px] font-normal text-[var(--rst-muted)]">
                    {zh ? '（空 · 不会发送给 AI）' : '(empty · not sent to AI)'}
                  </span>
                )}
              </span>
              {d.creator && (
                <span className="truncate text-[10px] font-normal text-[var(--rst-muted)]">
                  by {d.creator}
                </span>
              )}
            </button>
            {notesExpanded && (
              <div className="space-y-2 border-t border-[var(--SmartThemeBorderColor)] p-3">
                <textarea
                  rows={4}
                  value={d.creator_notes}
                  onChange={(e) => patchData({ creator_notes: e.target.value })}
                  placeholder={
                    zh
                      ? '填写角色卡使用说明、推荐预设、作者备注（仅展示给玩家，不计入 AI 上下文）…'
                      : 'Author notes, recommended settings (never sent to AI)…'
                  }
                  className={fieldCls}
                />
                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1">
                    <span className="text-[11px] text-[var(--rst-muted)]">
                      {zh ? '创作者 (Creator)' : 'Creator'}
                    </span>
                    <input
                      value={d.creator}
                      onChange={(e) => patchData({ creator: e.target.value })}
                      className={fieldCls}
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-[var(--rst-muted)]">
                      {zh ? '角色版本 (Version)' : 'Version'}
                    </span>
                    <input
                      value={d.character_version}
                      onChange={(e) => patchData({ character_version: e.target.value })}
                      className={fieldCls}
                    />
                  </label>
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[var(--rst-muted)]">
                {zh ? '角色名称 (Name)' : 'Name'}
              </span>
              <input
                value={d.name}
                onChange={(e) => patchData({ name: e.target.value })}
                className={`${fieldCls} text-sm font-medium`}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[var(--rst-muted)]">
                {zh ? '标签（逗号分隔）' : 'Tags (comma separated)'}
              </span>
              <input
                value={d.tags.join(', ')}
                onChange={(e) =>
                  patchData({
                    tags: e.target.value
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                placeholder={zh ? '如：提瓦特, 群像, 跑团' : 'fantasy, rpg'}
                className={fieldCls}
              />
            </label>
          </div>

          <label className="block space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-[var(--rst-muted)]">
                {zh ? '角色描述 (Description)' : 'Description'}
              </span>
              <span className="font-mono text-[10px] text-[var(--rst-muted)]">
                {d.description.length} {zh ? '字' : 'c'} · ~{estimateTokens(d.description)} tok
              </span>
            </div>
            <textarea
              rows={7}
              value={d.description}
              onChange={(e) => patchData({ description: e.target.value })}
              placeholder={zh ? '角色的核心设定、背景、说话风格与规则…' : 'Character description…'}
              className={`${fieldCls} leading-relaxed`}
            />
          </label>

          <label className="block space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-[var(--rst-muted)]">
                {zh ? '首条开场白 (First Message · #0)' : 'First Message'}
              </span>
              <span className="font-mono text-[10px] text-[var(--rst-muted)]">
                {d.first_mes.length} {zh ? '字' : 'c'} · ~{estimateTokens(d.first_mes)} tok
              </span>
            </div>
            <textarea
              rows={6}
              value={d.first_mes}
              onChange={(e) => patchData({ first_mes: e.target.value })}
              placeholder={zh ? '新建聊天时的默认第 0 楼开场白…' : 'Opening greeting…'}
              className={`${fieldCls} leading-relaxed`}
            />
          </label>

          {/* Alternate Greetings */}
          <div className="space-y-2 rounded-xl border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-[var(--SmartThemeBodyColor)]">
                  {zh
                    ? `备选开场白 (Alternate Greetings · ${d.alternate_greetings.length})`
                    : `Alternate Greetings (${d.alternate_greetings.length})`}
                </div>
                <p className="text-[10px] text-[var(--rst-muted)]">
                  {zh
                    ? '新建聊天时将自动挂载到 #0 楼，可在开场白右上角用 < > 箭头切换。'
                    : 'Automatically attached as #0 swipes in new chats.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  patchData({
                    alternate_greetings: [...d.alternate_greetings, ''],
                  })
                }
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--rst-accent)]/60 bg-[var(--rst-accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--rst-accent)] hover:brightness-110"
              >
                <Plus className="h-3.5 w-3.5" />
                {zh ? '新增开场白' : 'Add Greeting'}
              </button>
            </div>

            {d.alternate_greetings.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[var(--SmartThemeBorderColor)] p-3 text-center text-[11px] text-[var(--rst-muted)]">
                {zh ? '该角色卡暂无备选开场白。' : 'No alternate greetings yet.'}
              </div>
            ) : (
              <div className="space-y-2">
                {d.alternate_greetings.map((greeting, idx) => (
                  <div
                    key={idx}
                    className="space-y-1 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] p-2"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-[var(--SmartThemeBodyColor)]">
                        {zh ? `备选开场白 #${idx + 1}` : `Greeting #${idx + 1}`}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          patchData({
                            alternate_greetings: d.alternate_greetings.filter((_, i) => i !== idx),
                          })
                        }
                        className="rounded p-0.5 text-[var(--rst-muted)] hover:bg-red-500/20 hover:text-red-500"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <textarea
                      rows={4}
                      value={greeting}
                      onChange={(e) => {
                        const next = [...d.alternate_greetings];
                        next[idx] = e.target.value;
                        patchData({ alternate_greetings: next });
                      }}
                      className={`${fieldCls} leading-relaxed`}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: ADVANCED DEFINITIONS (Official ST `#advanced_div` parity) */}
      {tab === 'advanced' && (
        <div className="space-y-3">
          <label className="block space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-[var(--rst-muted)]">
                {zh ? '性格摘要 (Personality)' : 'Personality'}
              </span>
              <span className="font-mono text-[10px] text-[var(--rst-muted)]">
                {d.personality.length} {zh ? '字' : 'c'}
              </span>
            </div>
            <textarea
              rows={3}
              value={d.personality}
              onChange={(e) => patchData({ personality: e.target.value })}
              className={fieldCls}
            />
          </label>

          <label className="block space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-[var(--rst-muted)]">
                {zh ? '场景设定 (Scenario)' : 'Scenario'}
              </span>
              <span className="font-mono text-[10px] text-[var(--rst-muted)]">
                {d.scenario.length} {zh ? '字' : 'c'} · ~{estimateTokens(d.scenario)} tok
              </span>
            </div>
            <textarea
              rows={4}
              value={d.scenario}
              onChange={(e) => patchData({ scenario: e.target.value })}
              className={`${fieldCls} leading-relaxed`}
            />
          </label>

          <label className="block space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-[var(--rst-muted)]">
                {zh ? '对话示例 (Examples of Dialogue / mes_example)' : 'Dialogue Examples'}
              </span>
              <span className="font-mono text-[10px] text-[var(--rst-muted)]">
                {d.mes_example.length} {zh ? '字' : 'c'} · ~{estimateTokens(d.mes_example)} tok
              </span>
            </div>
            <textarea
              rows={6}
              value={d.mes_example}
              onChange={(e) => patchData({ mes_example: e.target.value })}
              placeholder="<START>\n{{user}}: ...\n{{char}}: ..."
              className={`${fieldCls} font-mono leading-relaxed`}
            />
          </label>

          <label className="block space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-[var(--rst-muted)]">
                {zh
                  ? '主系统提示词覆盖 (Main Prompt / system_prompt)'
                  : 'System Prompt Override'}
              </span>
              <span className="font-mono text-[10px] text-[var(--rst-muted)]">
                {zh ? '支持 {{original}}' : 'supports {{original}}'}
              </span>
            </div>
            <textarea
              rows={4}
              value={d.system_prompt}
              onChange={(e) => patchData({ system_prompt: e.target.value })}
              placeholder={
                zh
                  ? '留空则沿用当前预设的主提示词；包含 {{original}} 可在原主提示词前后追加内容…'
                  : 'Leave empty to use preset Main Prompt; include {{original}} to wrap it…'
              }
              className={`${fieldCls} leading-relaxed`}
            />
          </label>

          <label className="block space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-[var(--rst-muted)]">
                {zh
                  ? '历史后指令 (Post-History Instructions)'
                  : 'Post-History Instructions'}
              </span>
              <span className="font-mono text-[10px] text-[var(--rst-muted)]">
                {d.post_history_instructions.length} {zh ? '字' : 'c'} · ~
                {estimateTokens(d.post_history_instructions)} tok
              </span>
            </div>
            <textarea
              rows={7}
              value={d.post_history_instructions}
              onChange={(e) => patchData({ post_history_instructions: e.target.value })}
              placeholder={zh ? '追加在聊天历史之后的行为准则与回复指令…' : 'Post-history instructions…'}
              className={`${fieldCls} leading-relaxed`}
            />
          </label>

          {/* Character's Note / Depth Prompt (`extensions.depth_prompt`) */}
          <div className="space-y-2 rounded-xl border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-[var(--SmartThemeBodyColor)]">
                {zh ? "角色深度提示词 (Character's Note / depth_prompt)" : "Character's Note (Depth Prompt)"}
              </div>
              <div className="flex items-center gap-2 text-[11px]">
                <label className="inline-flex items-center gap-1 text-[var(--rst-muted)]">
                  <span>{zh ? '深度 @D' : 'Depth'}</span>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    value={depthPrompt.depth}
                    onChange={(e) =>
                      patchExtensions({
                        depth_prompt: {
                          ...depthPrompt,
                          depth: Math.max(0, Math.min(999, Number(e.target.value) || 0)),
                        },
                      })
                    }
                    className="w-16 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-1.5 py-0.5 text-center font-mono text-[var(--SmartThemeBodyColor)]"
                  />
                </label>
                <select
                  value={depthPrompt.role}
                  onChange={(e) =>
                    patchExtensions({
                      depth_prompt: {
                        ...depthPrompt,
                        role: e.target.value as DepthPromptExt['role'],
                      },
                    })
                  }
                  className="rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-0.5 text-[11px] text-[var(--SmartThemeBodyColor)]"
                >
                  <option value="system">System</option>
                  <option value="user">User</option>
                  <option value="assistant">Assistant</option>
                </select>
              </div>
            </div>
            <textarea
              rows={3}
              value={depthPrompt.prompt}
              onChange={(e) =>
                patchExtensions({
                  depth_prompt: { ...depthPrompt, prompt: e.target.value },
                })
              }
              placeholder={
                zh
                  ? '随角色卡自动注入到聊天历史指定深度 @D 的提示词（留空不注入）…'
                  : 'Prompt injected at depth @D whenever chatting with this character…'
              }
              className={`${fieldCls} leading-relaxed`}
            />
          </div>

          {/* Character-scoped Embedded Regex summary */}
          <div className="flex items-center justify-between rounded-xl border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-3 py-2.5">
            <div className="flex items-center gap-2">
              <Regex className="h-4 w-4 text-[var(--rst-accent)]" />
              <div>
                <div className="font-semibold text-[var(--SmartThemeBodyColor)]">
                  {zh
                    ? `角色卡内嵌局部正则 (${cardRegexCount} 条)`
                    : `Card-Scoped Regex (${cardRegexCount})`}
                </div>
                <div className="text-[10px] text-[var(--rst-muted)]">
                  {zh
                    ? '与该角色对话时自动生效，按「全局 → 预设 → 角色卡」顺序执行。'
                    : 'Automatically runs for this character after global & preset regex.'}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => toggleDrawer('extensions')}
              className="rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2.5 py-1 text-[11px] hover:border-[var(--rst-accent)]"
            >
              {zh ? '去正则面板' : 'Open Regex'}
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: WORLDBOOK & PERSONA LINKAGE (🌐 Character Lore + 📗 Chat Lore + 😊 Persona) */}
      {tab === 'links' && (
        <div className="space-y-3">
          {/* 1. Embedded Character Book Inspection & Extraction */}
          <div className="space-y-2 rounded-xl border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
                <Sparkles className="h-4 w-4 text-emerald-500" />
                {zh ? '卡内自带世界书 (character_book)' : 'Embedded Card Lorebook'}
              </div>
              {embeddedBook ? (
                <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-500">
                  {embeddedBook.count} {zh ? '条条目' : 'entries'}
                </span>
              ) : (
                <span className="text-[11px] text-[var(--rst-muted)]">
                  {zh ? '无内嵌世界书' : 'None'}
                </span>
              )}
            </div>

            {embeddedBook ? (
              <>
                <div className="text-[11px] text-[var(--rst-muted)]">
                  {zh ? '内嵌书名：' : 'Embedded name: '}
                  <strong className="text-[var(--SmartThemeBodyColor)]">{embeddedBook.name}</strong>
                </div>
                <p className="text-[11px] leading-relaxed text-[var(--rst-muted)]">
                  {zh
                    ? '内嵌世界书默认会在与该角色对话时自动参与扫描。如果你想查看或修改里面的条目，请点击下方按钮提取到独立世界书库并自动绑定（提取后客户端会自动按书名去重，不会重复注入双份）。'
                    : 'Embedded entries scan automatically. Extract into your Worldbook library to edit entries freely (automatically deduplicated).'}
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={extractingLore}
                    onClick={() => void handleExtractEmbeddedLorebook()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:brightness-110 disabled:opacity-50"
                  >
                    {extractingLore ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Globe className="h-3.5 w-3.5" />
                    )}
                    {zh
                      ? '一键提取到世界书库并绑定'
                      : 'Extract to Worldbook Library & Link'}
                  </button>

                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--rst-muted)]">
                    <input
                      type="checkbox"
                      checked={disableEmbeddedBook}
                      onChange={(e) =>
                        patchExtensions({
                          rst_disable_embedded_book: e.target.checked ? true : null,
                        })
                      }
                    />
                    <span>
                      {zh
                        ? '跳过内嵌只读副本（仅使用外部绑定世界书）'
                        : 'Skip embedded copy (use external link only)'}
                    </span>
                  </label>
                </div>
              </>
            ) : (
              <p className="text-[11px] text-[var(--rst-muted)]">
                {zh
                  ? '该角色卡未内嵌 character_book，可在下方直接绑定世界书库中的任意世界书。'
                  : 'No embedded lorebook in this card. Link external worldbooks below.'}
              </p>
            )}
          </div>

          {/* 2. Character Primary & Auxiliary Linked Worldbooks (🌐) */}
          <div className="space-y-2.5 rounded-xl border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
                <Globe className="h-4 w-4 text-emerald-500" />
                {zh ? '角色专属世界书联动 (Primary & Auxiliary)' : 'Character Worldbook Links'}
              </div>
              {matchedPrimaryWb && (
                <button
                  type="button"
                  onClick={() => openWorldbookEditor(matchedPrimaryWb.id)}
                  className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-600 hover:brightness-110 dark:text-emerald-400"
                >
                  <ExternalLink className="h-3 w-3" />
                  {zh ? '打开编辑主世界书' : 'Edit Primary Lore'}
                </button>
              )}
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] text-[var(--rst-muted)]">
                {zh
                  ? '主世界书 (extensions.world · 切到该角色时自动激活)'
                  : 'Primary Worldbook (extensions.world)'}
              </span>
              <select
                value={matchedPrimaryWb ? matchedPrimaryWb.name : linkedWorldName}
                onChange={(e) => {
                  const val = e.target.value.trim();
                  patchExtensions({ world: val || null });
                }}
                className={fieldCls}
              >
                <option value="">{zh ? '— 不绑定外部主世界书 —' : '— None —'}</option>
                {linkedWorldName && !matchedPrimaryWb && (
                  <option value={linkedWorldName}>
                    {linkedWorldName} {zh ? '（当前世界书库中未找到）' : '(not in library)'}
                  </option>
                )}
                {worldbooks.map((wb) => (
                  <option key={wb.id} value={wb.name}>
                    {wb.name} ({wb.entry_count} {zh ? '条' : 'entries'})
                  </option>
                ))}
              </select>
            </label>

            {linkedWorldName && !matchedPrimaryWb && (
              <div
                role="alert"
                data-kind="warning"
                className="rst-alert-banner flex items-start gap-2 rounded-xl border px-3 py-2 text-xs leading-relaxed shadow-sm"
              >
                <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  {zh
                    ? `原卡记录的主世界书名「${linkedWorldName}」尚未在你的独立世界书库里；你可以点上方「一键提取到世界书库并绑定」，或在下拉框里直接选你已导入的对应世界书。`
                    : `Worldbook "${linkedWorldName}" is not in your library yet. Extract it above or select an imported worldbook.`}
                </span>
              </div>
            )}

            {/* Auxiliary / Extra Worldbooks */}
            <div className="space-y-1.5 border-t border-[var(--SmartThemeBorderColor)] pt-2">
              <div className="text-[11px] text-[var(--rst-muted)]">
                {zh
                  ? `附加世界书 (extra_worlds · 已选 ${extraWorldNames.length} 本)`
                  : `Auxiliary Worldbooks (${extraWorldNames.length})`}
              </div>
              {worldbooks.length === 0 ? (
                <div className="text-[11px] text-[var(--rst-muted)]">
                  {zh ? '世界书库为空，请先导入世界书。' : 'No worldbooks in library yet.'}
                </div>
              ) : (
                <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                  {worldbooks.map((wb) => {
                    const checked = extraWorldNames.includes(wb.name);
                    return (
                      <div
                        key={wb.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2.5 py-1.5"
                      >
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const next = e.target.checked
                                ? Array.from(new Set([...extraWorldNames, wb.name]))
                                : extraWorldNames.filter((x) => x !== wb.name);
                              patchExtensions({ extra_worlds: next.length > 0 ? next : null });
                            }}
                          />
                          <span className="truncate text-[11px] text-[var(--SmartThemeBodyColor)]">
                            {wb.name}
                          </span>
                          <span className="shrink-0 font-mono text-[10px] text-[var(--rst-muted)]">
                            {wb.entry_count}
                          </span>
                        </label>
                        <button
                          type="button"
                          title={zh ? '打开编辑该世界书' : 'Edit worldbook'}
                          onClick={() => openWorldbookEditor(wb.id)}
                          className="rounded p-1 text-[var(--rst-muted)] hover:bg-[var(--rst-bar-bg)] hover:text-[var(--rst-accent)]"
                        >
                          <ExternalLink className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* 3. Chat-Specific Bound Worldbook (📗) */}
          <div className="space-y-2 rounded-xl border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
                <Link2 className="h-4 w-4 text-emerald-500" />
                {zh ? '当前聊天专属世界书 (Chat Lore)' : 'Chat-Specific Lorebook'}
              </div>
              {matchedChatWb && (
                <button
                  type="button"
                  onClick={() => openWorldbookEditor(matchedChatWb.id)}
                  className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-600 hover:brightness-110 dark:text-emerald-400"
                >
                  <ExternalLink className="h-3 w-3" />
                  {zh ? '编辑' : 'Edit'}
                </button>
              )}
            </div>
            {!activeChat ? (
              <p className="text-[11px] text-[var(--rst-muted)]">
                {zh
                  ? '尚未进入具体聊天；打开某段聊天后，可在此为该存档单独挂载增量世界书（不影响其它存档）。'
                  : 'Open a chat to bind a chat-specific lorebook.'}
              </p>
            ) : (
              <>
                <p className="text-[11px] text-[var(--rst-muted)]">
                  {zh ? `当前存档：「${activeChat.title}」（修改后即时生效）` : `Active chat: "${activeChat.title}"`}
                </p>
                <select
                  value={matchedChatWb ? matchedChatWb.name : activeChatWorldName}
                  onChange={async (e) => {
                    const val = e.target.value.trim() || null;
                    try {
                      await setChatLorebook(activeChat.id, val);
                      showToast(
                        val
                          ? zh
                            ? `已为当前聊天绑定世界书「${val}」`
                            : `Bound chat lorebook "${val}"`
                          : zh
                            ? '已解除当前聊天的专属世界书绑定'
                            : 'Unbound chat lorebook',
                        'success',
                      );
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : String(err), 'error');
                    }
                  }}
                  className={fieldCls}
                >
                  <option value="">{zh ? '— 当前聊天不单独绑定 —' : '— None —'}</option>
                  {worldbooks.map((wb) => (
                    <option key={wb.id} value={wb.name}>
                      {wb.name} ({wb.entry_count} {zh ? '条' : 'entries'})
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>

          {/* 4. Linked Persona (😊) */}
          <div className="space-y-2 rounded-xl border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-3">
            <div className="inline-flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
              <UserCheck className="h-4 w-4 text-[var(--rst-accent)]" />
              {zh ? '角色绑定默认用户人设 (Linked Persona)' : 'Linked Persona'}
            </div>
            <p className="text-[11px] text-[var(--rst-muted)]">
              {zh
                ? '每次切换到该角色卡或打开它的聊天记录时，自动切换为下方选中的用户人设（需点顶部「保存」持久化）。'
                : 'Automatically switches to this Persona whenever opening this character.'}
            </p>
            <select
              value={linkedPersonaId}
              onChange={(e) =>
                patchExtensions({ rst_linked_persona_id: e.target.value.trim() || null })
              }
              className={fieldCls}
            >
              <option value="">{zh ? '— 不绑定（保持当前人设）—' : '— None —'}</option>
              {personas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.is_default ? (zh ? '（全局默认）' : ' (default)') : ''}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
    </div>
  );
}
