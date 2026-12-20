import { useMemo, useRef, useState } from 'react';
import {
  Upload,
  Plus,
  Search,
  Star,
  Download,
  Trash2,
  Edit3,
  MessageSquarePlus,
  ArrowLeft,
  Save,
  Users,
  UserRound,
} from 'lucide-react';
import { api, type CharacterCard, type StoredCharacter } from '@/api/client';
import { useAppStore } from '@/stores/appStore';
import { useM3Store } from '@/stores/m3Store';
import { useUiStore } from '@/stores/uiStore';
import { GroupsPanel } from '@/features/characters/GroupsPanel';

export function CharactersPanel() {
  const locale = useUiStore((s) => s.locale);
  const closeDrawer = useUiStore((s) => s.closeDrawer);
  const characters = useAppStore((s) => s.characters);
  const refreshCharacters = useAppStore((s) => s.refreshCharacters);
  const selectCharacterAndOpenChat = useAppStore((s) => s.selectCharacterAndOpenChat);
  const groups = useM3Store((s) => s.groups);

  const [panelTab, setPanelTab] = useState<'characters' | 'groups'>('characters');
  const [query, setQuery] = useState('');
  const [onlyFav, setOnlyFav] = useState(false);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [editing, setEditing] = useState<StoredCharacter | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const zh = locale === 'zh-CN';

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const c of characters) {
      for (const tag of c.tags) {
        if (tag.trim()) set.add(tag.trim());
      }
    }
    return Array.from(set).sort();
  }, [characters]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return characters.filter((c) => {
      if (onlyFav && !c.is_favorite) return false;
      if (selectedTag && !c.tags.includes(selectedTag)) return false;
      if (q && !c.name.toLowerCase().includes(q) && !c.tags.some((t) => t.toLowerCase().includes(q))) {
        return false;
      }
      return true;
    });
  }, [characters, query, onlyFav, selectedTag]);

  const handleImportFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setStatusMsg(zh ? '正在导入角色卡…' : 'Importing character card…');
    try {
      for (const file of Array.from(files)) {
        await api.importCharacterFile(file);
      }
      await refreshCharacters();
      setStatusMsg(zh ? `成功导入 ${files.length} 张角色卡` : `Imported ${files.length} card(s)`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateNew = async () => {
    const card: CharacterCard = {
      spec: 'chara_card_v2',
      spec_version: '2.0',
      data: {
        name: zh ? '新角色' : 'New Character',
        description: '',
        personality: '',
        scenario: '',
        first_mes: zh ? '你好，欢迎来到酒馆。' : 'Hello, welcome to the tavern.',
        mes_example: '',
        creator_notes: '',
        system_prompt: '',
        post_history_instructions: '',
        alternate_greetings: [],
        tags: [],
        creator: '',
        character_version: '1.0',
      },
    };
    const created = await api.createCharacter(card);
    await refreshCharacters();
    setEditing(created);
  };

  const handleSaveEdit = async () => {
    if (!editing) return;
    await api.updateCharacter(editing.id, {
      card: editing.card,
      is_favorite: editing.is_favorite,
    });
    await refreshCharacters();
    setStatusMsg(zh ? '角色卡已保存' : 'Character saved');
    setEditing(null);
  };

  if (editing) {
    const d = editing.card.data;
    const patchData = (patch: Partial<typeof d>) =>
      setEditing({
        ...editing,
        name: patch.name ?? editing.name,
        card: { ...editing.card, data: { ...d, ...patch } },
      });

    return (
      <div className="space-y-3 text-xs">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setEditing(null)}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] px-2.5 py-1 text-[var(--SmartThemeEmColor)] hover:bg-white/10"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {zh ? '返回列表' : 'Back'}
          </button>
          <div className="flex items-center gap-1.5">
            <a
              href={`/api/characters/${encodeURIComponent(editing.id)}/export?format=png`}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] px-2.5 py-1 hover:bg-white/10"
            >
              <Download className="h-3.5 w-3.5" /> PNG
            </a>
            <a
              href={`/api/characters/${encodeURIComponent(editing.id)}/export?format=json`}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] px-2.5 py-1 hover:bg-white/10"
            >
              <Download className="h-3.5 w-3.5" /> JSON
            </a>
            <button
              type="button"
              onClick={() => void handleSaveEdit()}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--rst-accent)] px-3 py-1 font-medium text-slate-950 hover:brightness-110"
            >
              <Save className="h-3.5 w-3.5" /> {zh ? '保存' : 'Save'}
            </button>
          </div>
        </div>

        <label className="block space-y-1">
          <span className="text-[var(--rst-muted)]">{zh ? '角色名称' : 'Name'}</span>
          <input
            value={d.name}
            onChange={(e) => patchData({ name: e.target.value })}
            className="w-full rounded-md border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2.5 py-1.5 text-sm"
          />
        </label>

        <label className="block space-y-1">
          <span className="text-[var(--rst-muted)]">{zh ? '标签（逗号分隔）' : 'Tags (comma separated)'}</span>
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
            className="w-full rounded-md border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2.5 py-1.5"
          />
        </label>

        <label className="block space-y-1">
          <span className="text-[var(--rst-muted)]">{zh ? '角色描述 (Description)' : 'Description'}</span>
          <textarea
            rows={4}
            value={d.description}
            onChange={(e) => patchData({ description: e.target.value })}
            className="w-full rounded-md border border-[var(--SmartThemeBorderColor)] bg-black/30 p-2"
          />
        </label>

        <label className="block space-y-1">
          <span className="text-[var(--rst-muted)]">{zh ? '性格摘要 (Personality)' : 'Personality'}</span>
          <textarea
            rows={2}
            value={d.personality}
            onChange={(e) => patchData({ personality: e.target.value })}
            className="w-full rounded-md border border-[var(--SmartThemeBorderColor)] bg-black/30 p-2"
          />
        </label>

        <label className="block space-y-1">
          <span className="text-[var(--rst-muted)]">{zh ? '场景设定 (Scenario)' : 'Scenario'}</span>
          <textarea
            rows={2}
            value={d.scenario}
            onChange={(e) => patchData({ scenario: e.target.value })}
            className="w-full rounded-md border border-[var(--SmartThemeBorderColor)] bg-black/30 p-2"
          />
        </label>

        <label className="block space-y-1">
          <span className="text-[var(--rst-muted)]">{zh ? '首条开场白 (First Message)' : 'First Message'}</span>
          <textarea
            rows={4}
            value={d.first_mes}
            onChange={(e) => patchData({ first_mes: e.target.value })}
            className="w-full rounded-md border border-[var(--SmartThemeBorderColor)] bg-black/30 p-2"
          />
        </label>

        <label className="block space-y-1">
          <span className="text-[var(--rst-muted)]">
            {zh ? '后置指令 (Post-History Instructions)' : 'Post-History Instructions'}
          </span>
          <textarea
            rows={2}
            value={d.post_history_instructions}
            onChange={(e) => patchData({ post_history_instructions: e.target.value })}
            className="w-full rounded-md border border-[var(--SmartThemeBorderColor)] bg-black/30 p-2"
          />
        </label>
      </div>
    );
  }

  return (
    <div className="space-y-3 text-xs">
      <div className="flex gap-1 border-b border-[var(--SmartThemeBorderColor)] pb-2">
        <button
          type="button"
          onClick={() => setPanelTab('characters')}
          className={[
            'inline-flex flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition',
            panelTab === 'characters'
              ? 'bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
              : 'text-[var(--rst-muted)] hover:bg-white/5 hover:text-[var(--SmartThemeBodyColor)]',
          ].join(' ')}
        >
          <UserRound className="h-3.5 w-3.5" />
          {zh ? `角色卡 (${characters.length})` : `Characters (${characters.length})`}
        </button>
        <button
          type="button"
          onClick={() => setPanelTab('groups')}
          className={[
            'inline-flex flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition',
            panelTab === 'groups'
              ? 'bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
              : 'text-[var(--rst-muted)] hover:bg-white/5 hover:text-[var(--SmartThemeBodyColor)]',
          ].join(' ')}
        >
          <Users className="h-3.5 w-3.5" />
          {zh ? `群聊 (${groups.length})` : `Groups (${groups.length})`}
        </button>
      </div>

      {panelTab === 'groups' ? (
        <GroupsPanel />
      ) : (
        <>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-md bg-[var(--rst-accent)] px-3 py-1.5 font-medium text-slate-950 hover:brightness-110"
        >
          <Upload className="h-3.5 w-3.5" />
          {zh ? '导入 PNG / JSON 卡' : 'Import PNG / JSON'}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".png,.json"
          multiple
          className="hidden"
          onChange={(e) => {
            void handleImportFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => void handleCreateNew()}
          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--SmartThemeBorderColor)] bg-white/5 px-3 py-1.5 hover:bg-white/10"
        >
          <Plus className="h-3.5 w-3.5" />
          {zh ? '新建角色' : 'New'}
        </button>
        <button
          type="button"
          onClick={() => setOnlyFav((v) => !v)}
          className={[
            'inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5',
            onlyFav
              ? 'border-amber-400/60 bg-amber-400/15 text-amber-300'
              : 'border-[var(--SmartThemeBorderColor)] bg-white/5 text-[var(--rst-muted)] hover:bg-white/10',
          ].join(' ')}
        >
          <Star className="h-3.5 w-3.5" />
          {zh ? '收藏' : 'Fav'}
        </button>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--rst-muted)]" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={zh ? '搜索角色名或标签…' : 'Search characters or tags…'}
          className="w-full rounded-md border border-[var(--SmartThemeBorderColor)] bg-black/30 py-1.5 pl-8 pr-3 text-xs focus:border-[var(--rst-accent)] focus:outline-none"
        />
      </div>

      {allTags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {allTags.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => setSelectedTag(selectedTag === tag ? null : tag)}
              className={[
                'rounded-full border px-2 py-0.5 text-[11px]',
                selectedTag === tag
                  ? 'border-[var(--rst-accent)] bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
                  : 'border-[var(--SmartThemeBorderColor)] bg-black/20 text-[var(--rst-muted)] hover:text-[var(--SmartThemeBodyColor)]',
              ].join(' ')}
            >
              #{tag}
            </button>
          ))}
        </div>
      )}

      {statusMsg && (
        <div className="rounded-md border border-[var(--SmartThemeBorderColor)] bg-black/25 px-2.5 py-1.5 text-[11px] text-[var(--SmartThemeEmColor)]">
          {statusMsg}
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--SmartThemeBorderColor)] p-6 text-center text-[var(--rst-muted)]">
          {zh ? '还没有角色卡，点击上方导入 PNG/JSON 或新建角色。' : 'No character cards yet. Import a PNG/JSON card or create one.'}
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((ch) => (
            <div
              key={ch.id}
              className="group flex items-center gap-3 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-2 transition hover:border-[var(--rst-accent)]/60 hover:bg-white/[0.04]"
            >
              <img
                src={ch.avatar_file ? `/api/thumbnails/${encodeURIComponent(ch.avatar_file)}` : ''}
                alt={ch.name}
                className="h-12 w-12 shrink-0 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-slate-900 object-cover"
              />
              <button
                type="button"
                onClick={async () => {
                  await selectCharacterAndOpenChat(ch.id);
                  closeDrawer();
                }}
                className="min-w-0 flex-1 text-left"
              >
                <div className="flex items-center gap-1.5">
                  <span className="truncate font-semibold text-[var(--SmartThemeBodyColor)]">
                    {ch.name}
                  </span>
                  <span className="rounded bg-white/10 px-1 py-0.2 text-[10px] uppercase text-[var(--rst-muted)]">
                    {ch.spec_version}
                  </span>
                </div>
                {ch.tags.length > 0 && (
                  <div className="mt-0.5 truncate text-[11px] text-[var(--rst-muted)]">
                    {ch.tags.slice(0, 4).map((t) => `#${t}`).join(' ')}
                  </div>
                )}
              </button>

              <div className="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  title={zh ? '开始/打开对话' : 'Open chat'}
                  onClick={async () => {
                    await selectCharacterAndOpenChat(ch.id);
                    closeDrawer();
                  }}
                  className="rounded p-1.5 text-[var(--rst-accent)] hover:bg-white/10"
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title={zh ? '收藏' : 'Favorite'}
                  onClick={async () => {
                    await api.updateCharacter(ch.id, { is_favorite: !ch.is_favorite });
                    await refreshCharacters();
                  }}
                  className="rounded p-1.5 hover:bg-white/10"
                >
                  <Star
                    className={[
                      'h-3.5 w-3.5',
                      ch.is_favorite ? 'fill-amber-400 text-amber-400' : 'text-[var(--rst-muted)]',
                    ].join(' ')}
                  />
                </button>
                <button
                  type="button"
                  title={zh ? '编辑' : 'Edit'}
                  onClick={async () => {
                    const full = await api.getCharacter(ch.id);
                    setEditing(full);
                  }}
                  className="rounded p-1.5 text-[var(--rst-muted)] hover:bg-white/10 hover:text-[var(--SmartThemeBodyColor)]"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title={zh ? '删除' : 'Delete'}
                  onClick={async () => {
                    await api.deleteCharacter(ch.id);
                    await refreshCharacters();
                  }}
                  className="rounded p-1.5 text-[var(--rst-muted)] hover:bg-red-500/20 hover:text-red-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
        </>
      )}
    </div>
  );
}
