// @vitest-environment jsdom
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { createTheme, ThemeProvider } from "@mui/material/styles";
import { act, renderHook } from "@testing-library/react";
import { theme } from "../theme";
import { useNarrowLayout } from "./useNarrowLayout";

afterEach(() => {
  vi.unstubAllGlobals();
});

function mediaQuery(
  query: string,
  initial: boolean,
  supportsEventListener = true,
) {
  let matches = initial;
  let notify: (() => void) | undefined;
  const listen = (listener: () => void) => {
    notify = listener;
  };
  const media = {
    get matches() {
      return matches;
    },
    media: query,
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
  const narrowQuery = theme.breakpoints.down("md").replace(/^@media\s*/, "");
  const query = mediaQuery(narrowQuery, false);
  const matchMedia = vi.fn(() => query.media as unknown as MediaQueryList);
  vi.stubGlobal("matchMedia", matchMedia);
  const { result, unmount } = renderHook(() => useNarrowLayout());
  expect(result.current).toBe(false);
  expect(matchMedia).toHaveBeenCalledWith(narrowQuery);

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
  const query = mediaQuery(
    theme.breakpoints.down("md").replace(/^@media\s*/, ""),
    false,
    false,
  );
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

it("derives the breakpoint from the active MUI theme", () => {
  const custom = createTheme({
    breakpoints: {
      values: { ...theme.breakpoints.values, md: 700 },
    },
  });
  const customQuery = custom.breakpoints.down("md").replace(/^@media\s*/, "");
  const query = mediaQuery(customQuery, true);
  const matchMedia = vi.fn(() => query.media as unknown as MediaQueryList);
  vi.stubGlobal("matchMedia", matchMedia);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ThemeProvider theme={custom}>{children}</ThemeProvider>
  );
  const { result, unmount } = renderHook(() => useNarrowLayout(), { wrapper });
  expect(result.current).toBe(true);
  expect(matchMedia).toHaveBeenCalledWith(customQuery);
  expect(customQuery).not.toBe(
    theme.breakpoints.down("md").replace(/^@media\s*/, ""),
  );
  unmount();
});
