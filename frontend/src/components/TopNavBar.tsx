import { Search } from 'lucide-react';
import { TOP_BAR_DRAWERS } from '@/app/drawers';
import { closeOpenPluginDrawers } from '@/compat/stShim';
import { MESSAGES } from '@/i18n/messages';
import { useM4Store } from '@/stores/m4Store';
import { useUiStore } from '@/stores/uiStore';

export function TopNavBar() {
  const locale = useUiStore((s) => s.locale);
  const activeDrawer = useUiStore((s) => s.activeDrawer);
  const pinnedLeft = useUiStore((s) => s.pinnedLeft);
  const pinnedRight = useUiStore((s) => s.pinnedRight);
  const toggleDrawer = useUiStore((s) => s.toggleDrawer);
  const setSettingSearchOpen = useM4Store((s) => s.setSettingSearchOpen);
  const t = MESSAGES[locale];
  const zh = locale === 'zh-CN';

  return (
    <header
      id="top-settings-holder"
      className="rst-glass relative z-30 flex h-[var(--rst-topbar-height)] w-full shrink-0 items-center justify-center border-b px-1.5 shadow-md"
    >
      <nav
        aria-label="SillyTavern main drawers"
        className="flex w-full max-w-4xl items-center justify-between gap-0.5 sm:justify-center sm:gap-2"
      >
        {TOP_BAR_DRAWERS.map((item) => {
          const Icon = item.icon;
          const isPinned = pinnedLeft === item.id || pinnedRight === item.id;
          const isOpen = activeDrawer === item.id || isPinned;
          const meta = t.drawers[item.id];

          return (
            <div key={item.id} id={item.domId} className="drawer flex items-center">
              <button
                type="button"
                title={meta.title}
                aria-label={meta.title}
                aria-pressed={isOpen}
                onClick={() => {
                  closeOpenPluginDrawers();
                  toggleDrawer(item.id);
                }}
                className={[
                  'drawer-toggle group relative flex h-10 w-10 items-center justify-center rounded-lg transition-all duration-150',
                  'focus-visible:outline-2 focus-visible:outline-[var(--rst-accent)]',
                  isOpen
                    ? 'bg-[var(--rst-accent-soft)] text-[var(--rst-accent)] shadow-inner'
                    : 'text-[var(--rst-muted)] hover:bg-white/8 hover:text-[var(--SmartThemeBodyColor)]',
                ].join(' ')}
              >
                <Icon className="h-[19px] w-[19px]" strokeWidth={1.85} />
                {isPinned && (
                  <span
                    className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-[var(--rst-accent)]"
                    aria-hidden="true"
                  />
                )}
              </button>
            </div>
          );
        })}
      </nav>
      <button
        type="button"
        title={zh ? '全局设置搜索 (Ctrl+K)' : 'Search Settings (Ctrl+K)'}
        onClick={() => setSettingSearchOpen(true)}
        className="absolute right-2 hidden h-8 items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] bg-white/5 px-2 text-[11px] text-[var(--rst-muted)] hover:border-[var(--rst-accent)] hover:text-[var(--SmartThemeBodyColor)] md:inline-flex"
      >
        <Search className="h-3.5 w-3.5" />
        <span className="font-mono text-[10px]">Ctrl+K</span>
      </button>
    </header>
  );
}
