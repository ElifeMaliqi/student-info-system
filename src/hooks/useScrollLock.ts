import { useEffect } from 'react';

/**
 * Stops the page behind a modal from scrolling while `locked` is true.
 * The app scrolls inside the layout's `[data-scroll-root]` element rather than the body,
 * so both are locked. Scrollbar width is padded back in so content doesn't shift.
 */
export function useScrollLock(locked: boolean) {
  useEffect(() => {
    if (!locked) return;
    const targets = [
      document.querySelector<HTMLElement>('[data-scroll-root]'),
      document.body,
    ].filter((el): el is HTMLElement => !!el);

    const restore = targets.map((el) => {
      const prevOverflow = el.style.overflow;
      const prevPaddingRight = el.style.paddingRight;
      const gutter = el === document.body
        ? window.innerWidth - document.documentElement.clientWidth
        : el.offsetWidth - el.clientWidth;
      if (gutter > 0) {
        const current = parseFloat(getComputedStyle(el).paddingRight) || 0;
        el.style.paddingRight = `${current + gutter}px`;
      }
      el.style.overflow = 'hidden';
      return () => {
        el.style.overflow = prevOverflow;
        el.style.paddingRight = prevPaddingRight;
      };
    });

    return () => restore.forEach((fn) => fn());
  }, [locked]);
}
