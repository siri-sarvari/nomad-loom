import { useLayoutEffect, useRef, type RefObject } from "react";

export function focusWithoutScroll(element: HTMLElement | null | undefined) {
  element?.focus({ preventScroll: true });
}

/**
 * Keeps an anchor element at the same viewport position when surrounding
 * content changes height across renders, without fighting user scrolling.
 */
export function useViewportAnchor<T extends HTMLElement>(
  ref: RefObject<T | null>,
) {
  const previous = useRef<{ top: number; scrollY: number } | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      previous.current = null;
      return;
    }
    const top = element.getBoundingClientRect().top;
    const scrollY = window.scrollY;
    const anchor = previous.current;
    if (anchor) {
      const shift = top - anchor.top + (scrollY - anchor.scrollY);
      if (Math.abs(shift) > 0.5) window.scrollBy(0, shift);
    }
    previous.current = {
      top: element.getBoundingClientRect().top,
      scrollY: window.scrollY,
    };
  });
}
