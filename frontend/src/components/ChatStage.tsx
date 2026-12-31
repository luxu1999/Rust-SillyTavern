import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
  ArrowLeft,
  Archive,
  Trash2,
  GitBranch,
  CheckSquare,
  Eye,
  EyeOff,
  Users,
  FileText,
  X,
  Check,
  Mic,
  Volume2,
  Wrench,
  BookMarked,
  Globe,
  SlidersHorizontal,
  Star,
  UserRound,
  ImagePlus,
  ChevronUp,
  ChevronDown,
  Copy,
} from 'lucide-react';
import { api, type SearchHit, type StoredMessage } from '@/api/client';
import { m2Api, type RegexScript } from '@/api/m2Client';
import { m3Api } from '@/api/m3Client';
import { MESSAGES } from '@/i18n/messages';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useM3Store } from '@/stores/m3Store';
import { useM4Store } from '@/stores/m4Store';
import { useUiStore } from '@/stores/uiStore';
import { ChatMessageItem } from '@/features/chat/ChatMessageItem';
import { ChatScrollControls } from '@/features/chat/ChatScrollControls';
import { executeStScript, SLASH_COMMANDS_CATALOG } from '@/features/stscript/engine';
import {
  attachExtensionsMenu,
  closeOpenPluginDrawers,
  detachExtensionsMenu,
  stEventSource,
  ST_EVENT_TYPES,
} from '@/compat/stShim';

/** Role & length aware initial height estimate so upward scrolling into unmeasured short user
 *  messages (~95px) vs tall AI cards doesn't produce sudden estimate-to-actual snaps. */
function estimateMessageHeight(msg: StoredMessage | undefined): number {
  if (!msg) return 180;
  const text = msg.content || '';
  const lineBreaks = (text.match(/\n/g) ?? []).length;
  if (msg.role === 'user') {
    const visualLines = Math.max(1, Math.ceil(text.length / 36) + lineBreaks);
    return Math.min(420, Math.max(88, 76 + visualLines * 22));
  }
  const hasRichHtml = /```html|<!doctype|<html|<style|<table/i.test(text);
  const hasReasoning = Boolean(msg.reasoning && msg.reasoning.trim().length > 0);
  const visualLines = Math.max(2, Math.ceil(text.length / 40) + lineBreaks);
  return Math.min(
    2200,
    Math.max(130, 96 + visualLines * 22 + (hasReasoning ? 48 : 0) + (hasRichHtml ? 360 : 0)),
  );
}

export function ChatStage() {
  const locale = useUiStore((s) => s.locale);
  const health = useUiStore((s) => s.health);
  const activeDrawer = useUiStore((s) => s.activeDrawer);
  const refreshHealth = useUiStore((s) => s.refreshHealth);
  const toggleDrawer = useUiStore((s) => s.toggleDrawer);
  const openCharacterEditor = useUiStore((s) => s.openCharacterEditor);

  const activeChat = useAppStore((s) => s.activeChat);
  const activeCharacter = useAppStore((s) => s.activeCharacter);
  const characters = useAppStore((s) => s.characters);
  const personas = useAppStore((s) => s.personas);
  const activePersonaId = useAppStore((s) => s.activePersonaId);
  const chats = useAppStore((s) => s.chats);
  const isGenerating = useAppStore((s) => s.isGenerating);
  const isAborting = useAppStore((s) => s.isAborting);
  const streamingText = useAppStore((s) => s.streamingText);
  const streamingReasoning = useAppStore((s) => s.streamingReasoning);
  const streamingAction = useAppStore((s) => s.streamingAction);
  const streamingTargetMessageId = useAppStore((s) => s.streamingTargetMessageId);
  const streamingTargetSwipeIndex = useAppStore((s) => s.streamingTargetSwipeIndex);
  const lastCompletedGeneration = useAppStore((s) => s.lastCompletedGeneration);
  const lastError = useAppStore((s) => s.lastError);
  const impersonateDraft = useAppStore((s) => s.impersonateDraft);

  const openChat = useAppStore((s) => s.openChat);
  const selectCharacterAndOpenChat = useAppStore((s) => s.selectCharacterAndOpenChat);
  const createNewChat = useAppStore((s) => s.createNewChat);
  const closeChatToWelcome = useAppStore((s) => s.closeChatToWelcome);
  const refreshChats = useAppStore((s) => s.refreshChats);
  const sendUserMessageAndGenerate = useAppStore((s) => s.sendUserMessageAndGenerate);
  const runGenerate = useAppStore((s) => s.runGenerate);
  const abortActiveGeneration = useAppStore((s) => s.abortActiveGeneration);
  const replaceMessageInActiveChat = useAppStore((s) => s.replaceMessageInActiveChat);
  const clearImpersonateDraft = useAppStore((s) => s.clearImpersonateDraft);
  const clearError = useAppStore((s) => s.clearError);
  const openPromptInspector = useAppStore((s) => s.openPromptInspector);
  const wordCountPresets = useAppStore((s) => s.wordCountPresets);
  const activeWordCountSlot = useAppStore((s) => s.activeWordCountSlot);
  const toggleWordCountSlot = useAppStore((s) => s.toggleWordCountSlot);
  const setWordCountPresets = useAppStore((s) => s.setWordCountPresets);
  const resetWordCountPresets = useAppStore((s) => s.resetWordCountPresets);

  const globalRegex = useM2Store((s) => s.regexScripts);
  const presetRegex = useM2Store((s) => s.presetRegexScripts);
  const quickReplySets = useM2Store((s) => s.quickReplySets);
  const allowIframeScripts = useM2Store((s) => s.allowIframeScripts);
  const reasoningAutoExpand = useM2Store((s) => s.reasoningAutoExpand);
  const hideReasoningBlock = useM2Store((s) => s.hideReasoningBlock);
  const autoJumpToLatestTop = useM2Store((s) => s.autoJumpToLatestTop);
  const setBranchModalOpen = useM2Store((s) => s.setBranchModalOpen);
  const showToast = useM2Store((s) => s.showToast);

  const groups = useM3Store((s) => s.groups);
  const extensionLoadStatus = useM3Store((s) => s.extensionLoadStatus);
  const activeGroupId = useM3Store((s) => s.activeGroupId);
  const pendingImages = useM3Store((s) => s.pendingImages);
  const pendingDocs = useM3Store((s) => s.pendingDocs);
  const addPendingImage = useM3Store((s) => s.addPendingImage);
  const removePendingImage = useM3Store((s) => s.removePendingImage);
  const addPendingDoc = useM3Store((s) => s.addPendingDoc);
  const removePendingDoc = useM3Store((s) => s.removePendingDoc);
  const refreshBackups = useM3Store((s) => s.refreshBackups);

  const expressionsEnabled = useM4Store((s) => s.expressionsEnabled);
  const activeSprites = useM4Store((s) => s.activeSprites);
  const currentEmotion = useM4Store((s) => s.currentEmotion);
  const movingUi = useM4Store((s) => s.movingUi);
  const lastLogprobs = useM4Store((s) => s.lastLogprobs);
  const lastToolCalls = useM4Store((s) => s.lastToolCalls);
  const speakText = useM4Store((s) => s.speakText);

  const [listeningStt, setListeningStt] = useState(false);
  const [activeBottomMenu, setActiveBottomMenu] = useState<'none' | 'options' | 'extensions'>('none');
  const [mobileWordCountOpen, setMobileWordCountOpen] = useState(false);
  const [wordCountEditorOpen, setWordCountEditorOpen] = useState(false);
  const [wordCountDrafts, setWordCountDrafts] = useState<[string, string, string]>([
    String(wordCountPresets[0]),
    String(wordCountPresets[1]),
    String(wordCountPresets[2]),
  ]);
  const optionsMenuOpen = activeBottomMenu === 'options';
  const extMenuOpen = activeBottomMenu === 'extensions';
  const optionsMenuRef = useRef<HTMLDivElement>(null);
  const extMenuRef = useRef<HTMLDivElement>(null);
  const optionsBtnRef = useRef<HTMLButtonElement>(null);
  const extBtnRef = useRef<HTMLButtonElement>(null);
  const extMenuSlotRef = useRef<HTMLDivElement>(null);
  const wordCountPopoverRef = useRef<HTMLDivElement>(null);
  const wordCountGearBtnRef = useRef<HTMLButtonElement>(null);
  const wordCountMobileGearBtnRef = useRef<HTMLButtonElement>(null);

  const [draft, setDraft] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [pendingJsonl, setPendingJsonl] = useState<{
    fileName: string;
    title: string;
    jsonl: string;
    messageCount: number;
  } | null>(null);
  const [importingJsonl, setImportingJsonl] = useState(false);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newChatTitle, setNewChatTitle] = useState('');
  const [newChatCharId, setNewChatCharId] = useState<string>('');
  const [creatingChat, setCreatingChat] = useState(false);
  const scrollParentRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const jsonlInputRef = useRef<HTMLInputElement>(null);
  const attachInputRef = useRef<HTMLInputElement>(null);

  const activeGroup = useMemo(
    () => (activeGroupId ? groups.find((g) => g.id === activeGroupId) ?? null : null),
    [groups, activeGroupId],
  );
  const activeGroupMembers = useMemo(() => {
    if (!activeGroup) return [];
    return activeGroup.members
      .filter((id) => !activeGroup.muted.includes(id))
      .map((id) => characters.find((c) => c.id === id))
      .filter((c): c is NonNullable<typeof c> => Boolean(c));
  }, [activeGroup, characters]);

  const t = MESSAGES[locale];
  const zh = locale === 'zh-CN';
  const messages = activeChat?.messages ?? [];

  // Combine Display Regex scripts in ST priority: Global -> Preset -> Character Scoped
  const displayRegexScripts = useMemo<RegexScript[]>(() => {
    const cardExt = activeCharacter?.card.data.extensions as
      | { regex_scripts?: RegexScript[] }
      | undefined;
    const cardList = Array.isArray(cardExt?.regex_scripts) ? cardExt.regex_scripts : [];
    return [...globalRegex.map((r) => r.script), ...presetRegex, ...cardList];
  }, [globalRegex, presetRegex, activeCharacter]);

  const activeQrButtons = useMemo(
    () => quickReplySets.filter((s) => s.enabled).flatMap((s) => s.items),
    [quickReplySets],
  );

  // Slash command autocomplete suggestions when draft starts with `/`
  const slashSuggestions = useMemo(() => {
    const trimmed = draft.trimStart();
    if (!trimmed.startsWith('/') || trimmed.includes(' ')) return [];
    const q = trimmed.toLowerCase();
    return SLASH_COMMANDS_CATALOG.filter((c) => c.name.startsWith(q)).slice(0, 6);
  }, [draft]);

  useEffect(() => {
    if (/Android/i.test(navigator.userAgent)) {
      document.documentElement.classList.add('rst-android');
    }
  }, []);

  useEffect(() => {
    if (impersonateDraft !== null) {
      setDraft(impersonateDraft);
      if (!isGenerating) {
        clearImpersonateDraft();
      }
    }
  }, [impersonateDraft, isGenerating, clearImpersonateDraft]);

  // Smooth single-line auto-grow textarea (starts sleek on mobile and grows up to 128px)
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(128, ta.scrollHeight)}px`;
  }, [draft]);

  useEffect(() => {
    setBulkMode(false);
    setSelectedIds([]);
    setActiveBottomMenu('none');
    setWordCountEditorOpen(false);
  }, [activeChat?.id]);

  useEffect(() => {
    if (!wordCountEditorOpen) return undefined;
    const handleOutside = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (
        wordCountPopoverRef.current?.contains(target) ||
        wordCountGearBtnRef.current?.contains(target) ||
        wordCountMobileGearBtnRef.current?.contains(target)
      ) {
        return;
      }
      setWordCountEditorOpen(false);
    };
    const handleEsc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setWordCountEditorOpen(false);
    };
    document.addEventListener('pointerdown', handleOutside, true);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('pointerdown', handleOutside, true);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [wordCountEditorOpen]);

  useEffect(() => {
    if (activeDrawer) {
      setActiveBottomMenu('none');
    }
  }, [activeDrawer]);

  useEffect(() => {
    if (activeBottomMenu === 'none') return undefined;

    const handleOutsidePointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (
        optionsMenuRef.current?.contains(target) ||
        extMenuRef.current?.contains(target) ||
        optionsBtnRef.current?.contains(target) ||
        extBtnRef.current?.contains(target)
      ) {
        return;
      }
      setActiveBottomMenu('none');
    };

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !document.querySelector('dialog.popup[open]')) {
        setActiveBottomMenu('none');
      }
    };

    const handleWindowBlur = () => {
      if (document.activeElement?.tagName === 'IFRAME') {
        setActiveBottomMenu('none');
      }
    };

    document.addEventListener('pointerdown', handleOutsidePointerDown, true);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [activeBottomMenu]);

  useEffect(() => {
    if (extMenuOpen && extMenuSlotRef.current) {
      attachExtensionsMenu(extMenuSlotRef.current);
      return () => detachExtensionsMenu();
    }
    detachExtensionsMenu();
    return undefined;
  }, [extMenuOpen]);

  const handleSaveBackupSnapshot = async () => {
    if (!activeChat) return;
    try {
      const entry = await m3Api.createBackup(activeChat.id);
      await refreshBackups();
      showToast(zh ? `已保存聊天快照备份：${entry.filename}` : `Backup saved: ${entry.filename}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const loadedExtKey = useMemo(
    () =>
      Object.entries(extensionLoadStatus)
        .filter(([, v]) => v.status === 'loaded')
        .map(([k]) => k)
        .sort()
        .join(','),
    [extensionLoadStatus],
  );

  // Emit official SillyTavern `chatLoaded` (and re-notify mounted `#chat > .mes` if extensions
  // finish booting after a chat is already open) AFTER React commits the DOM.
  useEffect(() => {
    if (!activeChat?.id) return undefined;
    const raf1 = window.requestAnimationFrame(() => {
      const chatEl = scrollParentRef.current;
      if (chatEl && loadedExtKey) {
        chatEl.querySelectorAll<HTMLElement>(':scope > .mes').forEach((node) => {
          const mesId = Number(node.getAttribute('mesid'));
          if (Number.isNaN(mesId)) return;
          const isUserAttr = node.getAttribute('is_user') === 'true';
          void stEventSource.emit(
            isUserAttr
              ? ST_EVENT_TYPES.USER_MESSAGE_RENDERED
              : ST_EVENT_TYPES.CHARACTER_MESSAGE_RENDERED,
            mesId,
          );
        });
      }
      void stEventSource.emit(ST_EVENT_TYPES.CHAT_LOADED);
    });
    return () => window.cancelAnimationFrame(raf1);
  }, [activeChat?.id, loadedExtKey]);

  const rowVirtualizer = useVirtualizer({
    count: messages.length,
    getScrollElement: () => scrollParentRef.current,
    getItemKey: (index) => messages[index]?.id ?? index,
    estimateSize: (index) => estimateMessageHeight(messages[index]),
    overscan: 6,
    gap: 12,
    paddingStart: 12,
    paddingEnd: 24,
  });

  type ScrollTarget =
    | { mode: 'latest-top'; chatId: string; index: number; expiresAt: number }
    | {
        mode: 'continue-anchor';
        chatId: string;
        index: number;
        offsetWithinItemPx: number;
        expiresAt: number;
      }
    | { mode: 'bottom'; chatId: string; expiresAt: number }
    | null;

  const scrollTargetRef = useRef<ScrollTarget>(null);
  const stabilizeRafRef = useRef<number>(0);
  const lastOpenedChatIdRef = useRef<string | null>(null);
  const lastHandledGenSeqRef = useRef<number>(0);
  const continueAnchorRef = useRef<{ msgId: number; offsetPx: number } | null>(null);
  const wasNearBottomRef = useRef(true);

  // Override TanStack Virtual's default upward-scroll skip: when an older AI message (e.g. plugin
  // iframe / status bar / image) strictly ABOVE the viewport finishes expanding while the user is
  // scrolling UP, always compensate `scrollTop` by `delta` so visible messages (especially short
  // user messages) never jump downward.
  rowVirtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, instance) => {
    if (scrollTargetRef.current !== null) return false;
    const offset = instance.scrollOffset ?? scrollParentRef.current?.scrollTop ?? 0;
    const isFirstMeasure = !instance.itemSizeCache.has(item.key);
    return isFirstMeasure ? item.start < offset : item.start + item.size <= offset + 2;
  };

  const virtualTotalSize = rowVirtualizer.getTotalSize();
  const virtualItems = rowVirtualizer.getVirtualItems();
  const currentScrollTop = scrollParentRef.current?.scrollTop ?? 0;
  const firstOnScreenItem =
    virtualItems.find((v) => v.end > currentScrollTop + 20) ?? virtualItems[0];
  const firstVisibleIndex = firstOnScreenItem
    ? firstOnScreenItem.index
    : Math.max(0, messages.length - 1);

  const cancelAutoScroll = () => {
    scrollTargetRef.current = null;
    if (stabilizeRafRef.current) {
      window.cancelAnimationFrame(stabilizeRafRef.current);
      stabilizeRafRef.current = 0;
    }
  };

  // Track whether the user is near the bottom + cancel auto-scroll lock on manual interaction
  useEffect(() => {
    const el = scrollParentRef.current;
    if (!el) return;
    const onScroll = () => {
      const dist = el.scrollHeight - el.clientHeight - el.scrollTop;
      wasNearBottomRef.current = dist <= 80;
    };
    const onManual = () => {
      cancelAutoScroll();
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('wheel', onManual, { passive: true });
    el.addEventListener('touchstart', onManual, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('wheel', onManual);
      el.removeEventListener('touchstart', onManual);
    };
  }, []);

  // Align viewport precisely to a target (`latest-top`, `continue-anchor`, or `bottom`)
  const applyScrollTarget = (target: NonNullable<ScrollTarget>) => {
    const el = scrollParentRef.current;
    if (!el) return;
    if (target.mode === 'latest-top') {
      const lastIdx = Math.min(target.index, Math.max(0, messages.length - 1));
      rowVirtualizer.scrollToIndex(lastIdx, { align: 'start', behavior: 'auto' });
      const vItem = rowVirtualizer.getVirtualItems().find((v) => v.index === lastIdx);
      if (vItem) {
        const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
        el.scrollTop = Math.min(maxScroll, vItem.start);
      }
      el.dispatchEvent(new Event('scroll'));
    } else if (target.mode === 'continue-anchor') {
      const targetIdx = Math.min(target.index, Math.max(0, messages.length - 1));
      rowVirtualizer.scrollToIndex(targetIdx, { align: 'start', behavior: 'auto' });
      const vItem = rowVirtualizer.getVirtualItems().find((v) => v.index === targetIdx);
      if (vItem) {
        const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
        // Keep ~48px of the preceding text above the continuation seam for smooth reading flow
        const desiredTop = vItem.start + Math.max(0, target.offsetWithinItemPx - 48);
        el.scrollTop = Math.min(maxScroll, desiredTop);
      }
      el.dispatchEvent(new Event('scroll'));
    } else if (target.mode === 'bottom') {
      if (messages.length > 0) {
        rowVirtualizer.scrollToIndex(messages.length - 1, { align: 'end', behavior: 'auto' });
      }
      el.scrollTop = el.scrollHeight;
      el.dispatchEvent(new Event('scroll'));
    }
  };

  // Multi-frame stabilization: keeps target pinned while Markdown/HTML/plugin iframes settle height,
  // and yields immediately if the user scrolls manually.
  const startStabilizedScroll = (target: NonNullable<ScrollTarget>, maxFrames = 40) => {
    cancelAutoScroll();
    scrollTargetRef.current = target;
    applyScrollTarget(target);

    let frameCount = 0;
    const stabilize = () => {
      const cur = scrollTargetRef.current;
      if (cur !== target) return;
      applyScrollTarget(cur);
      frameCount += 1;
      if (performance.now() < cur.expiresAt && frameCount < maxFrames) {
        stabilizeRafRef.current = window.requestAnimationFrame(stabilize);
      } else {
        stabilizeRafRef.current = 0;
      }
    };
    stabilizeRafRef.current = window.requestAnimationFrame(stabilize);
  };

  // Snapshot the exact pixel bottom of `.mes_text` when `continue_append` starts so after Continue
  // finishes we can jump directly to the seam where the newly continued paragraph begins.
  useLayoutEffect(() => {
    if (!isGenerating || streamingAction !== 'continue_append' || streamingTargetMessageId == null) {
      return;
    }
    if (continueAnchorRef.current?.msgId === streamingTargetMessageId) {
      return;
    }
    const targetIdx = messages.findIndex((m) => m.id === streamingTargetMessageId);
    const chatEl = scrollParentRef.current;
    if (targetIdx < 0 || !chatEl) return;
    const articleEl = chatEl.querySelector<HTMLElement>(
      `:scope > .mes[data-mesid="${targetIdx}"]`,
    );
    const mesTextEl = articleEl?.querySelector<HTMLElement>('.mes_text');
    if (articleEl && mesTextEl) {
      const artRect = articleEl.getBoundingClientRect();
      const txtRect = mesTextEl.getBoundingClientRect();
      const offsetPx = Math.max(0, Math.round(txtRect.bottom - artRect.top));
      continueAnchorRef.current = { msgId: streamingTargetMessageId, offsetPx };
    }
  }, [isGenerating, streamingAction, streamingTargetMessageId, messages]);

  // Trigger "land at TOP of latest message" synchronously in useLayoutEffect BEFORE paint
  // so 200+ message chats jump straight to the latest message without transiently triggering
  // plugin iframe rendering on message #0..#10.
  useLayoutEffect(() => {
    const chatId = activeChat?.id ?? null;
    if (!chatId || messages.length === 0) {
      lastOpenedChatIdRef.current = chatId;
      cancelAutoScroll();
      return undefined;
    }
    if (lastOpenedChatIdRef.current !== chatId) {
      lastOpenedChatIdRef.current = chatId;
      startStabilizedScroll(
        {
          mode: 'latest-top',
          chatId,
          index: messages.length - 1,
          expiresAt: performance.now() + 2600,
        },
        40,
      );
      return () => {
        if (stabilizeRafRef.current) {
          window.cancelAnimationFrame(stabilizeRafRef.current);
          stabilizeRafRef.current = 0;
        }
      };
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChat?.id, messages.length]);

  // Post-generation auto-jump: after AI finishes generating, jump directly to the TOP of the newly
  // generated reply (for normal/empty-send/regenerate) or to the exact start of the continued
  // segment (for Continue), while yielding immediately if the user interacts manually.
  useEffect(() => {
    if (!lastCompletedGeneration || !activeChat) return;
    if (lastCompletedGeneration.seq === lastHandledGenSeqRef.current) return;
    lastHandledGenSeqRef.current = lastCompletedGeneration.seq;

    if (!autoJumpToLatestTop) {
      continueAnchorRef.current = null;
      return;
    }
    if (lastCompletedGeneration.chatId !== activeChat.id) {
      continueAnchorRef.current = null;
      return;
    }

    const targetIdx = messages.findIndex((m) => m.id === lastCompletedGeneration.messageId);
    if (targetIdx < 0) {
      continueAnchorRef.current = null;
      return;
    }

    if (lastCompletedGeneration.action === 'continue_append') {
      const captured = continueAnchorRef.current;
      continueAnchorRef.current = null;
      let offsetWithinItemPx =
        captured && captured.msgId === lastCompletedGeneration.messageId ? captured.offsetPx : 0;

      if (offsetWithinItemPx <= 0 && lastCompletedGeneration.preContinueLength) {
        const msg = messages[targetIdx];
        const totalLen = Math.max(1, msg?.content.length ?? 1);
        const ratio = Math.min(0.95, Math.max(0.05, lastCompletedGeneration.preContinueLength / totalLen));
        const vItem = rowVirtualizer.getVirtualItems().find((v) => v.index === targetIdx);
        const itemH = vItem?.size ?? estimateMessageHeight(msg);
        offsetWithinItemPx = Math.round(itemH * ratio);
      }

      startStabilizedScroll(
        {
          mode: 'continue-anchor',
          chatId: activeChat.id,
          index: targetIdx,
          offsetWithinItemPx,
          expiresAt: performance.now() + 2400,
        },
        36,
      );
    } else if (
      lastCompletedGeneration.action === 'append' ||
      lastCompletedGeneration.action === 'regenerate_swipe'
    ) {
      continueAnchorRef.current = null;
      startStabilizedScroll(
        {
          mode: 'latest-top',
          chatId: activeChat.id,
          index: targetIdx,
          expiresAt: performance.now() + 2600,
        },
        40,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastCompletedGeneration, activeChat?.id, autoJumpToLatestTop]);

  // Re-apply active stabilization target whenever dynamic virtualizer measurements change total height
  useEffect(() => {
    const cur = scrollTargetRef.current;
    if (!cur || !activeChat || cur.chatId !== activeChat.id) return;
    if (performance.now() > cur.expiresAt) {
      scrollTargetRef.current = null;
      return;
    }
    const rafId = window.requestAnimationFrame(() => {
      if (scrollTargetRef.current === cur) {
        applyScrollTarget(cur);
      }
    });
    return () => window.cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [virtualTotalSize]);

  // Smoothly follow live streaming output in `#chat` (never hijack scroll during `impersonate`)
  useEffect(() => {
    const el = scrollParentRef.current;
    if (
      !el ||
      !activeChat ||
      streamingAction === 'impersonate' ||
      (!isGenerating && !streamingText && !streamingReasoning)
    ) {
      return;
    }
    if (wasNearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [activeChat, isGenerating, streamingAction, streamingText, streamingReasoning]);

  const handleJumpToBottom = () => {
    if (!activeChat) return;
    wasNearBottomRef.current = true;
    startStabilizedScroll(
      {
        mode: 'bottom',
        chatId: activeChat.id,
        expiresAt: performance.now() + 900,
      },
      16,
    );
  };

  const handleSend = async () => {
    const trimmed = draft.trim();
    const hasAttach = pendingImages.length > 0 || pendingDocs.length > 0;
    if (isGenerating) return;
    if (!trimmed && !hasAttach) {
      // Official SillyTavern empty-send contract (`sendTextareaMessage` -> `Generate('normal')`):
      // Inside an active chat, pressing Send with an empty box generates a new AI reply floor
      // directly without inserting a blank user turn (e.g. right after deleting the last AI reply).
      if (!activeChat) return;
      wasNearBottomRef.current = true;
      await runGenerate('normal');
      return;
    }
    setDraft('');

    // Execute STscript pipeline when input begins with `/`
    if (trimmed.startsWith('/')) {
      try {
        const res = await executeStScript(trimmed);
        if (res.toast) {
          showToast(res.toast);
        } else if (res.output) {
          showToast(res.output);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
      return;
    }

    wasNearBottomRef.current = true;
    await sendUserMessageAndGenerate(trimmed);
  };

  const handleAttachFiles = async (files: File[]) => {
    if (files.length === 0) return;
    try {
      for (const file of files) {
        if (file.type.startsWith('image/')) {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result ?? ''));
            reader.onerror = () => reject(new Error('Failed to read image'));
            reader.readAsDataURL(file);
          });
          const comma = dataUrl.indexOf(',');
          const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
          addPendingImage({
            mime_type: file.type || 'image/png',
            base64_data: base64,
            name: file.name,
          });
        } else {
          const text = await file.text();
          addPendingDoc({
            name: file.name,
            content: text.slice(0, 120_000),
          });
        }
      }
      showToast(
        zh ? `已附加 ${files.length} 个文件，发送消息时将随对话提交` : `Attached ${files.length} file(s)`,
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleRunQr = async (script: string) => {
    if (!script.trim()) return;
    if (script.trim().startsWith('/')) {
      try {
        const res = await executeStScript(script);
        if (res.toast) showToast(res.toast);
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    } else {
      await sendUserMessageAndGenerate(script);
    }
  };

  const handleSelectJsonlFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const jsonl = await file.text();
      const nonEmptyLines = jsonl.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (nonEmptyLines.length === 0) {
        throw new Error(zh ? 'JSONL 文件为空' : 'JSONL file is empty');
      }
      // Validate first line JSON
      JSON.parse(nonEmptyLines[0]);
      setPendingJsonl({
        fileName: file.name,
        title: file.name.replace(/\.jsonl$/i, ''),
        jsonl,
        messageCount: Math.max(0, nonEmptyLines.length - 1),
      });
    } catch (err) {
      showToast(
        zh
          ? `聊天记录解析失败：${err instanceof Error ? err.message : String(err)}`
          : `Failed to parse JSONL: ${err instanceof Error ? err.message : String(err)}`,
        'error',
      );
    }
  };

  const openNewChatCreator = () => {
    setNewChatTitle('');
    setNewChatCharId(activeCharacter?.id ?? '');
    setNewChatOpen(true);
  };

  const handleConfirmCreateChat = async () => {
    if (creatingChat) return;
    setCreatingChat(true);
    try {
      await createNewChat({
        characterId: newChatCharId || null,
        title: newChatTitle.trim() || undefined,
      });
      setNewChatOpen(false);
      setNewChatTitle('');
      showToast(zh ? '已新建聊天并进入对话' : 'Created and opened new chat', 'success');
    } catch (err) {
      showToast(
        zh
          ? `新建聊天失败：${err instanceof Error ? err.message : String(err)}`
          : `Failed to create chat: ${err instanceof Error ? err.message : String(err)}`,
        'error',
      );
    } finally {
      setCreatingChat(false);
    }
  };

  const handleConfirmImportJsonl = async () => {
    if (!pendingJsonl || importingJsonl) return;
    setImportingJsonl(true);
    try {
      const detail = await api.importChatJsonl({
        character_id: activeCharacter?.id ?? null,
        title: pendingJsonl.title.trim() || pendingJsonl.fileName.replace(/\.jsonl$/i, ''),
        jsonl: pendingJsonl.jsonl,
      });
      await refreshChats();
      await openChat(detail.id);
      setPendingJsonl(null);
      showToast(
        zh
          ? `导入成功！已打开聊天「${detail.title}」（共 ${detail.messages.length} 楼）`
          : `Imported chat "${detail.title}" (${detail.messages.length} msgs)`,
        'success',
      );
    } catch (err) {
      showToast(
        zh
          ? `聊天记录导入失败：${err instanceof Error ? err.message : String(err)}`
          : `Import failed: ${err instanceof Error ? err.message : String(err)}`,
        'error',
      );
    } finally {
      setImportingJsonl(false);
    }
  };

  const handleEditMessage = async (id: number, content: string, mesIndex: number) => {
    const updated = await api.patchMessage(id, { content });
    replaceMessageInActiveChat(updated);
    void stEventSource.emit(ST_EVENT_TYPES.MESSAGE_EDITED, mesIndex);
  };

  const handleToggleHidden = async (id: number, is_hidden: boolean) => {
    const updated = await api.patchMessage(id, { is_hidden });
    replaceMessageInActiveChat(updated);
  };

  const handleDeleteMessage = async (id: number, mesIndex: number) => {
    await api.deleteMessage(id);
    if (activeChat) await openChat(activeChat.id);
    void stEventSource.emit(ST_EVENT_TYPES.MESSAGE_DELETED, mesIndex);
  };

  const handleSwipe = async (id: number, swipe_id: number, mesIndex: number) => {
    const updated = await api.patchMessage(id, { swipe_id });
    replaceMessageInActiveChat(updated);
    void stEventSource.emit(ST_EVENT_TYPES.MESSAGE_SWIPED, mesIndex);
  };

  const handleBranchHere = async (mesIndex: number) => {
    if (!activeChat) return;
    const branched = await m2Api.branchChat(activeChat.id, mesIndex);
    await refreshChats();
    await openChat(branched.id);
    showToast(zh ? `已从 #${mesIndex} 创建分支「${branched.title}」` : `Branched: ${branched.title}`);
  };

  const handleBulkAction = async (action: 'hide' | 'unhide' | 'delete') => {
    if (selectedIds.length === 0 || !activeChat) return;
    await m2Api.bulkMessages(selectedIds, action);
    setSelectedIds([]);
    await openChat(activeChat.id);
  };

  const runSearch = async () => {
    if (!searchQuery.trim()) {
      setSearchHits([]);
      return;
    }
    const hits = await api.searchMessages(searchQuery);
    setSearchHits(hits);
  };

  const activeSprite = useMemo(() => {
    if (!expressionsEnabled || activeSprites.length === 0) return null;
    return (
      activeSprites.find((s) => s.emotion === currentEmotion) ??
      activeSprites.find((s) => s.emotion === 'neutral') ??
      activeSprites[0]
    );
  }, [expressionsEnabled, activeSprites, currentEmotion]);

  const handleToggleStt = () => {
    type SpeechRecCtor = new () => {
      lang: string;
      interimResults: boolean;
      onresult: ((ev: { results: { [i: number]: { [j: number]: { transcript: string } } } }) => void) | null;
      onend: (() => void) | null;
      onerror: (() => void) | null;
      start: () => void;
    };
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecCtor;
      webkitSpeechRecognition?: SpeechRecCtor;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      showToast(
        zh ? '当前 WebView 暂不支持原生麦克风识别，可使用后端 Whisper 接口' : 'SpeechRecognition unavailable',
        'error',
      );
      return;
    }
    const rec = new Ctor();
    rec.lang = zh ? 'zh-CN' : 'en-US';
    rec.interimResults = false;
    setListeningStt(true);
    rec.onresult = (ev) => {
      const spoken = ev.results?.[0]?.[0]?.transcript ?? '';
      if (spoken) setDraft((prev) => (prev ? `${prev} ${spoken}` : spoken));
    };
    rec.onend = () => setListeningStt(false);
    rec.onerror = () => setListeningStt(false);
    rec.start();
  };

  const avatarUrl = activeCharacter?.avatar_file
    ? `/api/thumbnails/${encodeURIComponent(activeCharacter.avatar_file)}`
    : undefined;
  const charName =
    activeGroup?.name ||
    activeCharacter?.name ||
    activeChat?.header.character_name ||
    'Assistant';
  const userName =
    personas.find((p) => p.id === activePersonaId)?.name ||
    activeChat?.header.user_name ||
    'User';

  const stageAlignClass =
    movingUi.stageAlign === 'left'
      ? 'items-start'
      : movingUi.stageAlign === 'right'
        ? 'items-end'
        : 'items-center';

  return (
    <main
      id="sheld"
      className={`relative flex min-h-0 flex-1 flex-col overflow-hidden pb-[env(safe-area-inset-bottom)] ${stageAlignClass}`}
    >
      {/* Live Character Expression Sprite Overlay (M4-4) */}
      {activeChat && activeSprite && (
        <div className="pointer-events-none fixed bottom-24 right-4 z-10 hidden flex-col items-center lg:flex">
          <img
            src={activeSprite.url}
            alt={activeSprite.emotion}
            className="max-h-64 max-w-[180px] rounded-xl border border-[var(--SmartThemeBorderColor)] bg-black/30 object-contain shadow-2xl backdrop-blur-xs"
          />
          <span className="mt-1 rounded-full bg-black/60 px-2 py-0.5 font-mono text-[10px] text-[var(--rst-accent)]">
            {activeSprite.emotion}
          </span>
        </div>
      )}
      <div className="rst-chat-surface flex min-h-0 w-full max-w-[var(--rst-chat-max-width)] flex-1 flex-col overflow-hidden border-[var(--SmartThemeBorderColor)] sm:border-x">
        {/* Top Chat Sub-Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] px-3 py-2 text-xs sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            {activeChat ? (
              <>
                <button
                  type="button"
                  title={zh ? '关闭当前聊天并返回首页' : 'Close Chat & Back'}
                  onClick={closeChatToWelcome}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2.5 py-1 text-xs font-medium text-[var(--SmartThemeBodyColor)] hover:border-[var(--rst-accent)] hover:text-[var(--rst-accent)]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>{zh ? '返回首页' : 'Back'}</span>
                </button>
                <span className="truncate font-semibold text-[var(--SmartThemeBodyColor)]">
                  {activeChat.title || charName}
                </span>
                <span className="shrink-0 rounded bg-[var(--rst-card-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--rst-muted)]">
                  {messages.length} {zh ? '楼' : 'msgs'}
                </span>
                {activeCharacter && (
                  <button
                    type="button"
                    title={zh ? '查看/编辑当前角色卡详情、高级定义与世界书联动' : 'View / Edit Character Card & Lore Links'}
                    onClick={() => openCharacterEditor(activeCharacter.id)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--SmartThemeBodyColor)] hover:border-[var(--rst-accent)] hover:text-[var(--rst-accent)]"
                  >
                    <UserRound className="h-3 w-3 text-[var(--rst-accent)]" />
                    <span className="hidden sm:inline">{zh ? '角色详情' : 'Card'}</span>
                    {(Boolean(activeCharacter.card.data.character_book) ||
                      Boolean(activeCharacter.card.data.extensions?.world) ||
                      Boolean(activeChat.header.chat_metadata?.world_info)) && (
                      <Globe className="h-3 w-3 text-emerald-500" />
                    )}
                  </button>
                )}
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
                <span className="font-semibold tracking-wide text-[var(--SmartThemeBodyColor)]">
                  {t.appName}
                </span>
                <span className="rounded bg-[var(--rst-accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--rst-accent)]">
                  M4
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {activeChat && (
              <>
                <button
                  type="button"
                  title={zh ? '保存聊天备份快照 (JSONL)' : 'Save Snapshot Backup'}
                  onClick={() => void handleSaveBackupSnapshot()}
                  className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2 py-1 text-[11px] hover:border-[var(--rst-accent)] hover:text-[var(--rst-accent)]"
                >
                  <Archive className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">{zh ? '备份' : 'Backup'}</span>
                </button>
                <button
                  type="button"
                  title={zh ? '分支树与书签' : 'Branches'}
                  onClick={() => setBranchModalOpen(true)}
                  className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2 py-1 text-[11px] hover:border-[var(--rst-accent)] hover:text-[var(--rst-accent)]"
                >
                  <GitBranch className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">{zh ? '分支' : 'Branch'}</span>
                </button>
                <button
                  type="button"
                  title={zh ? '批量编辑模式' : 'Bulk Edit'}
                  onClick={() => {
                    setBulkMode((v) => !v);
                    setSelectedIds([]);
                  }}
                  className={[
                    'inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px]',
                    bulkMode
                      ? 'border-[var(--rst-accent)] bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
                      : 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] hover:border-[var(--rst-accent)]',
                  ].join(' ')}
                >
                  <CheckSquare className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">{zh ? '批量' : 'Bulk'}</span>
                </button>
                <button
                  type="button"
                  title={zh ? 'Prompt Inspector 审计' : 'Prompt Inspector'}
                  onClick={() => void openPromptInspector()}
                  className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2 py-1 text-[11px] hover:border-[var(--rst-accent)] hover:text-[var(--rst-accent)]"
                >
                  <FileSearch className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Prompt</span>
                </button>
                <button
                  type="button"
                  title={zh ? '全文搜索 (FTS5)' : 'Search (FTS5)'}
                  onClick={() => setSearchOpen((v) => !v)}
                  className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2 py-1 text-[11px] hover:border-[var(--rst-accent)]"
                >
                  <Search className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">{zh ? '搜索' : 'Find'}</span>
                </button>
                <button
                  type="button"
                  title={zh ? '新建聊天' : 'New Chat'}
                  onClick={openNewChatCreator}
                  className="inline-flex items-center gap-1 rounded border border-[var(--rst-accent)]/50 bg-[var(--rst-accent-soft)] px-2 py-1 text-[11px] font-medium text-[var(--SmartThemeBodyColor)] hover:border-[var(--rst-accent)]"
                >
                  <MessageSquarePlus className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
                  <span>{zh ? '新建聊天' : 'New Chat'}</span>
                </button>
                <a
                  href={`/api/chats/${encodeURIComponent(activeChat.id)}/export`}
                  title={zh ? '无损导出 JSONL' : 'Export JSONL'}
                  className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2 py-1 text-[11px] hover:border-[var(--rst-accent)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span className="hidden xl:inline">{zh ? '导出' : 'Export'}</span>
                </a>
              </>
            )}

            {!activeChat && (
              <button
                id="rst-new-chat-btn"
                type="button"
                title={zh ? '新建聊天对话' : 'Create New Chat'}
                onClick={openNewChatCreator}
                className="inline-flex items-center gap-1 rounded border border-[var(--rst-accent)] bg-[var(--rst-accent)] px-2.5 py-1 text-[11px] font-semibold text-white shadow-xs transition hover:brightness-110"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                <span>{zh ? '新建聊天' : 'New Chat'}</span>
              </button>
            )}

            <button
              type="button"
              title={zh ? '导入 .jsonl 聊天记录' : 'Import .jsonl'}
              onClick={() => jsonlInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2 py-1 text-[11px] hover:border-[var(--rst-accent)]"
            >
              <Upload className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{zh ? '导入 JSONL' : 'Import JSONL'}</span>
            </button>
            <input
              ref={jsonlInputRef}
              type="file"
              accept=".jsonl"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                void handleSelectJsonlFile(file);
              }}
            />

            <div className="ml-1 flex items-center">
              {health.kind === 'loading' && (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--rst-muted)]" />
              )}
              {health.kind === 'ok' && (
                <span
                  title={`Rust-SillyTavern v${health.data.version} · ${health.data.storage.journal_mode.toUpperCase()} / FTS5 · Schema v${health.data.storage.schema_version}`}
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

        {/* Group Chat Roster Bar (M3-4) */}
        {activeChat && activeGroup && activeGroupMembers.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--SmartThemeBorderColor)] bg-black/25 px-3 py-1.5 text-xs">
            <span className="inline-flex items-center gap-1 text-[11px] text-[var(--rst-muted)]">
              <Users className="h-3 w-3 text-[var(--rst-accent)]" />
              {zh ? '点名发言：' : 'Speak:'}
            </span>
            {activeGroupMembers.map((member) => (
              <button
                key={member.id}
                type="button"
                disabled={isGenerating}
                title={zh ? `让 ${member.name} 立即回复` : `Trigger ${member.name}`}
                onClick={() => void runGenerate('normal', member.id)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--SmartThemeBorderColor)] bg-white/5 py-0.5 pl-1 pr-2.5 text-[11px] hover:border-[var(--rst-accent)] hover:bg-[var(--rst-accent-soft)] disabled:opacity-40"
              >
                {member.avatar_file ? (
                  <img
                    src={`/api/thumbnails/${encodeURIComponent(member.avatar_file)}`}
                    alt={member.name}
                    className="h-4 w-4 rounded-full object-cover"
                  />
                ) : (
                  <span className="flex h-4 w-4 items-center justify-center rounded-full bg-sky-500/30 text-[9px] font-bold">
                    {member.name.slice(0, 1)}
                  </span>
                )}
                <span>{member.name}</span>
              </button>
            ))}
          </div>
        )}

        {/* Bulk Edit Toolbar */}
        {bulkMode && activeChat && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rst-accent)]/40 bg-[var(--rst-accent-soft)] px-4 py-2 text-xs">
            <span>
              {zh ? `批量编辑：已选中 ${selectedIds.length} 楼` : `Bulk Edit: ${selectedIds.length} selected`}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedIds(messages.map((m) => m.id))}
                className="rounded border border-white/15 px-2 py-0.5 hover:bg-white/10"
              >
                {zh ? '全选' : 'All'}
              </button>
              <button
                type="button"
                disabled={selectedIds.length === 0}
                onClick={() => void handleBulkAction('hide')}
                className="inline-flex items-center gap-1 rounded border border-white/15 px-2 py-0.5 hover:bg-white/10 disabled:opacity-40"
              >
                <EyeOff className="h-3 w-3" /> {zh ? '隐藏' : 'Hide'}
              </button>
              <button
                type="button"
                disabled={selectedIds.length === 0}
                onClick={() => void handleBulkAction('unhide')}
                className="inline-flex items-center gap-1 rounded border border-white/15 px-2 py-0.5 hover:bg-white/10 disabled:opacity-40"
              >
                <Eye className="h-3 w-3" /> {zh ? '显示' : 'Unhide'}
              </button>
              <button
                type="button"
                disabled={selectedIds.length === 0}
                onClick={() => void handleBulkAction('delete')}
                className="inline-flex items-center gap-1 rounded bg-red-500/75 px-2 py-0.5 text-white disabled:opacity-40"
              >
                <Trash2 className="h-3 w-3" /> {zh ? '删除' : 'Delete'}
              </button>
            </div>
          </div>
        )}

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

        {/* Quick New Chat Creator Bar */}
        {newChatOpen && (
          <div
            id="rst-new-chat-bar"
            className="space-y-2 border-b border-[var(--rst-accent)] bg-[var(--rst-accent-soft)] px-4 py-3 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
                <MessageSquarePlus className="h-4 w-4 text-[var(--rst-accent)]" />
                <span>{zh ? '新建聊天' : 'New Chat'}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={creatingChat}
                  onClick={() => setNewChatOpen(false)}
                  className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2.5 py-1 hover:border-[var(--rst-accent)]"
                >
                  <X className="h-3.5 w-3.5" /> {zh ? '取消' : 'Cancel'}
                </button>
                <button
                  id="rst-confirm-new-chat-btn"
                  type="button"
                  disabled={creatingChat}
                  onClick={() => void handleConfirmCreateChat()}
                  className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-3 py-1 font-semibold text-white hover:brightness-110 disabled:opacity-50"
                >
                  {creatingChat ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                  {creatingChat
                    ? zh
                      ? '创建中…'
                      : 'Creating…'
                    : zh
                      ? '确认新建并进入'
                      : 'Create & Open'}
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                value={newChatTitle}
                onChange={(e) => setNewChatTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleConfirmCreateChat();
                  } else if (e.key === 'Escape') {
                    setNewChatOpen(false);
                  }
                }}
                autoFocus
                placeholder={zh ? '聊天标题（留空自动命名）…' : 'Chat title (optional)…'}
                className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2.5 py-1.5 text-xs text-[var(--SmartThemeBodyColor)]"
              />
              <select
                value={newChatCharId}
                onChange={(e) => setNewChatCharId(e.target.value)}
                className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2.5 py-1.5 text-xs text-[var(--SmartThemeBodyColor)]"
              >
                <option value="">
                  {zh ? '自由对话（不绑定角色卡）' : 'Free Chat (No Character Card)'}
                </option>
                {characters.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {zh ? `角色卡：${ch.name}` : `Character: ${ch.name}`}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {/* Pending JSONL Chat Import Confirmation Bar */}
        {pendingJsonl && (
          <div className="space-y-2 border-b border-[var(--rst-accent)] bg-[var(--rst-accent-soft)] px-4 py-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-[var(--SmartThemeBodyColor)]">
                {zh ? '确认导入聊天记录：' : 'Confirm JSONL Import: '}
                {pendingJsonl.fileName}（{zh ? `约 ${pendingJsonl.messageCount} 条消息` : `~${pendingJsonl.messageCount} msgs`}）
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={importingJsonl}
                  onClick={() => setPendingJsonl(null)}
                  className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2.5 py-1 hover:bg-white/10"
                >
                  <X className="h-3.5 w-3.5" /> {zh ? '取消' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={importingJsonl}
                  onClick={() => void handleConfirmImportJsonl()}
                  className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-3 py-1 font-semibold text-slate-950 hover:brightness-110 disabled:opacity-50"
                >
                  {importingJsonl ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                  {importingJsonl
                    ? zh
                      ? '导入中…'
                      : 'Importing…'
                    : zh
                      ? '确认导入并打开'
                      : 'Confirm Import'}
                </button>
              </div>
            </div>
            <input
              value={pendingJsonl.title}
              onChange={(e) => setPendingJsonl({ ...pendingJsonl, title: e.target.value })}
              placeholder={zh ? '聊天标题…' : 'Chat title…'}
              className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/40 px-2.5 py-1 text-xs"
            />
          </div>
        )}

        {/* Error Banner (theme-proof high contrast, scrollable, copyable) */}
        {lastError && (
          <div
            role="alert"
            data-kind="error"
            className="rst-alert-banner mx-2 mt-2 flex items-start justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs shadow-lg"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="max-h-36 min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap break-all leading-relaxed font-medium">
              {lastError}
            </span>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(lastError);
                  showToast(zh ? '已复制报错内容' : 'Copied error text', 'success');
                }}
                title={zh ? '复制报错内容' : 'Copy error'}
                className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] hover:bg-white/15"
              >
                <Copy className="h-3 w-3" />
                <span>{zh ? '复制' : 'Copy'}</span>
              </button>
              <button
                type="button"
                onClick={clearError}
                aria-label="Close"
                className="rounded px-1.5 py-0.5 hover:bg-white/15"
              >
                ✕
              </button>
            </div>
          </div>
        )}

        {/* Main Chat Message Stream (#chat) + Custom Right Scrollbar Rail + Jump-to-Bottom Button */}
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <div
            id="chat"
            ref={scrollParentRef}
            className={[
              'rst-chat-scroll-area relative min-h-0 flex-1 overflow-y-auto',
              activeChat ? 'p-0' : 'px-3 py-4 sm:px-5',
            ].join(' ')}
          >
          {!activeChat ? (
            <div className="space-y-5">
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--rst-muted)]">
                    {zh ? `最近聊天 (${chats.length})` : `Recent Chats (${chats.length})`}
                  </h2>
                </div>
                {chats.length === 0 ? (
                  <div className="space-y-3 rounded-lg border border-dashed border-[var(--SmartThemeBorderColor)] p-6 text-center text-xs text-[var(--rst-muted)]">
                    <div>
                      {zh
                        ? '暂无聊天记录，可以直接新建自由对话，或点击顶栏「角色卡」/ 右上角导入 JSONL 开始。'
                        : 'No chats yet. Start a new chat directly, pick a character, or import a .jsonl log.'}
                    </div>
                    <button
                      type="button"
                      onClick={openNewChatCreator}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--rst-accent)] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:brightness-110"
                    >
                      <MessageSquarePlus className="h-3.5 w-3.5" />
                      <span>{zh ? '立即新建聊天' : 'Start New Chat'}</span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {chats.slice(0, 20).map((chat) => (
                      <div
                        key={chat.id}
                        className="rm_chat_block group flex w-full items-start justify-between gap-3 rounded-xl border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-3.5 transition hover:border-[var(--rst-accent)]/60"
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
                            <span className="shrink-0 rounded bg-[var(--rst-bar-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--rst-muted)]">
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
                            if (
                              !window.confirm(
                                zh
                                  ? `确定删除聊天「${chat.title}」吗？`
                                  : `Delete chat "${chat.title}"?`,
                              )
                            ) {
                              return;
                            }
                            await api.deleteChat(chat.id);
                            await refreshChats();
                          }}
                          className="rst-touch-visible-action relative z-10 shrink-0 rounded p-1.5 text-[var(--rst-muted)] hover:bg-red-500/20 hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {characters.length > 0 && (
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--rst-muted)]">
                      {zh ? `角色卡 (${characters.length})` : `Characters (${characters.length})`}
                    </h2>
                    <button
                      type="button"
                      onClick={() => toggleDrawer('characters')}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2 py-1 text-[11px] text-[var(--rst-muted)] hover:border-[var(--rst-accent)] hover:text-[var(--SmartThemeBodyColor)]"
                    >
                      <SlidersHorizontal className="h-3 w-3" />
                      <span>{zh ? '管理全部角色卡' : 'Manage All'}</span>
                    </button>
                  </div>
                  <div
                    className={[
                      'grid gap-2.5',
                      characters.length === 1
                        ? 'grid-cols-1'
                        : characters.length === 2
                          ? 'grid-cols-1 md:grid-cols-2'
                          : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3',
                    ].join(' ')}
                  >
                    {characters.slice(0, 12).map((ch) => {
                      const hasLore = Boolean(ch.linked_world || ch.has_embedded_lorebook);
                      return (
                        <div
                          key={ch.id}
                          className="group flex flex-col gap-2.5 rounded-xl border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-3 transition hover:border-[var(--rst-accent)]/60 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <button
                            type="button"
                            onClick={() => void selectCharacterAndOpenChat(ch.id)}
                            className="flex w-full min-w-0 flex-1 items-start gap-3 text-left"
                          >
                            <img
                              src={
                                ch.avatar_file
                                  ? `/api/thumbnails/${encodeURIComponent(ch.avatar_file)}`
                                  : ''
                              }
                              alt={ch.name}
                              className="h-14 w-14 shrink-0 rounded-xl border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] object-cover"
                            />
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate text-sm font-semibold text-[var(--SmartThemeBodyColor)]">
                                  {ch.name}
                                </span>
                                {ch.is_favorite && (
                                  <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                                )}
                                <span className="rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] px-1.5 py-0.2 font-mono text-[10px] uppercase text-[var(--rst-muted)]">
                                  {ch.spec_version}
                                </span>
                                {hasLore && (
                                  <span className="inline-flex items-center gap-0.5 rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.2 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                                    <Globe className="h-2.5 w-2.5" />
                                    {ch.has_embedded_lorebook
                                      ? zh
                                        ? `世界书 ${ch.embedded_lorebook_entries ?? 0} 条`
                                        : `Lore ${ch.embedded_lorebook_entries ?? 0}`
                                      : zh
                                        ? '已绑世界书'
                                        : 'Lore Linked'}
                                  </span>
                                )}
                                {(ch.alternate_greetings_count ?? 0) > 0 && (
                                  <span className="rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] px-1.5 py-0.2 text-[10px] text-[var(--rst-muted)]">
                                    {zh
                                      ? `${(ch.alternate_greetings_count ?? 0) + 1} 条开场白`
                                      : `${(ch.alternate_greetings_count ?? 0) + 1} greetings`}
                                  </span>
                                )}
                              </div>
                              {ch.description_preview ? (
                                <p className="line-clamp-2 text-xs leading-relaxed text-[var(--rst-muted)]">
                                  {ch.description_preview}
                                </p>
                              ) : (
                                <p className="text-xs text-[var(--rst-muted)]">
                                  {zh ? '点击进入对话或查看完整设定…' : 'Click to chat or inspect card…'}
                                </p>
                              )}
                            </div>
                          </button>

                          <div className="flex shrink-0 items-center justify-end gap-1.5 sm:justify-start">
                            <button
                              type="button"
                              onClick={() => openCharacterEditor(ch.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2.5 py-1.5 text-xs font-medium text-[var(--SmartThemeBodyColor)] hover:border-[var(--rst-accent)] hover:text-[var(--rst-accent)]"
                            >
                              <SlidersHorizontal className="h-3.5 w-3.5" />
                              <span>{zh ? '详情 / 世界书' : 'Details'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void selectCharacterAndOpenChat(ch.id)}
                              className="inline-flex items-center gap-1 rounded-lg bg-[var(--rst-accent)] px-3 py-1.5 text-xs font-semibold text-white hover:brightness-110"
                            >
                              <span>{zh ? '开始聊天' : 'Chat'}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>
          ) : (
            <>
              {/* Total scroll-height spacer so every `<article class="mes">` stays a DIRECT child of `#chat` */}
              <div
                className="rst-chat-spacer pointer-events-none w-full"
                style={{
                  height: `${rowVirtualizer.getTotalSize() + (isGenerating && streamingAction === 'append' ? 220 : 0)}px`,
                }}
                aria-hidden="true"
              />
              {virtualItems.map((vRow) => {
                const msg = messages[vRow.index];
                if (!msg) return null;
                const depthFromNewest = Math.max(0, messages.length - 1 - vRow.index);
                const isLastMessage = vRow.index === messages.length - 1;
                const isPristineGreeting = messages.length === 1 && vRow.index === 0;
                const inPlaceOverlay =
                  isGenerating &&
                  streamingTargetMessageId === msg.id &&
                  (streamingAction === 'regenerate_swipe' || streamingAction === 'continue_append')
                    ? {
                        kind: streamingAction,
                        text: streamingText,
                        reasoning: streamingReasoning,
                        swipeIndex: streamingTargetSwipeIndex,
                      }
                    : null;
                const speakerAvatar = activeGroup
                  ? (() => {
                      const found = characters.find((c) => c.name === msg.name);
                      return found?.avatar_file
                        ? `/api/thumbnails/${encodeURIComponent(found.avatar_file)}`
                        : undefined;
                    })()
                  : avatarUrl;
                return (
                  <ChatMessageItem
                    key={msg.id}
                    message={msg}
                    messageIndex={vRow.index}
                    isLastMessage={isLastMessage}
                    isPristineGreeting={isPristineGreeting}
                    isGenerating={isGenerating}
                    streamingOverlay={inPlaceOverlay}
                    depthFromNewest={depthFromNewest}
                    avatarUrl={speakerAvatar}
                    charName={activeGroup ? msg.name : charName}
                    userName={userName}
                    displayRegexScripts={displayRegexScripts}
                    allowIframeScripts={allowIframeScripts}
                    reasoningAutoExpand={reasoningAutoExpand}
                    hideReasoningBlock={hideReasoningBlock}
                    bulkMode={bulkMode}
                    selected={selectedIds.includes(msg.id)}
                    zh={zh}
                    measureRef={rowVirtualizer.measureElement}
                    virtualStyle={{
                      position: 'absolute',
                      top: 0,
                      left: 12,
                      right: 12,
                      width: 'calc(100% - 24px)',
                      transform: `translateY(${vRow.start}px)`,
                    }}
                    onToggleSelect={(id) =>
                      setSelectedIds((prev) =>
                        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
                      )
                    }
                    onEdit={handleEditMessage}
                    onToggleHidden={handleToggleHidden}
                    onDelete={handleDeleteMessage}
                    onSwipe={handleSwipe}
                    onOverswipeRegenerate={() => runGenerate('regenerate')}
                    onBranchHere={handleBranchHere}
                  />
                );
              })}

              {isGenerating && streamingAction === 'append' && (
                <article
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 12,
                    right: 12,
                    width: 'calc(100% - 24px)',
                    transform: `translateY(${rowVirtualizer.getTotalSize()}px)`,
                  }}
                  className="mes rst-virtual-mes rst-streaming-mes block w-full rounded-xl border border-[var(--rst-accent)]/50 bg-[var(--rst-card-bg)] p-3.5"
                >
                  <div className="ch_name flex items-center gap-2.5">
                    {avatarUrl ? (
                      <img
                        src={avatarUrl}
                        alt={charName}
                        className="h-9 w-9 shrink-0 rounded-full border border-[var(--rst-accent)]/50 object-cover"
                      />
                    ) : (
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--rst-accent)]/50 bg-[var(--rst-accent-soft)] text-xs font-bold text-[var(--rst-accent)]">
                        <Loader2 className="h-4 w-4 animate-spin" />
                      </div>
                    )}
                    <span className="name_text truncate text-sm font-semibold text-[var(--SmartThemeBodyColor)]">
                      {charName}
                    </span>
                    <span className="mesIDDisplay font-mono text-[11px] text-[var(--rst-muted)]">
                      #{messages.length}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--rst-accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--rst-accent)]">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      {zh ? '生成中…' : 'Streaming…'}
                    </span>
                  </div>
                  {!hideReasoningBlock && streamingReasoning && (
                    <div className="mes_reasoning mt-2 whitespace-pre-wrap break-words rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] p-2.5 text-xs italic leading-relaxed text-[var(--SmartThemeEmColor)]">
                      {streamingReasoning}
                    </div>
                  )}
                  <div className="mes_text prose prose-invert mt-2 max-w-none break-words text-sm leading-relaxed text-[var(--SmartThemeBodyColor)]">
                    <Markdown remarkPlugins={[remarkGfm]}>
                      {streamingText ||
                        (streamingReasoning ? (zh ? '*思考中…*' : '*Thinking…*') : '▍')}
                    </Markdown>
                  </div>
                </article>
              )}
            </>
          )}
          </div>
          <ChatScrollControls
            scrollContainerRef={scrollParentRef}
            contentHeightHint={virtualTotalSize}
            hasActiveChat={Boolean(activeChat)}
            messageCount={messages.length}
            currentVisibleIndex={firstVisibleIndex}
            onUserScrollStart={cancelAutoScroll}
            onJumpToBottom={handleJumpToBottom}
            zh={zh}
          />
        </div>

        {/* Last Generation Tool Calls & Logprobs Diagnostic Strip (M4-4) */}
        {(lastToolCalls.length > 0 || lastLogprobs.length > 0) && activeChat && (
          <div className="flex flex-wrap items-center gap-2 border-t border-[var(--SmartThemeBorderColor)] bg-black/25 px-3 py-1 text-[11px]">
            {lastToolCalls.length > 0 && (
              <span className="inline-flex items-center gap-1 text-amber-300">
                <Wrench className="h-3 w-3" />
                {lastToolCalls.map((tc) => `${tc.name}(${tc.arguments})`).join(', ')}
              </span>
            )}
            {lastLogprobs.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 font-mono text-[10px]">
                <span className="text-[var(--rst-muted)]">Logprobs:</span>
                {lastLogprobs.slice(0, 12).map((lp, idx) => (
                  <span
                    key={idx}
                    title={lp.top_logprobs?.map((a) => `${a.token}: ${Math.exp(a.logprob).toFixed(2)}`).join(' | ')}
                    className="rounded bg-white/10 px-1 py-0.2 text-sky-200"
                  >
                    {lp.token} ({(Math.exp(lp.logprob) * 100).toFixed(0)}%)
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* SillyTavern #send_form wrapper (supports theme hover rules on #qr--bar + Chat Options Popover) */}
        <div id="send_form" className="relative">
          {/* Classic SillyTavern Chat Options Menu Popup */}
          {optionsMenuOpen && (
            <div
              ref={optionsMenuRef}
              className="rst-glass absolute bottom-full left-1.5 z-30 mb-1.5 w-60 max-w-[calc(100vw-16px)] rounded-xl border border-[var(--SmartThemeBorderColor)] p-1.5 text-xs shadow-2xl sm:left-3 sm:mb-2"
            >
              <div className="flex items-center justify-between border-b border-[var(--SmartThemeBorderColor)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--rst-muted)]">
                <span>{zh ? '聊天选项菜单' : 'Chat Options'}</span>
                <button
                  type="button"
                  onClick={() => setActiveBottomMenu('none')}
                  className="rounded p-0.5 text-[var(--rst-muted)] hover:bg-[var(--rst-card-bg)] hover:text-[var(--SmartThemeBodyColor)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {activeChat ? (
                <div className="mt-1 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveBottomMenu('none');
                      closeChatToWelcome();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-[var(--rst-accent-soft)]"
                  >
                    <ArrowLeft className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
                    <span>{zh ? '关闭聊天 / 返回首页' : 'Close Chat / Back'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveBottomMenu('none');
                      openNewChatCreator();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-[var(--rst-accent-soft)]"
                  >
                    <MessageSquarePlus className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
                    <span>{zh ? '新建聊天' : 'New Chat'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveBottomMenu('none');
                      setBranchModalOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-[var(--rst-accent-soft)]"
                  >
                    <GitBranch className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
                    <span>{zh ? '分支与书签树' : 'Branches & Checkpoints'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveBottomMenu('none');
                      void handleSaveBackupSnapshot();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-[var(--rst-accent-soft)]"
                  >
                    <Archive className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
                    <span>{zh ? '保存聊天备份快照' : 'Save Backup Snapshot'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveBottomMenu('none');
                      setBulkMode((v) => !v);
                      setSelectedIds([]);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-[var(--rst-accent-soft)]"
                  >
                    <CheckSquare className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
                    <span>{zh ? '批量编辑 / 隐藏消息' : 'Bulk Edit Messages'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveBottomMenu('none');
                      void runGenerate('regenerate');
                    }}
                    disabled={isGenerating}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-[var(--rst-accent-soft)] disabled:opacity-40"
                  >
                    <RotateCcw className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
                    <span>{zh ? '重新生成回复' : 'Regenerate Reply'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveBottomMenu('none');
                      void runGenerate('continue');
                    }}
                    disabled={isGenerating}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-[var(--rst-accent-soft)] disabled:opacity-40"
                  >
                    <FastForward className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
                    <span>{zh ? '继续生成' : 'Continue'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setActiveBottomMenu('none');
                      showToast(
                        zh ? '正在根据当前剧情生成插图，请稍候…' : 'Generating scene illustration…',
                        'info',
                      );
                      try {
                        const res = await executeStScript('/sd');
                        showToast(res.toast || (zh ? '插图已插入聊天' : 'Image generated'), 'success');
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : String(err), 'error');
                      }
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-[var(--rst-accent-soft)]"
                  >
                    <ImagePlus className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
                    <span>{zh ? 'AI 场景插图 (/sd)' : 'Generate Scene Image (/sd)'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveBottomMenu('none');
                      toggleDrawer('ai-config');
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-[var(--rst-accent-soft)]"
                  >
                    <BookMarked className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
                    <span>{zh ? "作者注释 (Author's Note)" : "Author's Note"}</span>
                  </button>
                  <a
                    href={`/api/chats/${encodeURIComponent(activeChat.id)}/export`}
                    onClick={() => setActiveBottomMenu('none')}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-[var(--rst-accent-soft)]"
                  >
                    <Download className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
                    <span>{zh ? '导出聊天记录 (.jsonl)' : 'Export Chat (.jsonl)'}</span>
                  </a>
                  <button
                    type="button"
                    onClick={async () => {
                      setActiveBottomMenu('none');
                      if (window.confirm(zh ? '确定删除当前聊天记录吗？' : 'Delete this chat?')) {
                        const delId = activeChat.id;
                        closeChatToWelcome();
                        await api.deleteChat(delId);
                        await refreshChats();
                        showToast(zh ? '已删除该聊天' : 'Chat deleted', 'info');
                      }
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-red-400 hover:bg-red-500/15"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{zh ? '删除当前聊天' : 'Delete Active Chat'}</span>
                  </button>
                </div>
              ) : (
                <div className="mt-1 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveBottomMenu('none');
                      openNewChatCreator();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-[var(--rst-accent-soft)]"
                  >
                    <MessageSquarePlus className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
                    <span>{zh ? '新建聊天' : 'New Chat'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveBottomMenu('none');
                      jsonlInputRef.current?.click();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-[var(--rst-accent-soft)]"
                  >
                    <Upload className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
                    <span>{zh ? '导入 .jsonl 聊天记录' : 'Import .jsonl Chat'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveBottomMenu('none');
                      toggleDrawer('user-settings');
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-[var(--rst-accent-soft)]"
                  >
                    <Menu className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
                    <span>{zh ? '用户设置与主题' : 'User Settings'}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Extensions Magic-Wand Popover hosting persistent `#extensionsMenu` for third-party plugins */}
          {extMenuOpen && (
            <div
              ref={extMenuRef}
              className="rst-glass absolute bottom-full left-1.5 z-30 mb-1.5 w-64 max-w-[calc(100vw-16px)] rounded-xl border p-2 text-xs shadow-2xl sm:left-12"
            >
              <div className="flex items-center justify-between border-b border-[var(--SmartThemeBorderColor)] px-2 pb-1.5">
                <span className="font-semibold text-[var(--SmartThemeBodyColor)]">
                  {zh ? '扩展快捷菜单' : 'Extensions Menu'}
                </span>
                <button
                  type="button"
                  onClick={() => setActiveBottomMenu('none')}
                  className="rounded p-0.5 text-[var(--rst-muted)] hover:bg-[var(--rst-card-bg)] hover:text-[var(--SmartThemeBodyColor)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div
                ref={extMenuSlotRef}
                onClickCapture={(e) => {
                  const target = e.target as HTMLElement | null;
                  if (!target || target.closest('input, select, textarea, label')) return;
                  if (target.closest('.list-group-item, button, a, [role="menuitem"]')) {
                    window.setTimeout(() => setActiveBottomMenu('none'), 0);
                  }
                }}
                className="mt-1.5 max-h-64 overflow-y-auto"
              />
              <div className="mt-1.5 border-t border-[var(--SmartThemeBorderColor)] pt-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setActiveBottomMenu('none');
                    toggleDrawer('extensions');
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-[var(--rst-accent-soft)]"
                >
                  <Wand2 className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
                  <span>{zh ? '打开扩展中心 / 插件管理' : 'Open Extensions Center'}</span>
                </button>
              </div>
            </div>
          )}

        {/* Floating Custom Word-Count Popover (mounted inside #send_form so #qr--bar overflow never clips it) */}
        {wordCountEditorOpen && (
          <div
            ref={wordCountPopoverRef}
            className="rst-glass absolute bottom-full left-2 right-2 z-30 mb-7 rounded-xl border border-[var(--SmartThemeBorderColor)] p-3.5 shadow-2xl sm:left-auto sm:right-3 sm:mb-1.5 sm:w-80"
          >
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--SmartThemeBodyColor)]">
                {zh ? '自定义三档快捷字数' : 'Customize Quick Word Counts'}
              </span>
              <button
                type="button"
                onClick={() => setWordCountEditorOpen(false)}
                className="rounded-md p-1 text-[var(--rst-muted)] hover:bg-[var(--rst-card-bg)] hover:text-[var(--SmartThemeBodyColor)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {([0, 1, 2] as const).map((slot) => (
                <label key={slot} className="block space-y-1">
                  <span className="text-[11px] text-[var(--rst-muted)]">
                    {zh ? `档位 ${slot + 1}` : `Slot ${slot + 1}`}
                  </span>
                  <input
                    type="number"
                    min={100}
                    max={20000}
                    step={100}
                    value={wordCountDrafts[slot]}
                    onChange={(e) => {
                      const next: [string, string, string] = [...wordCountDrafts] as [
                        string,
                        string,
                        string,
                      ];
                      next[slot] = e.target.value;
                      setWordCountDrafts(next);
                    }}
                    className="w-full rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2.5 py-1.5 font-mono text-xs text-[var(--SmartThemeBodyColor)] focus:border-[var(--rst-accent)] focus:outline-none"
                  />
                </label>
              ))}
            </div>
            <p className="mt-2.5 text-[11px] leading-relaxed text-[var(--rst-muted)]">
              {zh
                ? '选中任一档位时，本栏字数优先级高于预设内字数模块（并自动抬升输出上限防截断）；再点一次已选按钮即可恢复预设默认。代写不受此字数影响。'
                : 'When selected, overrides any preset word-count rule and raises max_tokens floor; click again to clear. Impersonate always stays concise.'}
            </p>
            <div className="mt-3 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  resetWordCountPresets();
                  setWordCountDrafts(['1000', '2000', '4000']);
                  showToast(zh ? '已恢复默认档位（1000 / 2000 / 4000 字以上）' : 'Restored defaults', 'info');
                }}
                className="rounded-lg border border-[var(--SmartThemeBorderColor)] px-3 py-1.5 text-xs text-[var(--rst-muted)] hover:border-[var(--rst-accent)] hover:text-[var(--SmartThemeBodyColor)]"
              >
                {zh ? '恢复默认' : 'Reset'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const parsed: [number, number, number] = [
                    Number(wordCountDrafts[0]) || 1000,
                    Number(wordCountDrafts[1]) || 2000,
                    Number(wordCountDrafts[2]) || 4000,
                  ];
                  setWordCountPresets(parsed);
                  setWordCountEditorOpen(false);
                  showToast(
                    zh
                      ? `已保存快捷字数档位：${parsed.map((n) => `${Math.max(100, Math.min(20000, Math.round(n)))}字+`).join(' / ')}`
                      : 'Saved quick word-count presets',
                    'success',
                  );
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--rst-accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:brightness-110"
              >
                <Check className="h-3.5 w-3.5" /> {zh ? '保存' : 'Save'}
              </button>
            </div>
          </div>
        )}

        {/* Action & Quick Reply Bar (#qr--bar) — hidden on Home screen when no QR buttons exist */}
        {(activeChat || activeQrButtons.length > 0) && (
        <div
          id="qr--bar"
          className="relative flex flex-col gap-1.5 border-t border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] px-2 py-1.5 text-xs sm:flex-row sm:flex-wrap sm:items-center sm:gap-1.5 sm:px-3 sm:py-1.5"
        >
          {/* Mobile-only compact fold tab anchored directly above the 「朗读」 button */}
          {activeChat && (
            <button
              type="button"
              aria-expanded={mobileWordCountOpen}
              title={
                mobileWordCountOpen
                  ? zh
                    ? '收起快捷字数栏'
                    : 'Hide word-count bar'
                  : zh
                    ? '展开快捷字数栏'
                    : 'Show word-count bar'
              }
              onClick={() => {
                setMobileWordCountOpen((open) => {
                  if (open) setWordCountEditorOpen(false);
                  return !open;
                });
              }}
              className={[
                'absolute bottom-full left-2 z-10 inline-flex h-[22px] items-center gap-1 rounded-t-lg border border-b-0 px-2.5 text-[10.5px] font-medium shadow-[0_-1px_4px_rgba(0,0,0,0.06)] transition active:scale-[0.97] sm:hidden',
                activeWordCountSlot !== null
                  ? 'border-[var(--rst-accent)]/60 bg-[var(--rst-bar-bg)] text-[var(--rst-accent)]'
                  : 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] text-[var(--rst-muted)]',
              ].join(' ')}
            >
              {mobileWordCountOpen ? (
                <ChevronDown className="h-3 w-3 shrink-0" />
              ) : (
                <ChevronUp className="h-3 w-3 shrink-0" />
              )}
              <span>
                {activeWordCountSlot !== null
                  ? `${wordCountPresets[activeWordCountSlot]}${zh ? '字' : ''}+`
                  : zh
                    ? '字数'
                    : 'Words'}
              </span>
            </button>
          )}

          {/* Action Controls: bottom row on mobile (order-2), left group on desktop (sm:order-1) */}
          <div className="order-2 grid w-full grid-cols-4 gap-1.5 sm:order-1 sm:flex sm:w-auto sm:flex-wrap sm:items-center sm:gap-1.5">
            <button
              type="button"
              disabled={!activeChat || messages.length === 0}
              title={zh ? '朗读最新一条 AI 回复 (TTS)' : 'Speak latest AI reply'}
              onClick={async () => {
                const lastAi = [...messages].reverse().find((m) => m.role !== 'user');
                if (lastAi) {
                  try {
                    await speakText(lastAi.content);
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : String(err), 'error');
                  }
                }
              }}
              className="inline-flex min-h-[34px] items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-1.5 text-[11.5px] font-medium text-[var(--SmartThemeEmColor)] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition active:scale-[0.98] hover:border-[var(--rst-accent)] hover:bg-[var(--rst-accent-soft)] disabled:opacity-35 sm:min-h-0 sm:rounded-md sm:bg-white/[0.04] sm:px-2 sm:py-1 sm:text-xs sm:font-normal sm:shadow-none"
            >
              <Volume2 className="h-3.5 w-3.5 shrink-0 sm:h-3 sm:w-3" />
              <span>{zh ? '朗读' : 'TTS'}</span>
            </button>
            <button
              type="button"
              disabled={!activeChat || isGenerating}
              onClick={() => void runGenerate('regenerate')}
              className="inline-flex min-h-[34px] items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-1.5 text-[11.5px] font-medium text-[var(--SmartThemeEmColor)] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition active:scale-[0.98] hover:border-[var(--rst-accent)] hover:bg-[var(--rst-accent-soft)] disabled:opacity-35 sm:min-h-0 sm:rounded-md sm:bg-white/[0.04] sm:px-2 sm:py-1 sm:text-xs sm:font-normal sm:shadow-none"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0 sm:h-3 sm:w-3" />
              <span>{zh ? '重新生成' : 'Regen'}</span>
            </button>
            <button
              type="button"
              disabled={!activeChat || isGenerating}
              title={zh ? '在下方新增下一楼层并无缝续写剧情' : 'Continue into a new floor below'}
              onClick={() => void runGenerate('continue')}
              className="inline-flex min-h-[34px] items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-1.5 text-[11.5px] font-medium text-[var(--SmartThemeEmColor)] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition active:scale-[0.98] hover:border-[var(--rst-accent)] hover:bg-[var(--rst-accent-soft)] disabled:opacity-35 sm:min-h-0 sm:rounded-md sm:bg-white/[0.04] sm:px-2 sm:py-1 sm:text-xs sm:font-normal sm:shadow-none"
            >
              <FastForward className="h-3.5 w-3.5 shrink-0 sm:h-3 sm:w-3" />
              <span>{zh ? '继续' : 'Continue'}</span>
            </button>
            <button
              type="button"
              disabled={!activeChat || isGenerating}
              title={zh ? '模仿你的发言习惯代写一条100字以内回复填入输入框' : 'Draft a concise user reply (<=100 chars)'}
              onClick={() => void runGenerate('impersonate')}
              className="inline-flex min-h-[34px] items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-1.5 text-[11.5px] font-medium text-[var(--SmartThemeEmColor)] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition active:scale-[0.98] hover:border-[var(--rst-accent)] hover:bg-[var(--rst-accent-soft)] disabled:opacity-35 sm:min-h-0 sm:rounded-md sm:bg-white/[0.04] sm:px-2 sm:py-1 sm:text-xs sm:font-normal sm:shadow-none"
            >
              <UserPen className="h-3.5 w-3.5 shrink-0 sm:h-3 sm:w-3" />
              <span>{zh ? '代写' : 'Impersonate'}</span>
            </button>
          </div>

          {/* Subtle vertical divider on desktop */}
          <span
            className="hidden h-4 w-px shrink-0 bg-[var(--SmartThemeBorderColor)] sm:order-2 sm:inline-block"
            aria-hidden="true"
          />

          {/* Quick Word-Count Bar: collapsible top drawer on mobile (order-1, collapsed by default), always inline on desktop (sm:order-3 sm:flex) */}
          <div
            className={[
              mobileWordCountOpen ? 'flex' : 'hidden',
              'order-1 w-full items-center gap-1.5 sm:order-3 sm:flex sm:w-auto sm:flex-wrap',
            ].join(' ')}
          >
            <div
              role="group"
              aria-label={zh ? '快捷字数选择（优先级高于预设）' : 'Quick minimum word count override'}
              className="flex flex-1 items-center gap-1 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-0.5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] sm:flex-none sm:gap-0 sm:overflow-hidden sm:rounded-md sm:p-0 sm:shadow-none"
            >
              {([0, 1, 2] as const).map((slot) => {
                const count = wordCountPresets[slot];
                const active = activeWordCountSlot === slot;
                return (
                  <button
                    key={slot}
                    type="button"
                    disabled={isGenerating}
                    title={
                      active
                        ? zh
                          ? `当前已覆盖预设字数：${count}字以上（再点一次取消并恢复预设默认）`
                          : `Active override: ${count}+ chars (click again to use preset default)`
                        : zh
                          ? `设为 ${count} 字以上（优先于预设内字数模块）`
                          : `Require ${count}+ chars (overrides preset word count)`
                    }
                    onClick={() => toggleWordCountSlot(slot)}
                    className={[
                      'flex min-h-[30px] flex-1 items-center justify-center whitespace-nowrap rounded-md px-2 font-mono text-xs transition active:scale-[0.98] sm:min-h-0 sm:flex-none sm:rounded-none sm:px-2.5 sm:py-1 sm:text-[11px]',
                      slot > 0 ? 'sm:border-l sm:border-[var(--SmartThemeBorderColor)]/70' : '',
                      active
                        ? 'bg-[var(--rst-accent)] font-semibold text-white shadow-xs sm:shadow-none'
                        : 'font-medium text-[var(--SmartThemeEmColor)] hover:bg-[var(--rst-accent-soft)] hover:text-[var(--rst-accent)] sm:font-normal',
                    ].join(' ')}
                  >
                    {count}{zh ? '字' : ''}+
                  </button>
                );
              })}
              {/* Desktop inline gear button */}
              <button
                ref={wordCountGearBtnRef}
                type="button"
                title={zh ? '自定义三档快捷字数' : 'Customize quick word-count presets'}
                aria-expanded={wordCountEditorOpen}
                onClick={() => {
                  if (!wordCountEditorOpen) {
                    setWordCountDrafts([
                      String(wordCountPresets[0]),
                      String(wordCountPresets[1]),
                      String(wordCountPresets[2]),
                    ]);
                  }
                  setWordCountEditorOpen((v) => !v);
                }}
                className={[
                  'hidden border-l border-[var(--SmartThemeBorderColor)]/70 px-2 py-1 transition sm:inline-flex sm:items-center sm:justify-center',
                  wordCountEditorOpen
                    ? 'bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
                    : 'text-[var(--rst-muted)] hover:bg-[var(--rst-accent-soft)] hover:text-[var(--rst-accent)]',
                ].join(' ')}
              >
                <SlidersHorizontal className="h-3 w-3" />
              </button>
            </div>

            {/* Mobile dedicated touch-friendly customizer button */}
            <button
              ref={wordCountMobileGearBtnRef}
              type="button"
              title={zh ? '自定义三档快捷字数' : 'Customize quick word-count presets'}
              aria-expanded={wordCountEditorOpen}
              onClick={() => {
                if (!wordCountEditorOpen) {
                  setWordCountDrafts([
                    String(wordCountPresets[0]),
                    String(wordCountPresets[1]),
                    String(wordCountPresets[2]),
                  ]);
                }
                setWordCountEditorOpen((v) => !v);
              }}
              className={[
                'flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-lg border shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition active:scale-[0.96] sm:hidden',
                wordCountEditorOpen
                  ? 'border-[var(--rst-accent)] bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
                  : 'border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] text-[var(--rst-muted)]',
              ].join(' ')}
            >
              <SlidersHorizontal className="h-4 w-4" />
            </button>

            {activeWordCountSlot !== null && (
              <span className="hidden shrink-0 text-[10px] font-medium text-[var(--rst-accent)] md:inline">
                {zh ? '已优先覆盖预设' : 'Overrides preset'}
              </span>
            )}
          </div>

          {/* Optional Quick Replies strip (only rendered when user enables QR sets) */}
          {activeQrButtons.length > 0 && (
            <div className="rst-no-scrollbar order-3 flex w-full flex-nowrap items-center gap-1.5 overflow-x-auto sm:order-4 sm:w-auto sm:flex-wrap">
              {activeQrButtons.map((qr) => (
                <button
                  key={qr.id}
                  type="button"
                  title={qr.message}
                  onClick={() => void handleRunQr(qr.message)}
                  className="shrink-0 whitespace-nowrap rounded-lg border border-[var(--rst-accent)]/40 bg-[var(--rst-accent-soft)] px-2.5 py-1.5 text-xs text-[var(--SmartThemeBodyColor)] hover:brightness-110 sm:rounded-md sm:py-1"
                >
                  {qr.label}
                </button>
              ))}
            </div>
          )}
        </div>
        )}

        {/* Slash Command Autocomplete Popup */}
        {slashSuggestions.length > 0 && (
          <div className="border-t border-[var(--SmartThemeBorderColor)] bg-slate-950/90 px-3 py-1.5 text-xs">
            <div className="flex flex-wrap gap-1.5">
              {slashSuggestions.map((cmd) => (
                <button
                  key={cmd.name}
                  type="button"
                  onClick={() => setDraft(`${cmd.name} `)}
                  className="rounded border border-[var(--SmartThemeBorderColor)] bg-white/5 px-2 py-1 text-left hover:border-[var(--rst-accent)]"
                >
                  <span className="font-mono font-semibold text-[var(--rst-accent)]">
                    {cmd.name}
                  </span>{' '}
                  <span className="text-[11px] text-[var(--rst-muted)]">
                    {zh ? cmd.descriptionZh : cmd.descriptionEn}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Pending Multimodal Image & Document Attachment Pills (M3-5) */}
        {(pendingImages.length > 0 || pendingDocs.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--SmartThemeBorderColor)] bg-black/30 px-3 py-1.5 text-xs">
            {pendingImages.map((img, idx) => (
              <div
                key={`img-${idx}`}
                className="inline-flex items-center gap-1.5 rounded-md border border-[var(--rst-accent)]/50 bg-[var(--rst-accent-soft)] py-0.5 pl-1 pr-1.5"
              >
                <img
                  src={`data:${img.mime_type};base64,${img.base64_data}`}
                  alt={img.name || 'image'}
                  className="h-6 w-6 rounded object-cover"
                />
                <span className="max-w-[120px] truncate text-[11px]">
                  {img.name || 'image'}
                </span>
                <button
                  type="button"
                  onClick={() => removePendingImage(idx)}
                  className="rounded p-0.5 hover:bg-black/30"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
            {pendingDocs.map((doc, idx) => (
              <div
                key={`doc-${idx}`}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] bg-white/10 px-2 py-1 text-[11px]"
              >
                <FileText className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
                <span className="max-w-[140px] truncate">{doc.name}</span>
                <button
                  type="button"
                  onClick={() => removePendingDoc(idx)}
                  className="rounded p-0.5 hover:bg-black/30"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Live Impersonate Streaming Strip — keeps user ghostwriting in `#send_textarea`, never polluting `#chat` */}
        {isGenerating && streamingAction === 'impersonate' && (
          <div className="flex items-center justify-between gap-2 border-t border-[var(--rst-accent)]/40 bg-[var(--rst-accent-soft)] px-3 py-1 text-[11px] text-[var(--rst-accent)]">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Loader2 className="h-3 w-3 animate-spin" />
              {zh
                ? `正在以「${userName}」视角代写，内容实时填入下方输入框…`
                : `Impersonating ${userName} directly into input box…`}
            </span>
            {!hideReasoningBlock && streamingReasoning && (
              <span className="truncate text-[10px] opacity-80">
                {zh ? '思考中…' : 'Thinking…'}
              </span>
            )}
          </div>
        )}

        {/* Bottom Composer (#form_sheld) */}
        <form
          id="form_sheld"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSend();
          }}
          className="flex items-end gap-1 border-t border-[var(--SmartThemeBorderColor)] bg-[var(--rst-bar-bg)] px-1.5 py-1.5 sm:gap-1.5 sm:px-3 sm:py-2"
        >
          <button
            ref={optionsBtnRef}
            id="options_button"
            type="button"
            aria-expanded={optionsMenuOpen}
            title={zh ? '聊天选项菜单（关闭聊天/备份/分支/删除）' : t.optionsMenu}
            onClick={() => {
              closeOpenPluginDrawers();
              setActiveBottomMenu((cur) => (cur === 'options' ? 'none' : 'options'));
            }}
            className={[
              'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition sm:h-10 sm:w-10',
              optionsMenuOpen
                ? 'bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
                : 'text-[var(--rst-muted)] hover:bg-[var(--rst-card-bg)] hover:text-[var(--SmartThemeBodyColor)]',
            ].join(' ')}
          >
            <Menu className="h-4 w-4" />
          </button>

          <button
            ref={extBtnRef}
            id="extensionsMenuButton"
            type="button"
            aria-expanded={extMenuOpen}
            title={t.extensionsMenu}
            onClick={() => {
              closeOpenPluginDrawers();
              setActiveBottomMenu((cur) => (cur === 'extensions' ? 'none' : 'extensions'));
            }}
            className={[
              'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition sm:h-10 sm:w-10',
              extMenuOpen
                ? 'bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]'
                : 'text-[var(--rst-muted)] hover:bg-[var(--rst-card-bg)] hover:text-[var(--SmartThemeBodyColor)]',
            ].join(' ')}
          >
            <Wand2 className="h-4 w-4" />
          </button>

          <button
            type="button"
            title={zh ? '附加图片 (Vision) 或文本文档 (.txt/.md/.json)' : 'Attach image or document'}
            onClick={() => attachInputRef.current?.click()}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--rst-muted)] hover:bg-[var(--rst-card-bg)] hover:text-[var(--SmartThemeBodyColor)] sm:h-10 sm:w-10"
          >
            <Paperclip className="h-4 w-4" />
          </button>
          <input
            ref={attachInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,.txt,.md,.json,.csv"
            multiple
            className="hidden"
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? []);
              e.target.value = '';
              void handleAttachFiles(picked);
            }}
          />

          <button
            type="button"
            title={zh ? '语音输入 (STT)' : 'Voice Input (STT)'}
            onClick={handleToggleStt}
            className={[
              'hidden h-10 w-10 shrink-0 items-center justify-center rounded-lg sm:flex',
              listeningStt
                ? 'bg-red-500/30 text-red-300 animate-pulse'
                : 'text-[var(--rst-muted)] hover:bg-[var(--rst-card-bg)] hover:text-[var(--SmartThemeBodyColor)]',
            ].join(' ')}
          >
            <Mic className="h-4 w-4" />
          </button>

          <textarea
            ref={textareaRef}
            id="send_textarea"
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder={
              zh ? '输入消息或 /命令…' : 'Message or /command…'
            }
            className="max-h-32 min-h-[34px] min-w-0 flex-1 resize-none overflow-y-auto rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2.5 py-1.5 text-sm leading-snug text-[var(--SmartThemeBodyColor)] placeholder:text-[var(--rst-muted)] focus:border-[var(--rst-accent)] focus:outline-none sm:min-h-[40px] sm:px-3 sm:py-2"
          />

          {isGenerating ? (
            <button
              id="mes_stop"
              type="button"
              disabled={isAborting}
              title={isAborting ? (zh ? '正在安全停止…' : 'Stopping…') : t.stop}
              onClick={() => void abortActiveGeneration()}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-500/85 text-white transition hover:bg-red-500 disabled:opacity-60 sm:h-10 sm:w-10"
            >
              {isAborting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin sm:h-4 sm:w-4" />
              ) : (
                <Square className="h-3.5 w-3.5 fill-current sm:h-4 sm:w-4" />
              )}
            </button>
          ) : (
            <button
              id="send_but"
              type="submit"
              title={t.send}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--rst-accent)] text-white transition hover:brightness-110 sm:h-10 sm:w-10"
            >
              <Send className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
            </button>
          )}
        </form>
        </div>
      </div>
    </main>
  );
}
