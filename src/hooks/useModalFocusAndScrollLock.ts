import { useEffect, useRef } from 'react';

let activeModalLocks = 0;
let savedBodyOverflow = '';
let savedHtmlOverflow = '';
let savedBodyTouchAction = '';

function tryFocusElement(el: HTMLElement | null): void {
  if (!el || typeof el.focus !== 'function') return;
  try {
    el.focus({ preventScroll: true });
  } catch {
    try {
      el.focus();
    } catch {
      // Ignore focus error on legacy WebView
    }
  }
}

export function useModalFocusAndScrollLock(
  isOpen: boolean,
  containerRef?: React.RefObject<HTMLElement | null>
): void {
  const previousActiveRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return;

    const currentActive = document.activeElement as HTMLElement | null;
    previousActiveRef.current = currentActive;

    if (activeModalLocks === 0) {
      savedBodyOverflow = document.body.style.overflow;
      savedHtmlOverflow = document.documentElement.style.overflow;
      savedBodyTouchAction = document.body.style.touchAction;
      document.body.style.overflow = 'hidden';
      document.documentElement.style.overflow = 'hidden';
      document.body.style.touchAction = 'none';
    }
    activeModalLocks += 1;

    const focusTimer = window.setTimeout(() => {
      const container = containerRef?.current;
      if (container && !container.contains(document.activeElement)) {
        const autoTarget = container.querySelector<HTMLElement>(
          '[data-modal-autofocus="true"], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        tryFocusElement(autoTarget || container);
      }
    }, 16);

    return () => {
      window.clearTimeout(focusTimer);
      activeModalLocks = Math.max(0, activeModalLocks - 1);
      if (activeModalLocks === 0) {
        document.body.style.overflow = savedBodyOverflow;
        document.documentElement.style.overflow = savedHtmlOverflow;
        document.body.style.touchAction = savedBodyTouchAction;
      }

      const target = previousActiveRef.current;
      previousActiveRef.current = null;
      if (target && (target.isConnected === undefined || target.isConnected)) {
        window.setTimeout(() => {
          tryFocusElement(target);
        }, 0);
      }
    };
  }, [isOpen, containerRef]);
}
