import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownToLine } from 'lucide-react';

export interface ChatScrollControlsProps {
  /** The `#chat` scroll container element ref */
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  /** Reactive virtualizer total height (triggers thumb sync when items measure dynamically) */
  contentHeightHint: number;
  /** Whether a chat conversation is currently open */
  hasActiveChat: boolean;
  /** Total messages in the active chat */
  messageCount: number;
  /** Current topmost visible message index (0-based) for the live floor indicator */
  currentVisibleIndex: number;
  /** Called immediately when the user grabs or clicks the slider rail */
  onUserScrollStart: () => void;
  /** Called when the user clicks the Jump-to-Bottom floating button */
  onJumpToBottom: () => void;
  zh: boolean;
}

interface ScrollMetrics {
  scrollable: boolean;
  progress: number;
  thumbHeight: number;
  thumbTop: number;
  isAtBottom: boolean;
}

const MIN_THUMB_HEIGHT = 38;

export function ChatScrollControls({
  scrollContainerRef,
  contentHeightHint,
  hasActiveChat,
  messageCount,
  currentVisibleIndex,
  onUserScrollStart,
  onJumpToBottom,
  zh,
}: ChatScrollControlsProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const dragOffsetYRef = useRef(0);

  const [dragging, setDragging] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [metrics, setMetrics] = useState<ScrollMetrics>({
    scrollable: false,
    progress: 1,
    thumbHeight: MIN_THUMB_HEIGHT,
    thumbTop: 0,
    isAtBottom: true,
  });

  const syncMetrics = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const clientHeight = el.clientHeight;
    const scrollHeight = el.scrollHeight;
    const maxScroll = Math.max(0, scrollHeight - clientHeight);
    const scrollable = maxScroll > 8;
    const scrollTop = el.scrollTop;
    const progress = scrollable ? Math.min(1, Math.max(0, scrollTop / maxScroll)) : 1;
    const trackHeight = trackRef.current?.clientHeight || Math.max(80, clientHeight - 24);
    const thumbHeight = scrollable
      ? Math.max(MIN_THUMB_HEIGHT, Math.min(trackHeight, Math.round((clientHeight / scrollHeight) * trackHeight)))
      : trackHeight;
    const maxThumbTop = Math.max(0, trackHeight - thumbHeight);
    const thumbTop = Math.round(progress * maxThumbTop);
    const isAtBottom = !scrollable || maxScroll - scrollTop <= 32;

    setMetrics((prev) => {
      if (
        prev.scrollable === scrollable &&
        Math.abs(prev.progress - progress) < 0.001 &&
        prev.thumbHeight === thumbHeight &&
        prev.thumbTop === thumbTop &&
        prev.isAtBottom === isAtBottom
      ) {
        return prev;
      }
      return { scrollable, progress, thumbHeight, thumbTop, isAtBottom };
    });
  }, [scrollContainerRef]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const handleScroll = () => syncMetrics();
    el.addEventListener('scroll', handleScroll, { passive: true });

    const ro = new ResizeObserver(() => syncMetrics());
    ro.observe(el);
    if (el.firstElementChild) {
      ro.observe(el.firstElementChild);
    }
    if (trackRef.current) {
      ro.observe(trackRef.current);
    }

    const rafId = window.requestAnimationFrame(() => syncMetrics());
    return () => {
      window.cancelAnimationFrame(rafId);
      el.removeEventListener('scroll', handleScroll);
      ro.disconnect();
    };
  }, [scrollContainerRef, syncMetrics, contentHeightHint, hasActiveChat, messageCount]);

  const applyThumbTop = useCallback(
    (desiredThumbTop: number) => {
      const el = scrollContainerRef.current;
      const track = trackRef.current;
      if (!el || !track) return;
      const trackHeight = track.clientHeight;
      const clientHeight = el.clientHeight;
      const scrollHeight = el.scrollHeight;
      const maxScroll = Math.max(0, scrollHeight - clientHeight);
      if (maxScroll <= 0 || trackHeight <= 0) return;

      const thumbHeight = Math.max(
        MIN_THUMB_HEIGHT,
        Math.min(trackHeight, Math.round((clientHeight / scrollHeight) * trackHeight)),
      );
      const maxThumbTop = Math.max(1, trackHeight - thumbHeight);
      const clampedTop = Math.min(maxThumbTop, Math.max(0, desiredThumbTop));
      const ratio = clampedTop / maxThumbTop;
      el.scrollTop = ratio * maxScroll;
      syncMetrics();
    },
    [scrollContainerRef, syncMetrics],
  );

  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const track = trackRef.current;
    if (!track) return;
    e.preventDefault();
    e.stopPropagation();
    onUserScrollStart();

    const rect = track.getBoundingClientRect();
    const clickY = e.clientY - rect.top;
    const onThumb =
      clickY >= metrics.thumbTop && clickY <= metrics.thumbTop + metrics.thumbHeight;

    draggingRef.current = true;
    setDragging(true);

    if (onThumb) {
      dragOffsetYRef.current = clickY - metrics.thumbTop;
    } else {
      dragOffsetYRef.current = metrics.thumbHeight / 2;
      applyThumbTop(clickY - dragOffsetYRef.current);
    }

    try {
      track.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }
  };

  const handleTrackPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const track = trackRef.current;
    if (!track) return;
    e.preventDefault();
    const rect = track.getBoundingClientRect();
    const y = e.clientY - rect.top;
    applyThumbTop(y - dragOffsetYRef.current);
  };

  const handleTrackPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    try {
      trackRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const displayFloor =
    messageCount > 0
      ? Math.min(messageCount, Math.max(1, currentVisibleIndex + 1))
      : 0;

  return (
    <>
      {/* Custom Right-Side Scrubbable Scrollbar Rail (dedicated flex column, never overlaps text,
          and 100% immune to user themes hiding native ::-webkit-scrollbar) */}
      <div
        id="rst-chat-scrollbar"
        ref={trackRef}
        role="scrollbar"
        aria-controls="chat"
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(metrics.progress * 100)}
        aria-label={zh ? '聊天快速滑动条' : 'Chat fast scroll rail'}
        title={zh ? '拖动或点击滑块栏快速定位消息' : 'Drag or click to scrub chat'}
        onPointerDown={handleTrackPointerDown}
        onPointerMove={handleTrackPointerMove}
        onPointerUp={handleTrackPointerUp}
        onPointerCancel={handleTrackPointerUp}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{ touchAction: 'none' }}
        className={[
          'relative z-20 my-2 mr-1 flex shrink-0 select-none justify-center transition-all duration-150',
          metrics.scrollable
            ? 'pointer-events-auto w-4 cursor-pointer opacity-100'
            : 'pointer-events-none w-0 overflow-hidden opacity-0',
        ].join(' ')}
      >
        {/* Rail track */}
        <div
          className={[
            'h-full rounded-full transition-all duration-150',
            dragging || hovered ? 'w-2 bg-[var(--SmartThemeBorderColor)]' : 'w-1.5 bg-[var(--SmartThemeBorderColor)]/70',
          ].join(' ')}
        />

        {/* Draggable Thumb */}
        <div
          id="rst-chat-scrollbar-thumb"
          style={{
            height: `${metrics.thumbHeight}px`,
            transform: `translateY(${metrics.thumbTop}px)`,
          }}
          className={[
            'absolute top-0 rounded-full transition-[width,background-color,box-shadow] duration-100',
            dragging
              ? 'w-2.5 bg-[var(--rst-accent)] shadow-md'
              : hovered
                ? 'w-2 bg-[var(--rst-accent)]/90 shadow-sm'
                : 'w-1.5 bg-[var(--rst-muted)]/85',
          ].join(' ')}
        />

        {/* Live Floor Badge while hovering or scrubbing (clamped above the Jump-to-Bottom pill) */}
        {hasActiveChat && messageCount > 0 && (dragging || hovered) && (
          <div
            style={{
              top: `${Math.max(4, Math.min(metrics.thumbTop + metrics.thumbHeight / 2 - 12, Math.max(4, (trackRef.current?.clientHeight ?? 200) - 68)))}px`,
            }}
            className="pointer-events-none absolute right-5 z-30 whitespace-nowrap rounded-md border border-[var(--SmartThemeBorderColor)] bg-[var(--SmartThemeBlurTintColor)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--SmartThemeBodyColor)] shadow-lg backdrop-blur-md"
          >
            #{displayFloor} / {messageCount}
          </div>
        )}
      </div>

      {/* Floating Jump-to-Bottom Button */}
      {hasActiveChat && messageCount > 0 && (
        <button
          id="rst-scroll-bottom-btn"
          type="button"
          title={zh ? '直达底部最新位置' : 'Jump to bottom'}
          aria-label={zh ? '直达底部' : 'Jump to bottom'}
          onClick={onJumpToBottom}
          className={[
            'absolute bottom-3.5 right-7 z-20 inline-flex h-8 items-center gap-1 rounded-full border px-2.5 text-xs font-medium shadow-lg backdrop-blur-md transition-all duration-150',
            'bg-[var(--SmartThemeBlurTintColor)] text-[var(--SmartThemeBodyColor)]',
            metrics.isAtBottom
              ? 'border-[var(--SmartThemeBorderColor)] opacity-45 hover:border-[var(--rst-accent)] hover:opacity-100'
              : 'border-[var(--rst-accent)]/60 opacity-95 hover:border-[var(--rst-accent)] hover:bg-[var(--rst-accent-soft)] hover:opacity-100',
          ].join(' ')}
        >
          <ArrowDownToLine className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
          <span>{zh ? '直达底部' : 'Bottom'}</span>
        </button>
      )}
    </>
  );
}
