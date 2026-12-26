import { useLayoutEffect, useRef, type RefObject } from "react";

function fullyVisible(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  return (
    rect.top >= 0 &&
    rect.left >= 0 &&
    rect.bottom <= window.innerHeight &&
    rect.right <= window.innerWidth
  );
}

function intersectsViewport(rect: DOMRect) {
  return (
    rect.bottom > 0 &&
    rect.top < window.innerHeight &&
    rect.right > 0 &&
    rect.left < window.innerWidth
  );
}

export function focusWithoutScroll(element: HTMLElement | null | undefined) {
  element?.focus({ preventScroll: true });
}

/**
 * Moves focus to a validation summary, notice or step region. Already-visible
 * targets stay put; offscreen targets scroll into view so focus remains visible.
 */
export function focusWithReveal(element: HTMLElement | null | undefined) {
  if (!element) return;
  if (fullyVisible(element)) {
    element.focus({ preventScroll: true });
    return;
  }
  element.scrollIntoView({ block: "start", inline: "nearest" });
  element.focus({ preventScroll: true });
}

/**
 * Keeps a visible anchor element at the same viewport position when surrounding
 * content changes height across renders. User scrolling and native scroll
 * anchoring win over the adjustment, and offscreen anchors are left alone.
 */
export function useViewportAnchor<T extends HTMLElement>(
  ref: RefObject<T | null>,
) {
  const previous = useRef<{ top: number; scrollY: number } | null>(null);

  useLayoutEffect(() => {
    const recordScroll = () => {
      const element = ref.current;
      previous.current = element
        ? { top: element.getBoundingClientRect().top, scrollY: window.scrollY }
        : null;
    };
    window.addEventListener("scroll", recordScroll, { passive: true });
    return () => window.removeEventListener("scroll", recordScroll);
  }, [ref]);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      previous.current = null;
      return;
    }
    const rect = element.getBoundingClientRect();
    const scrollY = window.scrollY;
    const anchor = previous.current;
    if (anchor) {
      const scrollDelta = scrollY - anchor.scrollY;
      const topDelta = rect.top - anchor.top;
      // A scroll change came from the user or native scroll anchoring. Only
      // compensate layout shifts that left the scroll position untouched.
      if (
        intersectsViewport(rect) &&
        Math.abs(scrollDelta) <= 0.5 &&
        Math.abs(topDelta) > 0.5
      ) {
        window.scrollBy(0, topDelta);
      }
    }
    const updated = element.getBoundingClientRect();
    previous.current = { top: updated.top, scrollY: window.scrollY };
  });
}
