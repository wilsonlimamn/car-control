import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

interface TouchScrollContainerProps {
  children: React.ReactNode;
  className?: string;
  contentClassName?: string;
  ariaLabel?: string;
  scrollStepRatio?: number;
  viewportRef?: React.RefObject<HTMLDivElement | null>;
}

interface ScrollMetrics {
  canScroll: boolean;
  canScrollUp: boolean;
  canScrollDown: boolean;
  thumbHeightPx: number;
  thumbTopPx: number;
  trackHeightPx: number;
}

const EMPTY_METRICS: ScrollMetrics = {
  canScroll: false,
  canScrollUp: false,
  canScrollDown: false,
  thumbHeightPx: 64,
  thumbTopPx: 0,
  trackHeightPx: 120,
};

export const TouchScrollContainer: React.FC<TouchScrollContainerProps> = ({
  children,
  className = '',
  contentClassName = '',
  ariaLabel = 'Área rolável',
  scrollStepRatio = 0.8,
  viewportRef: externalViewportRef,
}) => {
  const internalViewportRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [metrics, setMetrics] = useState<ScrollMetrics>(EMPTY_METRICS);

  // Hold-to-repeat state for ▲ and ▼ buttons
  const holdDelayTimerRef = useRef<number | null>(null);
  const holdRepeatTimerRef = useRef<number | null>(null);
  const didHoldScrollRef = useRef(false);

  // Dragging state for 28px thumb rail
  const thumbDragRef = useRef<{
    active: boolean;
    startY: number;
    startScrollTop: number;
    maxThumbTop: number;
    maxScrollTop: number;
  }>({
    active: false,
    startY: 0,
    startScrollTop: 0,
    maxThumbTop: 1,
    maxScrollTop: 1,
  });

  // Content touch-drag & inertia fallback for WebViews where overflow touch scroll is weak
  const contentTouchRef = useRef<{
    active: boolean;
    startY: number;
    lastY: number;
    lastTime: number;
    startScrollTop: number;
    prevObservedScrollTop: number;
    velocity: number;
    movedBeyondTap: boolean;
    manualMode: boolean;
  }>({
    active: false,
    startY: 0,
    lastY: 0,
    lastTime: 0,
    startScrollTop: 0,
    prevObservedScrollTop: 0,
    velocity: 0,
    movedBeyondTap: false,
    manualMode: false,
  });
  const inertiaRafRef = useRef<number | null>(null);

  const setViewportNode = useCallback(
    (node: HTMLDivElement | null) => {
      internalViewportRef.current = node;
      if (externalViewportRef) {
        (externalViewportRef as { current: HTMLDivElement | null }).current = node;
      }
    },
    [externalViewportRef]
  );

  const measure = useCallback(() => {
    const vp = internalViewportRef.current;
    if (!vp) return;

    const scrollHeight = vp.scrollHeight;
    const clientHeight = vp.clientHeight;
    const scrollTop = vp.scrollTop;
    const canScroll = scrollHeight > clientHeight + 2 && clientHeight > 0;
    const trackHeightPx = trackRef.current?.clientHeight || Math.max(80, clientHeight - 144);
    const maxScrollTop = Math.max(1, scrollHeight - clientHeight);
    const rawThumb = canScroll
      ? Math.round((clientHeight / scrollHeight) * trackHeightPx)
      : trackHeightPx;
    const thumbHeightPx = Math.min(trackHeightPx, Math.max(64, rawThumb));
    const maxThumbTop = Math.max(0, trackHeightPx - thumbHeightPx);
    const thumbTopPx = canScroll
      ? Math.min(maxThumbTop, Math.max(0, Math.round((scrollTop / maxScrollTop) * maxThumbTop)))
      : 0;

    const next: ScrollMetrics = {
      canScroll,
      canScrollUp: scrollTop > 2,
      canScrollDown: scrollTop + clientHeight < scrollHeight - 2,
      thumbHeightPx,
      thumbTopPx,
      trackHeightPx,
    };

    setMetrics((prev) => {
      if (
        prev.canScroll === next.canScroll &&
        prev.canScrollUp === next.canScrollUp &&
        prev.canScrollDown === next.canScrollDown &&
        prev.thumbHeightPx === next.thumbHeightPx &&
        prev.thumbTopPx === next.thumbTopPx &&
        prev.trackHeightPx === next.trackHeightPx
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const vp = internalViewportRef.current;
    if (!vp) return;

    measure();
    const rafId = window.requestAnimationFrame(measure);
    const onScroll = () => measure();
    const onResize = () => measure();

    vp.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        measure();
      });
      resizeObserver.observe(vp);
      if (vp.firstElementChild) {
        resizeObserver.observe(vp.firstElementChild);
      }
    }

    let mutationObserver: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined') {
      mutationObserver = new MutationObserver(() => {
        measure();
      });
      mutationObserver.observe(vp, { childList: true, subtree: true });
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      vp.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      if (resizeObserver) resizeObserver.disconnect();
      if (mutationObserver) mutationObserver.disconnect();
    };
  }, [measure, children]);

  useEffect(() => {
    measure();
  }, [metrics.canScroll, measure]);

  const clearHoldTimers = useCallback(() => {
    if (holdDelayTimerRef.current !== null) {
      window.clearTimeout(holdDelayTimerRef.current);
      holdDelayTimerRef.current = null;
    }
    if (holdRepeatTimerRef.current !== null) {
      window.clearInterval(holdRepeatTimerRef.current);
      holdRepeatTimerRef.current = null;
    }
  }, []);

  const stopInertia = useCallback(() => {
    if (inertiaRafRef.current !== null) {
      window.cancelAnimationFrame(inertiaRafRef.current);
      inertiaRafRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearHoldTimers();
      stopInertia();
    };
  }, [clearHoldTimers, stopInertia]);

  const scrollByStep = useCallback(
    (direction: -1 | 1, fraction: number = scrollStepRatio) => {
      const vp = internalViewportRef.current;
      if (!vp) return;
      const stepPx = Math.max(72, Math.round(vp.clientHeight * fraction));
      const maxScroll = Math.max(0, vp.scrollHeight - vp.clientHeight);
      const target = Math.max(0, Math.min(maxScroll, vp.scrollTop + direction * stepPx));
      vp.scrollTop = target;
      measure();
    },
    [scrollStepRatio, measure]
  );

  const startHoldRepeat = (direction: -1 | 1) => {
    clearHoldTimers();
    stopInertia();
    didHoldScrollRef.current = false;
    holdDelayTimerRef.current = window.setTimeout(() => {
      didHoldScrollRef.current = true;
      scrollByStep(direction, 0.28);
      holdRepeatTimerRef.current = window.setInterval(() => {
        scrollByStep(direction, 0.24);
      }, 75);
    }, 260);
  };

  const endHoldRepeat = () => {
    clearHoldTimers();
  };

  const handleButtonClick = (direction: -1 | 1) => {
    if (didHoldScrollRef.current) {
      didHoldScrollRef.current = false;
      return;
    }
    stopInertia();
    scrollByStep(direction, scrollStepRatio);
  };

  // Rail / Thumb dragging (touch + mouse)
  const updateScrollFromDrag = useCallback(
    (clientY: number) => {
      const vp = internalViewportRef.current;
      if (!vp || !thumbDragRef.current.active) return;
      const dy = clientY - thumbDragRef.current.startY;
      const { maxThumbTop, maxScrollTop, startScrollTop } = thumbDragRef.current;
      if (maxThumbTop <= 0) return;
      const deltaScroll = (dy / maxThumbTop) * maxScrollTop;
      vp.scrollTop = Math.max(0, Math.min(maxScrollTop, startScrollTop + deltaScroll));
      measure();
    },
    [measure]
  );

  const beginThumbDrag = (clientY: number) => {
    const vp = internalViewportRef.current;
    const track = trackRef.current;
    if (!vp || !track) return;
    stopInertia();
    const trackH = track.clientHeight || metrics.trackHeightPx;
    const maxThumbTop = Math.max(1, trackH - metrics.thumbHeightPx);
    const maxScrollTop = Math.max(1, vp.scrollHeight - vp.clientHeight);

    thumbDragRef.current = {
      active: true,
      startY: clientY,
      startScrollTop: vp.scrollTop,
      maxThumbTop,
      maxScrollTop,
    };
  };

  useEffect(() => {
    const onWindowTouchMove = (e: TouchEvent) => {
      if (!thumbDragRef.current.active || e.touches.length === 0) return;
      if (e.cancelable) e.preventDefault();
      updateScrollFromDrag(e.touches[0].clientY);
    };
    const onWindowMouseMove = (e: MouseEvent) => {
      if (!thumbDragRef.current.active) return;
      e.preventDefault();
      updateScrollFromDrag(e.clientY);
    };
    const onWindowEnd = () => {
      thumbDragRef.current.active = false;
    };

    window.addEventListener('touchmove', onWindowTouchMove, { passive: false });
    window.addEventListener('mousemove', onWindowMouseMove);
    window.addEventListener('touchend', onWindowEnd);
    window.addEventListener('touchcancel', onWindowEnd);
    window.addEventListener('mouseup', onWindowEnd);

    return () => {
      window.removeEventListener('touchmove', onWindowTouchMove);
      window.removeEventListener('mousemove', onWindowMouseMove);
      window.removeEventListener('touchend', onWindowEnd);
      window.removeEventListener('touchcancel', onWindowEnd);
      window.removeEventListener('mouseup', onWindowEnd);
    };
  }, [updateScrollFromDrag]);

  const handleTrackJump = (clientY: number) => {
    const vp = internalViewportRef.current;
    const track = trackRef.current;
    if (!vp || !track) return;
    stopInertia();
    const rect = track.getBoundingClientRect();
    const relY = Math.max(0, Math.min(rect.height, clientY - rect.top));
    const usable = Math.max(1, rect.height - metrics.thumbHeightPx);
    const ratio = Math.max(0, Math.min(1, (relY - metrics.thumbHeightPx / 2) / usable));
    const maxScroll = Math.max(0, vp.scrollHeight - vp.clientHeight);
    vp.scrollTop = Math.round(ratio * maxScroll);
    measure();
  };

  // Content touch-drag + inertia fallback
  const handleContentTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1 || !metrics.canScroll) return;
    const target = e.target as HTMLElement | null;
    if (
      target &&
      target.closest('input, textarea, select, option, [data-no-drag-scroll="true"]')
    ) {
      return;
    }
    const vp = internalViewportRef.current;
    if (!vp) return;
    stopInertia();
    const y = e.touches[0].clientY;
    contentTouchRef.current = {
      active: true,
      startY: y,
      lastY: y,
      lastTime: performance.now(),
      startScrollTop: vp.scrollTop,
      prevObservedScrollTop: vp.scrollTop,
      velocity: 0,
      movedBeyondTap: false,
      manualMode: false,
    };
  };

  const handleContentTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const st = contentTouchRef.current;
    const vp = internalViewportRef.current;
    if (!st.active || !vp || e.touches.length !== 1) return;

    const currentY = e.touches[0].clientY;
    const totalMoved = Math.abs(currentY - st.startY);
    if (totalMoved > 8) {
      st.movedBeyondTap = true;
    }

    const now = performance.now();
    const dt = Math.max(1, now - st.lastTime);
    const dy = st.lastY - currentY;
    st.velocity = dy / dt;

    if (st.movedBeyondTap) {
      // Detect if browser native pan-y did not scroll viewport
      const nativeMoved = Math.abs(vp.scrollTop - st.prevObservedScrollTop) > 0.5;
      if (!nativeMoved && Math.abs(dy) >= 1) {
        st.manualMode = true;
      }
      if (st.manualMode) {
        const maxScroll = Math.max(0, vp.scrollHeight - vp.clientHeight);
        vp.scrollTop = Math.max(0, Math.min(maxScroll, st.startScrollTop + (st.startY - currentY)));
      }
    }

    st.prevObservedScrollTop = vp.scrollTop;
    st.lastY = currentY;
    st.lastTime = now;
    measure();
  };

  const handleContentTouchEnd = () => {
    const st = contentTouchRef.current;
    if (!st.active) return;
    st.active = false;

    const vp = internalViewportRef.current;
    if (!vp || !st.movedBeyondTap) return;

    if (st.manualMode && Math.abs(st.velocity) > 0.15) {
      let velocity = st.velocity;
      let lastFrame = performance.now();
      const stepInertia = (now: number) => {
        const dt = Math.min(32, Math.max(8, now - lastFrame));
        lastFrame = now;
        const maxScroll = Math.max(0, vp.scrollHeight - vp.clientHeight);
        const nextTop = Math.max(0, Math.min(maxScroll, vp.scrollTop + velocity * dt));
        vp.scrollTop = nextTop;
        measure();
        velocity *= 0.92;
        if (Math.abs(velocity) > 0.04 && nextTop > 0 && nextTop < maxScroll) {
          inertiaRafRef.current = window.requestAnimationFrame(stepInertia);
        } else {
          inertiaRafRef.current = null;
        }
      };
      inertiaRafRef.current = window.requestAnimationFrame(stepInertia);
    }
  };

  return (
    <div className={`flex flex-row items-stretch min-w-0 min-h-0 ${className}`}>
      {/* Área rolável principal sem barra nativa visível */}
      <div
        ref={setViewportNode}
        role="region"
        aria-label={ariaLabel}
        onTouchStart={handleContentTouchStart}
        onTouchMove={handleContentTouchMove}
        onTouchEnd={handleContentTouchEnd}
        onTouchCancel={handleContentTouchEnd}
        className={`cockpit-scroll-viewport flex-1 min-w-0 min-h-0 ${contentClassName}`}
      >
        {children}
      </div>

      {/* Trilha tátil personalizada (28px) + botões grandes 64px ▲/▼ quando há rolagem */}
      {metrics.canScroll && (
        <div
          data-scroll-controls="true"
          className="shrink-0 w-16 ml-2 flex flex-col items-center justify-between select-none"
        >
          <button
            type="button"
            disabled={!metrics.canScrollUp}
            onMouseDown={() => startHoldRepeat(-1)}
            onMouseUp={endHoldRepeat}
            onMouseLeave={endHoldRepeat}
            onTouchStart={() => startHoldRepeat(-1)}
            onTouchEnd={endHoldRepeat}
            onTouchCancel={endHoldRepeat}
            onClick={() => handleButtonClick(-1)}
            aria-label="Rolar para cima"
            className="cockpit-btn-secondary w-16 h-16 min-w-[64px] min-h-[64px] rounded-2xl flex items-center justify-center shrink-0 active:scale-95 transition-all disabled:opacity-35"
          >
            <ChevronUp size={30} strokeWidth={3} />
          </button>

          {/* Trilha vertical de 28px com indicador >= 64px arrastável */}
          <div
            ref={trackRef}
            onClick={(e) => {
              if (e.target === trackRef.current) {
                handleTrackJump(e.clientY);
              }
            }}
            onTouchStart={(e) => {
              if (e.target === trackRef.current && e.touches.length > 0) {
                handleTrackJump(e.touches[0].clientY);
              }
            }}
            data-scroll-rail="true"
            className="cockpit-scroll-rail w-[28px] flex-1 min-h-[72px] my-1.5 rounded-full relative cursor-pointer"
          >
            <div
              role="slider"
              aria-label="Posição da rolagem"
              aria-orientation="vertical"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={
                metrics.trackHeightPx > metrics.thumbHeightPx
                  ? Math.round(
                      (metrics.thumbTopPx / (metrics.trackHeightPx - metrics.thumbHeightPx)) * 100
                    )
                  : 0
              }
              tabIndex={0}
              data-scroll-thumb="true"
              onMouseDown={(e) => {
                e.stopPropagation();
                beginThumbDrag(e.clientY);
              }}
              onTouchStart={(e) => {
                e.stopPropagation();
                if (e.touches.length > 0) {
                  beginThumbDrag(e.touches[0].clientY);
                }
              }}
              style={{
                top: `${metrics.thumbTopPx}px`,
                height: `${metrics.thumbHeightPx}px`,
                minHeight: '64px',
              }}
              className="cockpit-scroll-thumb absolute left-0 right-0 rounded-full cursor-grab active:cursor-grabbing"
            />
          </div>

          <button
            type="button"
            disabled={!metrics.canScrollDown}
            onMouseDown={() => startHoldRepeat(1)}
            onMouseUp={endHoldRepeat}
            onMouseLeave={endHoldRepeat}
            onTouchStart={() => startHoldRepeat(1)}
            onTouchEnd={endHoldRepeat}
            onTouchCancel={endHoldRepeat}
            onClick={() => handleButtonClick(1)}
            aria-label="Rolar para baixo"
            className="cockpit-btn-secondary w-16 h-16 min-w-[64px] min-h-[64px] rounded-2xl flex items-center justify-center shrink-0 active:scale-95 transition-all disabled:opacity-35"
          >
            <ChevronDown size={30} strokeWidth={3} />
          </button>
        </div>
      )}
    </div>
  );
};
