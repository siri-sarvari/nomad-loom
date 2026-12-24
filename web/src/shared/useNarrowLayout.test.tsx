// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useNarrowLayout } from "./useNarrowLayout";

afterEach(() => {
  vi.unstubAllGlobals();
});

function mediaQuery(initial: boolean, supportsEventListener = true) {
  let matches = initial;
  let notify: (() => void) | undefined;
  const listen = (listener: () => void) => {
    notify = listener;
  };
  const media = {
    get matches() {
      return matches;
    },
    media: "(max-width: 899.95px)",
    onchange: null,
    addEventListener: supportsEventListener
      ? vi.fn((_: string, listener: () => void) => listen(listener))
      : undefined,
    removeEventListener: supportsEventListener ? vi.fn() : undefined,
    addListener: supportsEventListener ? vi.fn() : vi.fn(listen),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  };
  return {
    media,
    set: (value: boolean) => {
      matches = value;
    },
    change: () => notify?.(),
  };
}

it("tracks narrow layout changes through the media query listener", () => {
  const query = mediaQuery(false);
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => query.media as unknown as MediaQueryList),
  );
  const { result, unmount } = renderHook(() => useNarrowLayout());
  expect(result.current).toBe(false);

  query.set(true);
  act(() => query.change());
  expect(result.current).toBe(true);

  unmount();
  expect(query.media.removeEventListener).toHaveBeenCalledWith(
    "change",
    expect.any(Function),
  );
});

it("supports media queries with only the legacy listener API", () => {
  const query = mediaQuery(false, false);
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => query.media as unknown as MediaQueryList),
  );
  const { result, unmount } = renderHook(() => useNarrowLayout());
  expect(result.current).toBe(false);

  query.set(true);
  act(() => query.change());
  expect(result.current).toBe(true);

  unmount();
  expect(query.media.removeListener).toHaveBeenCalledWith(expect.any(Function));
});
