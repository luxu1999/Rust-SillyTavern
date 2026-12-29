import { useEffect } from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import { TopNavBar } from '@/components/TopNavBar';
import { DrawerPanel } from '@/components/DrawerPanel';
import { ChatStage } from '@/components/ChatStage';
import { PromptInspectorModal } from '@/features/chat/PromptInspectorModal';
import { BranchTreeModal } from '@/features/chat/BranchTreeModal';
import { SettingSearchModal } from '@/features/settings/SettingSearchModal';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useM3Store } from '@/stores/m3Store';
import { useM4Store } from '@/stores/m4Store';
import { useUiStore } from '@/stores/uiStore';
import { useUpdateStore } from '@/stores/updateStore';

export function App() {
  const activeDrawer = useUiStore((s) => s.activeDrawer);
  const pinnedLeft = useUiStore((s) => s.pinnedLeft);
  const pinnedRight = useUiStore((s) => s.pinnedRight);
  const closeDrawer = useUiStore((s) => s.closeDrawer);
  const refreshHealth = useUiStore((s) => s.refreshHealth);

  const bootstrapAll = useAppStore((s) => s.bootstrapAll);
  const activePresetId = useAppStore((s) => s.activePresetId);
  const activeChatId = useAppStore((s) => s.activeChat?.id ?? null);
  const activeCharacterId = useAppStore((s) => s.activeCharacter?.id ?? null);

  const bootstrapM2 = useM2Store((s) => s.bootstrapM2);
  const loadPresetRegex = useM2Store((s) => s.loadPresetRegex);
  const refreshChatVars = useM2Store((s) => s.refreshChatVars);
  const activeBackgroundUrl = useM2Store((s) => s.activeBackgroundUrl);
  const toastNotice = useM2Store((s) => s.toastNotice);
  const showToast = useM2Store((s) => s.showToast);

  const bootstrapM3 = useM3Store((s) => s.bootstrapM3);
  const refreshChatSummary = useM3Store((s) => s.refreshChatSummary);

  const bootstrapM4 = useM4Store((s) => s.bootstrapM4);
  const refreshSprites = useM4Store((s) => s.refreshSprites);
  const setSettingSearchOpen = useM4Store((s) => s.setSettingSearchOpen);

  const autoCheckOnStartup = useUpdateStore((s) => s.autoCheckOnStartup);
  const hasAutoCheckedOnce = useUpdateStore((s) => s.hasAutoCheckedOnce);
  const checkForUpdates = useUpdateStore((s) => s.checkForUpdates);

  useEffect(() => {
    void refreshHealth();
    void bootstrapAll();
    void bootstrapM2();
    void bootstrapM3();
    void bootstrapM4();
  }, [refreshHealth, bootstrapAll, bootstrapM2, bootstrapM3, bootstrapM4]);

  // Silently scan GitHub for newer Rust-SillyTavern builds once on startup (non-blocking)
  useEffect(() => {
    if (!autoCheckOnStartup || hasAutoCheckedOnce) return undefined;
    const timer = window.setTimeout(() => {
      void checkForUpdates({ silent: true }).then((res) => {
        if (!res || !res.has_update) return;
        const ignored = useUpdateStore.getState().ignoredVersion;
        if (ignored === res.latest_version) return;
        const zh = useUiStore.getState().locale === 'zh-CN';
        showToast(
          zh
            ? `发现新版本 v${res.latest_version}（当前 v${res.current_version}），可在「用户设置 → 软件更新」一键更新或暂不理会`
            : `New version v${res.latest_version} available in User Settings`,
          'info',
        );
      });
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [autoCheckOnStartup, hasAutoCheckedOnce, checkForUpdates, showToast]);

  useEffect(() => {
    void loadPresetRegex(activePresetId);
  }, [activePresetId, loadPresetRegex]);

  useEffect(() => {
    void refreshChatVars(activeChatId);
    void refreshChatSummary(activeChatId);
  }, [activeChatId, refreshChatVars, refreshChatSummary]);

  useEffect(() => {
    void refreshSprites(activeCharacterId);
  }, [activeCharacterId, refreshSprites]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSettingSearchOpen(true);
        return;
      }
      if (event.key === 'Escape' && activeDrawer) {
        closeDrawer();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeDrawer, closeDrawer, setSettingSearchOpen]);

  return (
    <div
      className="rst-app-backdrop relative flex h-full w-full flex-col overflow-hidden bg-cover bg-center bg-no-repeat"
      style={
        activeBackgroundUrl
          ? { backgroundImage: `url("${activeBackgroundUrl}")` }
          : undefined
      }
    >
      <TopNavBar />

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Desktop Pinned Left Drawer (#left-nav-panel) */}
        <aside
          id="left-nav-panel"
          className={[
            'rst-glass hidden shrink-0 border-r transition-all duration-200 lg:block',
            pinnedLeft ? 'w-80 opacity-100' : 'w-0 overflow-hidden border-r-0 opacity-0',
          ].join(' ')}
        >
          {pinnedLeft && <DrawerPanel drawerId={pinnedLeft} pinned />}
        </aside>

        {/* Central Chat Stage (#sheld) */}
        <ChatStage />

        {/* Desktop Pinned Right Drawer (#right-nav-panel) */}
        <aside
          id="right-nav-panel"
          className={[
            'rst-glass hidden shrink-0 border-l transition-all duration-200 lg:block',
            pinnedRight ? 'w-80 opacity-100' : 'w-0 overflow-hidden border-l-0 opacity-0',
          ].join(' ')}
        >
          {pinnedRight && <DrawerPanel drawerId={pinnedRight} pinned />}
        </aside>

        {/* Floating / Mobile Overlay Drawer */}
        {activeDrawer && (
          <div className="absolute inset-0 z-20 flex justify-center bg-black/45 p-0 sm:p-3">
            <div
              className="absolute inset-0"
              onClick={closeDrawer}
              aria-hidden="true"
            />
            <section
              aria-modal="true"
              role="dialog"
              className="rst-glass relative z-10 flex h-full w-full max-w-2xl flex-col overflow-hidden border shadow-2xl sm:max-h-[85vh] sm:rounded-xl"
            >
              <DrawerPanel drawerId={activeDrawer} onClose={closeDrawer} />
            </section>
          </div>
        )}
      </div>

      <PromptInspectorModal />
      <BranchTreeModal />
      <SettingSearchModal />

      {/* Top-layer Floating Toast (always visible above drawers and modals) */}
      {toastNotice && (
        <div
          role="status"
          aria-live="polite"
          className={[
            'fixed left-1/2 top-14 z-50 flex w-[92vw] max-w-[92vw] -translate-x-1/2 items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium shadow-2xl backdrop-blur-md sm:w-auto sm:max-w-lg',
            toastNotice.kind === 'success'
              ? 'border-emerald-400/70 bg-emerald-950/95 text-emerald-50'
              : toastNotice.kind === 'error'
                ? 'border-red-400/75 bg-red-950/95 text-red-50'
                : 'border-[var(--rst-accent)]/70 bg-slate-950/95 text-slate-100',
          ].join(' ')}
        >
          {toastNotice.kind === 'success' && (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          )}
          {toastNotice.kind === 'error' && (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          )}
          {toastNotice.kind === 'info' && (
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--rst-accent)]" />
          )}
          <span className="max-h-[45vh] min-w-0 flex-1 overflow-y-auto break-words leading-relaxed [overflow-wrap:anywhere]">
            {toastNotice.text}
          </span>
          <button
            type="button"
            onClick={() => showToast(null)}
            className="ml-0.5 shrink-0 rounded p-0.5 text-white/80 hover:bg-white/15 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
