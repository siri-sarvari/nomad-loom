// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  focusWithReveal,
  focusWithoutScroll,
  useViewportAnchor,
} from "./viewport";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function rect(top: number, height = 40) {
  return {
    top,
    bottom: top + height,
    left: 0,
    right: 100,
    width: 100,
    height,
    x: 0,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

function setScrollY(value: number) {
  Object.defineProperty(window, "scrollY", {
    configurable: true,
    writable: true,
    value,
  });
}

it("focuses an element without scrolling", () => {
  const element = document.createElement("button");
  const focus = vi.spyOn(element, "focus");
  focusWithoutScroll(element);
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  focusWithoutScroll(null);
});

it("reveals offscreen focus targets but leaves visible targets in place", () => {
  const element = document.createElement("div");
  const focus = vi.spyOn(element, "focus");
  const scrollIntoView = vi.fn();
  element.scrollIntoView = scrollIntoView;
  let box = rect(120);
  vi.spyOn(element, "getBoundingClientRect").mockImplementation(() => box);

  focusWithReveal(element);
  expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
  expect(scrollIntoView).not.toHaveBeenCalled();

  box = rect(-80);
  focusWithReveal(element);
  expect(scrollIntoView).toHaveBeenCalledWith({
    block: "start",
    inline: "nearest",
  });
  expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });

  scrollIntoView.mockClear();
  box = rect(0, 900);
  focusWithReveal(element, { requireFullyVisible: false });
  expect(scrollIntoView).not.toHaveBeenCalled();
  expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });

  focusWithReveal(element);
  expect(scrollIntoView).toHaveBeenCalledWith({
    block: "start",
    inline: "nearest",
  });
  focusWithReveal(null);
});

it("preserves an anchor's viewport position when layout shifts", () => {
  let top = 120;
  const element = {
    getBoundingClientRect: () => rect(top),
  } as HTMLElement;
  const scrollBy = vi.fn((_x: number, delta: number) => {
    top -= delta;
  });
  vi.stubGlobal("scrollBy", scrollBy);
  setScrollY(40);

  const { rerender } = renderHook(() => {
    const ref = useRef<HTMLElement | null>(element);
    useViewportAnchor(ref);
  });

  top = 160;
  rerender();
  expect(scrollBy).toHaveBeenCalledWith(0, 40);
  expect(top).toBe(120);

  setScrollY(80);
  top = 80;
  scrollBy.mockClear();
  rerender();
  expect(scrollBy).not.toHaveBeenCalled();
});

it("does not fight native scroll anchoring when scroll changes without moving the anchor", () => {
  const top = 120;
  const element = {
    getBoundingClientRect: () => rect(top),
  } as HTMLElement;
  const scrollBy = vi.fn();
  vi.stubGlobal("scrollBy", scrollBy);
  setScrollY(400);

  const { rerender } = renderHook(() => {
    const ref = useRef<HTMLElement | null>(element);
    useViewportAnchor(ref);
  });

  setScrollY(340);
  rerender();
  expect(scrollBy).not.toHaveBeenCalled();
});

it("leaves offscreen anchors alone when layout shifts", () => {
  let top = 900;
  const element = {
    getBoundingClientRect: () => rect(top),
  } as HTMLElement;
  const scrollBy = vi.fn();
  vi.stubGlobal("scrollBy", scrollBy);
  setScrollY(200);

  const { rerender } = renderHook(() => {
    const ref = useRef<HTMLElement | null>(element);
    useViewportAnchor(ref);
  });

  top = 980;
  rerender();
  expect(scrollBy).not.toHaveBeenCalled();
});

it("tracks user scroll before the next layout change", () => {
  let top = 120;
  const element = {
    getBoundingClientRect: () => rect(top),
  } as HTMLElement;
  const scrollBy = vi.fn((_x: number, delta: number) => {
    top -= delta;
  });
  vi.stubGlobal("scrollBy", scrollBy);
  setScrollY(40);

  const { rerender } = renderHook(() => {
    const ref = useRef<HTMLElement | null>(element);
    useViewportAnchor(ref);
  });

  setScrollY(200);
  top = -40;
  window.dispatchEvent(new Event("scroll"));
  rerender();
  expect(scrollBy).not.toHaveBeenCalled();

  top = 0;
  rerender();
  expect(scrollBy).toHaveBeenCalledWith(0, 40);
});
