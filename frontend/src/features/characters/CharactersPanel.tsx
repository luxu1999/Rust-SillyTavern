import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Upload,
  Plus,
  Search,
  Star,
  Trash2,
  Edit3,
  MessageSquarePlus,
  Users,
  UserRound,
  Check,
  X,
  Loader2,
  FileImage,
  Globe,
  MessageSquare,
} from 'lucide-react';
import { api, type CharacterCard, type StoredCharacter } from '@/api/client';
import { StatusBanner, type InlineFeedback } from '@/components/StatusBanner';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useM3Store } from '@/stores/m3Store';
import { useUiStore } from '@/stores/uiStore';
import { GroupsPanel } from '@/features/characters/GroupsPanel';
import { CharacterEditorView } from '@/features/characters/CharacterEditorView';

export function CharactersPanel() {
  const locale = useUiStore((s) => s.locale);
  const closeDrawer = useUiStore((s) => s.closeDrawer);
  const focusedCharacterId = useUiStore((s) => s.focusedCharacterId);
  const clearFocusedCharacter = useUiStore((s) => s.clearFocusedCharacter);
  const characters = useAppStore((s) => s.characters);
  const refreshCharacters = useAppStore((s) => s.refreshCharacters);
  const selectCharacterAndOpenChat = useAppStore((s) => s.selectCharacterAndOpenChat);
  const createNewChat = useAppStore((s) => s.createNewChat);
  const showToast = useM2Store((s) => s.showToast);
  const groups = useM3Store((s) => s.groups);

  const [panelTab, setPanelTab] = useState<'characters' | 'groups'>('characters');
  const [query, setQuery] = useState('');
  const [onlyFav, setOnlyFav] = useState(false);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [editing, setEditing] = useState<StoredCharacter | null>(null);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState<InlineFeedback | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const zh = locale === 'zh-CN';

  useEffect(() => {
    if (!focusedCharacterId) return;
    let cancelled = false;
    setPanelTab('characters');
    void api
      .getCharacter(focusedCharacterId)
      .then((full) => {
        if (!cancelled) {
          setEditing(full);
        }
      })
      .catch(() => {
        // ignore missing character
      })
      .finally(() => {
        clearFocusedCharacter();
      });
    return () => {
      cancelled = true;
    };
  }, [focusedCharacterId, clearFocusedCharacter]);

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
      if (
        q &&
        !c.name.toLowerCase().includes(q) &&
        !c.tags.some((t) => t.toLowerCase().includes(q)) &&
        !(c.description_preview ?? '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [characters, query, onlyFav, selectedTag]);

  const handleConfirmImport = async () => {
    if (pendingFiles.length === 0 || importing) return;
    setImporting(true);
    setFeedback(null);
    try {
      const importedCards: StoredCharacter[] = [];
      for (const file of pendingFiles) {
        const saved = await api.importCharacterFile(file);
        importedCards.push(saved);
      }
      await refreshCharacters();
      setPendingFiles([]);
      const names = importedCards.map((c) => c.name);
      const loreHint = importedCards.some((c) => Boolean(c.card.data.character_book))
        ? zh
          ? '（检测到卡内嵌世界书，点铅笔图标即可查看或一键提取编辑）'
          : ' (embedded lorebook detected — open editor to inspect/extract)'
        : '';
      const msg = zh
        ? `导入成功！已导入 ${names.length} 张角色卡：${names.join('、')}${loreHint}`
        : `Imported ${names.length} character card(s): ${names.join(', ')}${loreHint}`;
      setFeedback({ kind: 'success', text: msg });
      showToast(msg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'error', text: zh ? `导入失败：${msg}` : `Import failed: ${msg}` });
      showToast(zh ? `角色卡导入失败：${msg}` : `Import failed: ${msg}`, 'error');
    } finally {
      setImporting(false);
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

  if (editing) {
    return (
      <CharacterEditorView
        character={editing}
        onChange={setEditing}
        onBack={() => setEditing(null)}
        onSaved={(saved) => setEditing(saved)}
        onDuplicated={(copy) => setEditing(copy)}
        onDeleted={() => setEditing(null)}
      />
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
              : 'text-[var(--rst-muted)] hover:bg-[var(--rst-card-bg)] hover:text-[var(--SmartThemeBodyColor)]',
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
              : 'text-[var(--rst-muted)] hover:bg-[var(--rst-card-bg)] hover:text-[var(--SmartThemeBodyColor)]',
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
              className="inline-flex items-center gap-1.5 rounded-md bg-[var(--rst-accent)] px-3 py-1.5 font-semibold text-white hover:brightness-110"
            >
              <Upload className="h-3.5 w-3.5" />
              {zh ? '导入 PNG / JSON / CharX' : 'Import PNG / JSON / CharX'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".png,.json,.charx"
              multiple
              className="hidden"
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? []);
                e.target.value = '';
                if (picked.length > 0) {
                  setPendingFiles(picked);
                  setFeedback(null);
                }
              }}
            />
            <button
              type="button"
              onClick={() => void handleCreateNew()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-3 py-1.5 text-[var(--SmartThemeBodyColor)] hover:border-[var(--rst-accent)]"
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
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-500'
                  : 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] text-[var(--rst-muted)] hover:border-[var(--rst-accent)]',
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
              placeholder={zh ? '搜索角色名、标签或简介…' : 'Search characters, tags, or description…'}
              className="w-full rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] py-1.5 pl-8 pr-3 text-xs text-[var(--SmartThemeBodyColor)] focus:border-[var(--rst-accent)] focus:outline-none"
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
                      : 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] text-[var(--rst-muted)] hover:text-[var(--SmartThemeBodyColor)]',
                  ].join(' ')}
                >
                  #{tag}
                </button>
              ))}
            </div>
          )}

          {/* Pending Character Cards Import Confirmation */}
          {pendingFiles.length > 0 && (
            <div className="space-y-2 rounded-lg border border-[var(--rst-accent)] bg-[var(--rst-accent-soft)] p-3">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
                <FileImage className="h-4 w-4 shrink-0 text-[var(--rst-accent)]" />
                <span>
                  {zh
                    ? `待导入角色卡（共 ${pendingFiles.length} 个文件）`
                    : `Ready to import (${pendingFiles.length} file(s))`}
                </span>
              </div>
              <ul className="max-h-28 space-y-0.5 overflow-y-auto text-[11px] text-[var(--SmartThemeEmColor)]">
                {pendingFiles.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="truncate">
                    • {f.name} ({(f.size / 1024).toFixed(1)} KB)
                  </li>
                ))}
              </ul>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => setPendingFiles([])}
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
                  {importing
                    ? zh
                      ? '导入中…'
                      : 'Importing…'
                    : zh
                      ? '确认导入角色卡'
                      : 'Confirm Import'}
                </button>
              </div>
            </div>
          )}

          <StatusBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

          {filtered.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--SmartThemeBorderColor)] p-6 text-center text-[var(--rst-muted)]">
              {zh
                ? '还没有角色卡，点击上方导入 PNG/JSON 或新建角色。'
                : 'No character cards yet. Import a PNG/JSON card or create one.'}
            </div>
          ) : (
            <div className="space-y-2">
              {filtered.map((ch) => {
                const hasLore = Boolean(ch.linked_world || ch.has_embedded_lorebook);
                return (
                  <div
                    key={ch.id}
                    className="group flex items-start gap-3 rounded-xl border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-2.5 transition hover:border-[var(--rst-accent)]/60"
                  >
                    <img
                      src={ch.avatar_file ? `/api/thumbnails/${encodeURIComponent(ch.avatar_file)}` : ''}
                      alt={ch.name}
                      className="h-14 w-14 shrink-0 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] object-cover"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        await selectCharacterAndOpenChat(ch.id);
                        closeDrawer();
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-[var(--SmartThemeBodyColor)]">
                          {ch.name}
                        </span>
                        <span className="rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] px-1 py-0.2 font-mono text-[10px] uppercase text-[var(--rst-muted)]">
                          {ch.spec_version}
                        </span>
                        {hasLore && (
                          <span
                            title={
                              ch.linked_world
                                ? zh
                                  ? `已绑定世界书：${ch.linked_world}`
                                  : `Linked: ${ch.linked_world}`
                                : zh
                                  ? `内嵌世界书 ${ch.embedded_lorebook_entries ?? 0} 条`
                                  : `Embedded lorebook (${ch.embedded_lorebook_entries ?? 0})`
                            }
                            className="inline-flex items-center gap-0.5 rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.2 text-[10px] font-medium text-emerald-600 dark:text-emerald-400"
                          >
                            <Globe className="h-2.5 w-2.5" />
                            {ch.has_embedded_lorebook
                              ? `${ch.embedded_lorebook_entries ?? 0}`
                              : zh
                                ? '世界书'
                                : 'Lore'}
                          </span>
                        )}
                        {(ch.alternate_greetings_count ?? 0) > 0 && (
                          <span className="inline-flex items-center gap-0.5 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] px-1.5 py-0.2 text-[10px] text-[var(--rst-muted)]">
                            <MessageSquare className="h-2.5 w-2.5" />+
                            {ch.alternate_greetings_count}
                          </span>
                        )}
                      </div>
                      {ch.description_preview && (
                        <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-[var(--rst-muted)]">
                          {ch.description_preview}
                        </p>
                      )}
                      {ch.tags.length > 0 && (
                        <div className="mt-1 truncate text-[10px] text-[var(--rst-muted)]">
                          {ch.tags.slice(0, 4).map((t) => `#${t}`).join(' ')}
                        </div>
                      )}
                    </button>

                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          title={zh ? '与该角色新建聊天' : 'Start new chat with character'}
                          onClick={async () => {
                            await createNewChat({ characterId: ch.id });
                            closeDrawer();
                          }}
                          className="rounded p-1.5 text-[var(--rst-accent)] hover:bg-[var(--rst-accent-soft)]"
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
                          className="rounded p-1.5 hover:bg-[var(--rst-bar-bg)]"
                        >
                          <Star
                            className={[
                              'h-3.5 w-3.5',
                              ch.is_favorite
                                ? 'fill-amber-400 text-amber-400'
                                : 'text-[var(--rst-muted)]',
                            ].join(' ')}
                          />
                        </button>
                        <button
                          type="button"
                          title={zh ? '查看详情 / 编辑角色卡 / 世界书联动' : 'View / Edit Character & Lore Links'}
                          onClick={async () => {
                            const full = await api.getCharacter(ch.id);
                            setEditing(full);
                          }}
                          className="rounded p-1.5 text-[var(--rst-muted)] hover:bg-[var(--rst-bar-bg)] hover:text-[var(--SmartThemeBodyColor)]"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title={zh ? '删除' : 'Delete'}
                          onClick={async () => {
                            if (
                              !window.confirm(
                                zh ? `确定删除角色卡「${ch.name}」吗？` : `Delete "${ch.name}"?`,
                              )
                            ) {
                              return;
                            }
                            await api.deleteCharacter(ch.id);
                            await refreshCharacters();
                          }}
                          className="rounded p-1.5 text-[var(--rst-muted)] hover:bg-red-500/20 hover:text-red-500"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
