import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { TOP_BAR_DRAWERS } from '@/app/drawers';
import { closeOpenPluginDrawers } from '@/compat/stShim';
import { MESSAGES } from '@/i18n/messages';
import { useM4Store } from '@/stores/m4Store';
import { useUiStore } from '@/stores/uiStore';
import { useUpdateStore } from '@/stores/updateStore';

export function TopNavBar() {
  const locale = useUiStore((s) => s.locale);
  const activeDrawer = useUiStore((s) => s.activeDrawer);
  const pinnedLeft = useUiStore((s) => s.pinnedLeft);
  const pinnedRight = useUiStore((s) => s.pinnedRight);
  const toggleDrawer = useUiStore((s) => s.toggleDrawer);
  const setSettingSearchOpen = useM4Store((s) => s.setSettingSearchOpen);
  const updateCheck = useUpdateStore((s) => s.checkResult);
  const ignoredVersion = useUpdateStore((s) => s.ignoredVersion);
  const showUpdateDot = Boolean(
    updateCheck?.has_update && updateCheck.latest_version !== ignoredVersion,
  );
  const t = MESSAGES[locale];
  const zh = locale === 'zh-CN';

  const scrollRef = useRef<HTMLElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const syncScrollIndicators = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(maxScroll - el.scrollLeft > 4);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    syncScrollIndicators();

    const onScroll = () => syncScrollIndicators();
    el.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', syncScrollIndicators);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(syncScrollIndicators);
      ro.observe(el);
    }

    // Third-party plugins dynamically append `.drawer` icons into `#top-settings-holder`
    const mo = new MutationObserver(() => {
      window.requestAnimationFrame(syncScrollIndicators);
    });
    mo.observe(el, { childList: true });

    return () => {
      el.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', syncScrollIndicators);
      ro?.disconnect();
      mo.disconnect();
    };
  }, [syncScrollIndicators]);

  const scrollByStep = (delta: number) => {
    scrollRef.current?.scrollBy({ left: delta, behavior: 'smooth' });
  };

  return (
    <div className="relative z-30 w-full shrink-0 border-b border-[var(--SmartThemeBorderColor)] shadow-md">
      {/* Visual backdrop kept as a sibling so backdrop-filter never traps `position: fixed` plugin drawers */}
      <div className="rst-glass pointer-events-none absolute inset-0" aria-hidden="true" />

      {canScrollLeft && (
        <button
          type="button"
          aria-label={zh ? '向左滚动顶栏' : 'Scroll top bar left'}
          onClick={() => scrollByStep(-120)}
          className="absolute bottom-0 left-0 top-0 z-20 flex w-6 items-center justify-start bg-gradient-to-r from-[var(--SmartThemeBlurTintColor)] via-[var(--SmartThemeBlurTintColor)]/90 to-transparent pl-0.5 text-[var(--SmartThemeBodyColor)]"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
      )}

      {/* Official SillyTavern `#top-settings-holder`: direct `.drawer` children allow third-party plugins to append siblings seamlessly and scroll horizontally on narrow screens */}
      <header
        ref={scrollRef}
        id="top-settings-holder"
        aria-label="SillyTavern main drawers"
        className="rst-topbar-scroll relative flex h-[var(--rst-topbar-height)] w-full flex-nowrap items-center justify-start gap-0.5 overflow-x-auto overflow-y-hidden px-2 sm:gap-1.5 md:pr-24"
      >
        {TOP_BAR_DRAWERS.map((item) => {
          const Icon = item.icon;
          const isPinned = pinnedLeft === item.id || pinnedRight === item.id;
          const isOpen = activeDrawer === item.id || isPinned;
          const meta = t.drawers[item.id];
          const hasAppUpdateBadge = item.id === 'user-settings' && showUpdateDot;
          const btnTitle = hasAppUpdateBadge
            ? zh
              ? `${meta.title}（发现新版本 v${updateCheck?.latest_version}）`
              : `${meta.title} (Update v${updateCheck?.latest_version} available)`
            : meta.title;

          return (
            <div key={item.id} id={item.domId} className="drawer flex shrink-0 items-center">
              <button
                type="button"
                title={btnTitle}
                aria-label={btnTitle}
                aria-pressed={isOpen}
                onClick={() => {
                  closeOpenPluginDrawers();
                  toggleDrawer(item.id);
                }}
                className={[
                  'drawer-toggle group relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-all duration-150 sm:h-10 sm:w-10',
                  'focus-visible:outline-2 focus-visible:outline-[var(--rst-accent)]',
                  isOpen
                    ? 'bg-[var(--rst-accent-soft)] text-[var(--rst-accent)] shadow-inner'
                    : 'text-[var(--rst-muted)] hover:bg-[var(--rst-card-bg)] hover:text-[var(--SmartThemeBodyColor)]',
                ].join(' ')}
              >
                <Icon className="h-[18px] w-[18px] sm:h-[19px] sm:w-[19px]" strokeWidth={1.85} />
                {hasAppUpdateBadge && (
                  <span
                    className="absolute right-1.5 top-1.5 flex h-2 w-2"
                    aria-hidden="true"
                  >
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500 ring-1 ring-[var(--SmartThemeBlurTintColor)]" />
                  </span>
                )}
                {isPinned && !hasAppUpdateBadge && (
                  <span
                    className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-[var(--rst-accent)]"
                    aria-hidden="true"
                  />
                )}
              </button>
            </div>
          );
        })}
      </header>

      {canScrollRight && (
        <button
          type="button"
          aria-label={zh ? '向右滚动顶栏' : 'Scroll top bar right'}
          onClick={() => scrollByStep(120)}
          className="absolute bottom-0 right-0 top-0 z-20 flex w-6 items-center justify-end bg-gradient-to-l from-[var(--SmartThemeBlurTintColor)] via-[var(--SmartThemeBlurTintColor)]/90 to-transparent pr-0.5 text-[var(--SmartThemeBodyColor)] md:right-20"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      )}

      <button
        type="button"
        title={zh ? '全局设置搜索 (Ctrl+K)' : 'Search Settings (Ctrl+K)'}
        onClick={() => setSettingSearchOpen(true)}
        className="absolute right-2 top-1/2 z-20 hidden h-8 -translate-y-1/2 items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] px-2 text-[11px] text-[var(--rst-muted)] hover:border-[var(--rst-accent)] hover:text-[var(--SmartThemeBodyColor)] md:inline-flex"
      >
        <Search className="h-3.5 w-3.5" />
        <span className="font-mono text-[10px]">Ctrl+K</span>
      </button>
    </div>
  );
}
