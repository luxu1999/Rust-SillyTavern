import { useEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Menu,
  Wand2,
  Paperclip,
  Send,
  Square,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Sparkles,
  Upload,
  Download,
  FileSearch,
  RotateCcw,
  FastForward,
  UserPen,
  MessageSquarePlus,
  Search,
  Home,
  Trash2,
} from 'lucide-react';
import { api, type SearchHit } from '@/api/client';
import { MESSAGES } from '@/i18n/messages';
import { useAppStore } from '@/stores/appStore';
import { useUiStore } from '@/stores/uiStore';
import { ChatMessageItem } from '@/features/chat/ChatMessageItem';

export function ChatStage() {
  const locale = useUiStore((s) => s.locale);
  const health = useUiStore((s) => s.health);
  const refreshHealth = useUiStore((s) => s.refreshHealth);
  const toggleDrawer = useUiStore((s) => s.toggleDrawer);

  const activeChat = useAppStore((s) => s.activeChat);
  const activeCharacter = useAppStore((s) => s.activeCharacter);
  const chats = useAppStore((s) => s.chats);
  const isGenerating = useAppStore((s) => s.isGenerating);
  const streamingText = useAppStore((s) => s.streamingText);
  const streamingReasoning = useAppStore((s) => s.streamingReasoning);
  const lastError = useAppStore((s) => s.lastError);
  const impersonateDraft = useAppStore((s) => s.impersonateDraft);

  const openChat = useAppStore((s) => s.openChat);
  const createNewChatForActiveChar = useAppStore((s) => s.createNewChatForActiveChar);
  const closeChatToWelcome = useAppStore((s) => s.closeChatToWelcome);
  const refreshChats = useAppStore((s) => s.refreshChats);
  const sendUserMessageAndGenerate = useAppStore((s) => s.sendUserMessageAndGenerate);
  const runGenerate = useAppStore((s) => s.runGenerate);
  const abortActiveGeneration = useAppStore((s) => s.abortActiveGeneration);
  const clearImpersonateDraft = useAppStore((s) => s.clearImpersonateDraft);
  const clearError = useAppStore((s) => s.clearError);
  const openPromptInspector = useAppStore((s) => s.openPromptInspector);

  const [draft, setDraft] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const scrollParentRef = useRef<HTMLDivElement>(null);
  const jsonlInputRef = useRef<HTMLInputElement>(null);

  const t = MESSAGES[locale];
  const zh = locale === 'zh-CN';
  const messages = activeChat?.messages ?? [];

  // Populate draft when impersonate finishes
  useEffect(() => {
    if (impersonateDraft !== null) {
      setDraft(impersonateDraft);
      clearImpersonateDraft();
    }
  }, [impersonateDraft, clearImpersonateDraft]);

  const rowVirtualizer = useVirtualizer({
    count: messages.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => 140,
    overscan: 6,
  });

  // Auto-scroll to bottom when new messages arrive or streaming progresses
  useEffect(() => {
    const el = scrollParentRef.current;
    if (!el || !activeChat) return;
    el.scrollTop = el.scrollHeight;
  }, [activeChat?.id, messages.length, streamingText, streamingReasoning]);

  const handleSend = () => {
    if (!draft.trim() || isGenerating) return;
    const text = draft;
    setDraft('');
    void sendUserMessageAndGenerate(text);
  };

  const handleImportJsonl = async (file: File | undefined) => {
    if (!file) return;
    const jsonl = await file.text();
    const detail = await api.importChatJsonl({
      character_id: activeCharacter?.id ?? null,
      title: file.name.replace(/\.jsonl$/i, ''),
      jsonl,
    });
    await refreshChats();
    await openChat(detail.id);
  };

  const handleEditMessage = async (id: number, content: string) => {
    await api.patchMessage(id, { content });
    if (activeChat) await openChat(activeChat.id);
  };

  const handleToggleHidden = async (id: number, is_hidden: boolean) => {
    await api.patchMessage(id, { is_hidden });
    if (activeChat) await openChat(activeChat.id);
  };

  const handleDeleteMessage = async (id: number) => {
    await api.deleteMessage(id);
    if (activeChat) await openChat(activeChat.id);
  };

  const handleSwipe = async (id: number, swipe_id: number) => {
    await api.patchMessage(id, { swipe_id });
    if (activeChat) await openChat(activeChat.id);
  };

  const runSearch = async () => {
    if (!searchQuery.trim()) {
      setSearchHits([]);
      return;
    }
    const hits = await api.searchMessages(searchQuery);
    setSearchHits(hits);
  };

  const avatarUrl = activeCharacter?.avatar_file
    ? `/api/thumbnails/${encodeURIComponent(activeCharacter.avatar_file)}`
    : undefined;

  return (
    <main
      id="sheld"
      className="relative flex min-h-0 flex-1 flex-col items-center overflow-hidden px-2 pb-[env(safe-area-inset-bottom)] pt-2 sm:px-4"
    >
      <div className="rst-chat-surface flex min-h-0 w-full max-w-[var(--rst-chat-max-width)] flex-1 flex-col overflow-hidden rounded-t-xl border border-b-0 shadow-2xl">
        {/* Top Chat Sub-Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--SmartThemeBorderColor)] bg-black/25 px-3 py-2 text-xs sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            {activeChat ? (
              <>
                <button
                  type="button"
                  title={zh ? '返回欢迎页' : 'Welcome Screen'}
                  onClick={closeChatToWelcome}
                  className="rounded p-1 text-[var(--rst-muted)] hover:bg-white/10 hover:text-[var(--SmartThemeBodyColor)]"
                >
                  <Home className="h-3.5 w-3.5" />
                </button>
                <span className="truncate font-semibold text-[var(--SmartThemeBodyColor)]">
                  {activeCharacter?.name || activeChat.header.character_name || activeChat.title}
                </span>
                <span className="hidden rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-[var(--rst-muted)] sm:inline">
                  {messages.length} {zh ? '楼' : 'msgs'}
                </span>
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
                <span className="font-semibold tracking-wide text-[var(--SmartThemeBodyColor)]">
                  {t.appName}
                </span>
                <span className="rounded bg-[var(--rst-accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--rst-accent)]">
                  M1 MVP
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {activeChat && (
              <>
                <button
                  type="button"
                  title={zh ? 'Prompt Inspector 审计' : 'Prompt Inspector'}
                  onClick={() => void openPromptInspector()}
                  className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-white/5 px-2 py-1 text-[11px] hover:border-[var(--rst-accent)] hover:text-[var(--rst-accent)]"
                >
                  <FileSearch className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Prompt</span>
                </button>
                <button
                  type="button"
                  title={zh ? '全文搜索 (FTS5)' : 'Search (FTS5)'}
                  onClick={() => setSearchOpen((v) => !v)}
                  className="rounded border border-[var(--SmartThemeBorderColor)] bg-white/5 p-1 hover:bg-white/10"
                >
                  <Search className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title={zh ? '开启新对话' : 'New Chat'}
                  onClick={() => void createNewChatForActiveChar()}
                  className="rounded border border-[var(--SmartThemeBorderColor)] bg-white/5 p-1 hover:bg-white/10"
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                </button>
                <a
                  href={`/api/chats/${encodeURIComponent(activeChat.id)}/export`}
                  title={zh ? '无损导出 JSONL' : 'Export JSONL'}
                  className="rounded border border-[var(--SmartThemeBorderColor)] bg-white/5 p-1 hover:bg-white/10"
                >
                  <Download className="h-3.5 w-3.5" />
                </a>
              </>
            )}

            <button
              type="button"
              title={zh ? '导入 .jsonl 聊天记录' : 'Import .jsonl'}
              onClick={() => jsonlInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-white/5 px-2 py-1 text-[11px] hover:bg-white/10"
            >
              <Upload className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">JSONL</span>
            </button>
            <input
              ref={jsonlInputRef}
              type="file"
              accept=".jsonl"
              className="hidden"
              onChange={(e) => {
                void handleImportJsonl(e.target.files?.[0]);
                e.target.value = '';
              }}
            />

            {/* Health Pill */}
            <div className="ml-1 flex items-center">
              {health.kind === 'loading' && (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--rst-muted)]" />
              )}
              {health.kind === 'ok' && (
                <span
                  title={`Rust-SillyTavern v${health.data.version} · ${health.data.storage.journal_mode.toUpperCase()} / FTS5`}
                  className="inline-flex items-center text-[var(--rst-success)]"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                </span>
              )}
              {health.kind === 'error' && (
                <button
                  type="button"
                  onClick={() => void refreshHealth()}
                  title={health.message}
                  className="inline-flex items-center text-[var(--rst-warning)]"
                >
                  <AlertCircle className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* FTS5 Search Popover */}
        {searchOpen && (
          <div className="border-b border-[var(--SmartThemeBorderColor)] bg-black/35 p-3 text-xs">
            <div className="flex gap-2">
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void runSearch();
                }}
                placeholder={zh ? 'SQLite FTS5 全文搜索所有聊天记录…' : 'Search all chats (FTS5)…'}
                className="flex-1 rounded border border-[var(--SmartThemeBorderColor)] bg-black/40 px-2.5 py-1.5"
              />
              <button
                type="button"
                onClick={() => void runSearch()}
                className="rounded bg-[var(--rst-accent)] px-3 py-1.5 font-medium text-slate-950"
              >
                {zh ? '搜索' : 'Search'}
              </button>
            </div>
            {searchHits.length > 0 && (
              <div className="mt-2 max-h-44 space-y-1 overflow-y-auto">
                {searchHits.map((hit) => (
                  <button
                    key={hit.message_id}
                    type="button"
                    onClick={async () => {
                      await openChat(hit.chat_id);
                      setSearchOpen(false);
                    }}
                    className="block w-full rounded border border-white/5 bg-black/25 px-2.5 py-1.5 text-left hover:border-[var(--rst-accent)]"
                  >
                    <span className="font-semibold text-[var(--rst-accent)]">
                      {hit.name} #{hit.mes_index}:
                    </span>{' '}
                    <span className="text-[var(--SmartThemeEmColor)]">{hit.snippet}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Error Toast Banner */}
        {lastError && (
          <div className="flex items-center justify-between gap-2 border-b border-red-500/40 bg-red-500/15 px-4 py-2 text-xs text-red-200">
            <span className="break-all">{lastError}</span>
            <button
              type="button"
              onClick={clearError}
              className="shrink-0 rounded px-2 py-0.5 hover:bg-white/10"
            >
              ✕
            </button>
          </div>
        )}

        {/* Main Chat Message Stream (#chat) or Welcome Screen */}
        <div id="chat" ref={scrollParentRef} className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5">
          {!activeChat ? (
            <div className="space-y-4">
              <section className="rounded-xl border border-[var(--SmartThemeBorderColor)] bg-gradient-to-br from-white/[0.05] to-white/[0.02] p-5 shadow-sm">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--rst-accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--rst-accent)]">
                  Rust-SillyTavern · M1 Windows MVP
                </div>
                <h1 className="mt-2 text-lg font-semibold text-[var(--SmartThemeBodyColor)]">
                  {t.welcomeTitle}
                </h1>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--SmartThemeEmColor)]">
                  {zh
                    ? '可以直接导入你现有的角色卡（PNG/JSON）、世界书、Chat Completion 预设和 .jsonl 聊天记录；配置好 API Key 后即可流畅流式对话。'
                    : 'Import your existing SillyTavern character cards (PNG/JSON), worldbooks, Chat Completion presets, and .jsonl logs, configure your API key, and start chatting.'}
                </p>

                <div className="mt-4 flex flex-wrap gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => toggleDrawer('characters')}
                    className="rounded-lg bg-[var(--rst-accent)] px-3.5 py-2 font-medium text-slate-950 hover:brightness-110"
                  >
                    {zh ? '导入 / 选择角色卡' : 'Characters'}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleDrawer('api-connections')}
                    className="rounded-lg border border-[var(--SmartThemeBorderColor)] bg-white/5 px-3.5 py-2 hover:bg-white/10"
                  >
                    {zh ? '配置 API 连接' : 'API Connections'}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleDrawer('ai-config')}
                    className="rounded-lg border border-[var(--SmartThemeBorderColor)] bg-white/5 px-3.5 py-2 hover:bg-white/10"
                  >
                    {zh ? '导入预设' : 'Presets'}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleDrawer('world-info')}
                    className="rounded-lg border border-[var(--SmartThemeBorderColor)] bg-white/5 px-3.5 py-2 hover:bg-white/10"
                  >
                    {zh ? '导入世界书' : 'World Info'}
                  </button>
                  <button
                    type="button"
                    onClick={() => jsonlInputRef.current?.click()}
                    className="rounded-lg border border-[var(--SmartThemeBorderColor)] bg-white/5 px-3.5 py-2 hover:bg-white/10"
                  >
                    {zh ? '导入 .jsonl 聊天' : 'Import .jsonl'}
                  </button>
                </div>
              </section>

              {/* Recent Chats */}
              <section className="space-y-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--rst-muted)]">
                  {zh ? `最近聊天 (${chats.length})` : `Recent Chats (${chats.length})`}
                </h2>
                {chats.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[var(--SmartThemeBorderColor)] p-6 text-center text-xs text-[var(--rst-muted)]">
                    {zh ? '暂无聊天记录，选择角色卡或导入 .jsonl 即可开始。' : 'No chats yet.'}
                  </div>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {chats.slice(0, 12).map((chat) => (
                      <div
                        key={chat.id}
                        className="group flex items-start justify-between gap-2 rounded-xl border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3 transition hover:border-[var(--rst-accent)]/60 hover:bg-white/[0.04]"
                      >
                        <button
                          type="button"
                          onClick={() => void openChat(chat.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold text-[var(--SmartThemeBodyColor)]">
                              {chat.title}
                            </span>
                            <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-[var(--rst-muted)]">
                              {chat.message_count}
                            </span>
                          </div>
                          {chat.last_message_preview && (
                            <p className="mt-1 line-clamp-2 text-xs text-[var(--rst-muted)]">
                              {chat.last_message_preview}
                            </p>
                          )}
                        </button>
                        <button
                          type="button"
                          title={zh ? '删除对话' : 'Delete chat'}
                          onClick={async () => {
                            await api.deleteChat(chat.id);
                            await refreshChats();
                          }}
                          className="rounded p-1 text-[var(--rst-muted)] opacity-0 hover:bg-red-500/20 hover:text-red-300 group-hover:opacity-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          ) : (
            <div>
              {/* Virtualized message rows */}
              <div
                style={{
                  height: `${rowVirtualizer.getTotalSize()}px`,
                  width: '100%',
                  position: 'relative',
                }}
              >
                {rowVirtualizer.getVirtualItems().map((vRow) => {
                  const msg = messages[vRow.index];
                  return (
                    <div
                      key={msg.id}
                      data-index={vRow.index}
                      ref={rowVirtualizer.measureElement}
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        transform: `translateY(${vRow.start}px)`,
                      }}
                      className="pb-3"
                    >
                      <ChatMessageItem
                        message={msg}
                        avatarUrl={avatarUrl}
                        zh={zh}
                        onEdit={handleEditMessage}
                        onToggleHidden={handleToggleHidden}
                        onDelete={handleDeleteMessage}
                        onSwipe={handleSwipe}
                      />
                    </div>
                  );
                })}
              </div>

              {/* Live Streaming Bubble */}
              {isGenerating && (
                <article className="mes mt-2 flex gap-3 rounded-xl border border-[var(--rst-accent)]/50 bg-black/30 p-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--rst-accent)]/50 bg-sky-500/20 text-xs font-bold text-sky-200">
                    <Loader2 className="h-4 w-4 animate-spin" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-[var(--rst-accent)]">
                      {activeCharacter?.name || activeChat.header.character_name || 'Assistant'}{' '}
                      <span className="text-xs font-normal text-[var(--rst-muted)]">
                        {zh ? '生成中…' : 'Streaming…'}
                      </span>
                    </div>
                    {streamingReasoning && (
                      <div className="mes_reasoning mt-2 whitespace-pre-wrap rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/30 p-2.5 text-xs italic text-[var(--SmartThemeEmColor)]">
                        {streamingReasoning}
                      </div>
                    )}
                    <div className="mes_text prose prose-invert mt-1.5 max-w-none break-words text-sm leading-relaxed text-[var(--SmartThemeBodyColor)]">
                      <Markdown remarkPlugins={[remarkGfm]}>
                        {streamingText || '▍'}
                      </Markdown>
                    </div>
                  </div>
                </article>
              )}
            </div>
          )}
        </div>

        {/* Action & Quick Reply Bar (#qr--bar) */}
        <div
          id="qr--bar"
          className="flex flex-wrap items-center gap-1.5 border-t border-[var(--SmartThemeBorderColor)] bg-black/20 px-3 py-1.5 text-xs"
        >
          <button
            type="button"
            disabled={!activeChat || isGenerating}
            onClick={() => void runGenerate('regenerate')}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] bg-white/[0.04] px-2.5 py-1 text-[var(--SmartThemeEmColor)] hover:border-[var(--rst-accent)] hover:bg-[var(--rst-accent-soft)] disabled:opacity-35"
          >
            <RotateCcw className="h-3 w-3" /> {zh ? '重新生成 (Swipe)' : 'Regenerate'}
          </button>
          <button
            type="button"
            disabled={!activeChat || isGenerating}
            onClick={() => void runGenerate('continue')}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] bg-white/[0.04] px-2.5 py-1 text-[var(--SmartThemeEmColor)] hover:border-[var(--rst-accent)] hover:bg-[var(--rst-accent-soft)] disabled:opacity-35"
          >
            <FastForward className="h-3 w-3" /> {zh ? '继续生成' : 'Continue'}
          </button>
          <button
            type="button"
            disabled={!activeChat || isGenerating}
            onClick={() => void runGenerate('impersonate')}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] bg-white/[0.04] px-2.5 py-1 text-[var(--SmartThemeEmColor)] hover:border-[var(--rst-accent)] hover:bg-[var(--rst-accent-soft)] disabled:opacity-35"
          >
            <UserPen className="h-3 w-3" /> {zh ? '代写回复' : 'Impersonate'}
          </button>
          <button
            type="button"
            disabled={!activeChat}
            onClick={() => void openPromptInspector()}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] bg-white/[0.04] px-2.5 py-1 text-[var(--SmartThemeEmColor)] hover:border-[var(--rst-accent)] hover:bg-[var(--rst-accent-soft)] disabled:opacity-35"
          >
            <FileSearch className="h-3 w-3" /> {zh ? '检查 Prompt' : 'Inspect Prompt'}
          </button>
        </div>

        {/* Bottom Composer (#form_sheld) */}
        <form
          id="form_sheld"
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="flex items-end gap-1.5 border-t border-[var(--SmartThemeBorderColor)] bg-black/35 px-3 py-2.5"
        >
          <button
            id="options_button"
            type="button"
            title={t.optionsMenu}
            onClick={() => toggleDrawer('user-settings')}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--rst-muted)] hover:bg-white/10 hover:text-[var(--SmartThemeBodyColor)]"
          >
            <Menu className="h-4 w-4" />
          </button>

          <button
            id="extensionsMenuButton"
            type="button"
            title={t.extensionsMenu}
            onClick={() => toggleDrawer('extensions')}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--rst-muted)] hover:bg-white/10 hover:text-[var(--SmartThemeBodyColor)]"
          >
            <Wand2 className="h-4 w-4" />
          </button>

          <button
            type="button"
            title={zh ? '导入 .jsonl 聊天' : 'Import .jsonl'}
            onClick={() => jsonlInputRef.current?.click()}
            className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--rst-muted)] hover:bg-white/10 hover:text-[var(--SmartThemeBodyColor)] sm:flex"
          >
            <Paperclip className="h-4 w-4" />
          </button>

          <textarea
            id="send_textarea"
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder={
              zh
                ? '输入消息，Enter 发送，Shift+Enter 换行…'
                : 'Type a message (Enter to send, Shift+Enter for newline)…'
            }
            className="max-h-36 min-h-[40px] flex-1 resize-none rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/35 px-3 py-2 text-sm text-[var(--SmartThemeBodyColor)] placeholder:text-[var(--rst-muted)] focus:border-[var(--rst-accent)] focus:outline-none"
          />

          {isGenerating ? (
            <button
              id="mes_stop"
              type="button"
              title={t.stop}
              onClick={() => void abortActiveGeneration()}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-red-500/85 text-white transition hover:bg-red-500"
            >
              <Square className="h-4 w-4 fill-current" />
            </button>
          ) : (
            <button
              id="send_but"
              type="submit"
              title={t.send}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--rst-accent)] text-slate-950 transition hover:brightness-110"
            >
              <Send className="h-4 w-4" />
            </button>
          )}
        </form>
      </div>
    </main>
  );
}
