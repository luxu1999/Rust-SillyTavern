import { useEffect } from 'react';
import { CheckCircle2, AlertCircle, Copy, Info, X } from 'lucide-react';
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
  const pauseToastTimer = useM2Store((s) => s.pauseToastTimer);
  const resumeToastTimer = useM2Store((s) => s.resumeToastTimer);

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

      {/* Top-layer Floating Toast (always visible above drawers and modals, theme-proof high contrast) */}
      {toastNotice && (
        <div
          id="rst-toast-banner"
          data-kind={toastNotice.kind}
          role={toastNotice.kind === 'error' ? 'alert' : 'status'}
          aria-live={toastNotice.kind === 'error' ? 'assertive' : 'polite'}
          onMouseEnter={pauseToastTimer}
          onMouseLeave={resumeToastTimer}
          onTouchStart={pauseToastTimer}
          onTouchEnd={resumeToastTimer}
          className="fixed left-1/2 top-14 z-50 flex w-[92vw] max-w-[92vw] -translate-x-1/2 items-start gap-2.5 rounded-xl border-2 px-3.5 py-3 text-[12.5px] font-medium shadow-2xl sm:w-auto sm:max-w-xl"
        >
          {toastNotice.kind === 'success' && (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-200" />
          )}
          {toastNotice.kind === 'error' && (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-200" />
          )}
          {toastNotice.kind === 'info' && (
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" />
          )}
          <span className="max-h-[45vh] min-w-0 flex-1 select-text overflow-y-auto break-words leading-relaxed [overflow-wrap:anywhere]">
            {toastNotice.text}
          </span>
          {toastNotice.kind === 'error' && (
            <button
              type="button"
              title="复制报错信息"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(toastNotice.text);
                } catch {
                  // ignore clipboard failure
                }
              }}
              className="shrink-0 rounded-md border border-white/30 bg-white/10 px-1.5 py-0.5 text-[11px] hover:bg-white/20"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            title="关闭提示"
            onClick={() => showToast(null)}
            className="shrink-0 rounded-md p-0.5 hover:bg-white/15"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}
