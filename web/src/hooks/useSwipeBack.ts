import { useRef, type TouchEvent } from 'react';

/**
 * Phone "back" gesture for a full-screen slide-in: a decisive right swipe that
 * starts near the left edge, so it can't be confused with scrolling or with
 * dragging something sideways. Touches in dialogs portaled out of the panel, or
 * in a strip that can still scroll back, are left alone. Spread the result on
 * the panel.
 */
export function useSwipeBack(onBack: () => void, enabled = true) {
  const start = useRef<{ x: number; y: number } | null>(null);
  if (!enabled) return {};
  return {
    onTouchStart: (e: TouchEvent) => {
      const t = e.touches[0];
      const panel = e.currentTarget;
      let el = e.target as Element | null;
      let ours = !!el && panel.contains(el);
      for (; ours && el && el !== panel; el = el.parentElement) if (el.scrollLeft > 0) ours = false;
      start.current = ours && t.clientX < 60 ? { x: t.clientX, y: t.clientY } : null;
    },
    onTouchEnd: (e: TouchEvent) => {
      const from = start.current;
      start.current = null;
      const t = e.changedTouches[0];
      if (from && t.clientX - from.x > 80 && Math.abs(t.clientY - from.y) < 60) onBack();
    },
  };
}
