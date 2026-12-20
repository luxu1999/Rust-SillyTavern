import { useEffect } from 'react';
import { TopNavBar } from '@/components/TopNavBar';
import { DrawerPanel } from '@/components/DrawerPanel';
import { ChatStage } from '@/components/ChatStage';
import { PromptInspectorModal } from '@/features/chat/PromptInspectorModal';
import { BranchTreeModal } from '@/features/chat/BranchTreeModal';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useM3Store } from '@/stores/m3Store';
import { useUiStore } from '@/stores/uiStore';

export function App() {
  const activeDrawer = useUiStore((s) => s.activeDrawer);
  const pinnedLeft = useUiStore((s) => s.pinnedLeft);
  const pinnedRight = useUiStore((s) => s.pinnedRight);
  const closeDrawer = useUiStore((s) => s.closeDrawer);
  const refreshHealth = useUiStore((s) => s.refreshHealth);

  const bootstrapAll = useAppStore((s) => s.bootstrapAll);
  const activePresetId = useAppStore((s) => s.activePresetId);
  const activeChatId = useAppStore((s) => s.activeChat?.id ?? null);

  const bootstrapM2 = useM2Store((s) => s.bootstrapM2);
  const loadPresetRegex = useM2Store((s) => s.loadPresetRegex);
  const refreshChatVars = useM2Store((s) => s.refreshChatVars);
  const activeBackgroundUrl = useM2Store((s) => s.activeBackgroundUrl);

  const bootstrapM3 = useM3Store((s) => s.bootstrapM3);
  const refreshChatSummary = useM3Store((s) => s.refreshChatSummary);

  useEffect(() => {
    void refreshHealth();
    void bootstrapAll();
    void bootstrapM2();
    void bootstrapM3();
  }, [refreshHealth, bootstrapAll, bootstrapM2, bootstrapM3]);

  useEffect(() => {
    void loadPresetRegex(activePresetId);
  }, [activePresetId, loadPresetRegex]);

  useEffect(() => {
    void refreshChatVars(activeChatId);
    void refreshChatSummary(activeChatId);
  }, [activeChatId, refreshChatVars, refreshChatSummary]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && activeDrawer) {
        closeDrawer();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeDrawer, closeDrawer]);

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
    </div>
  );
}
