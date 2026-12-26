// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { focusWithoutScroll, useViewportAnchor } from "./viewport";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("focuses an element without scrolling", () => {
  const element = document.createElement("button");
  const focus = vi.spyOn(element, "focus");
  focusWithoutScroll(element);
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  focusWithoutScroll(null);
});

it("preserves an anchor's viewport position when layout shifts", () => {
  let top = 120;
  const element = {
    getBoundingClientRect: () => ({ top }) as DOMRect,
  } as HTMLElement;
  const scrollBy = vi.fn((_x: number, delta: number) => {
    top -= delta;
  });
  vi.stubGlobal("scrollBy", scrollBy);
  Object.defineProperty(window, "scrollY", {
    configurable: true,
    writable: true,
    value: 40,
  });

  const { rerender } = renderHook(() => {
    const ref = useRef<HTMLElement | null>(element);
    useViewportAnchor(ref);
  });

  top = 160;
  rerender();
  expect(scrollBy).toHaveBeenCalledWith(0, 40);
  expect(top).toBe(120);

  window.scrollY = 80;
  top = 80;
  scrollBy.mockClear();
  rerender();
  expect(scrollBy).not.toHaveBeenCalled();
});
