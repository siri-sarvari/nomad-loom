// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { AutoDismissNotice } from "./AutoDismissNotice";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("dismisses after five seconds and supports manual close", () => {
  vi.useFakeTimers();
  const onClose = vi.fn();
  render(
    <AutoDismissNotice onClose={onClose}>
      Registered version.
    </AutoDismissNotice>,
  );
  const notice = screen.getByRole("status");
  expect(notice.textContent).toContain("Registered version.");
  act(() => vi.advanceTimersByTime(4999));
  expect(onClose).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(onClose).toHaveBeenCalledTimes(1);

  cleanup();
  const close = vi.fn();
  render(
    <AutoDismissNotice onClose={close}>Registered version.</AutoDismissNotice>,
  );
  fireEvent.click(screen.getByRole("button", { name: /close/i }));
  expect(close).toHaveBeenCalledTimes(1);
});

it("resumes only after hover and focus both end", () => {
  vi.useFakeTimers();
  const onClose = vi.fn();
  render(
    <AutoDismissNotice onClose={onClose}>
      Registered version.
    </AutoDismissNotice>,
  );
  const notice = screen.getByRole("status");
  act(() => vi.advanceTimersByTime(1000));
  fireEvent.mouseEnter(notice);
  act(() => vi.advanceTimersByTime(10_000));
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.mouseLeave(notice);
  act(() => vi.advanceTimersByTime(2000));
  fireEvent.focusIn(notice);
  act(() => vi.advanceTimersByTime(10_000));
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.focusOut(notice, { relatedTarget: document.body });
  act(() => vi.advanceTimersByTime(1999));
  expect(onClose).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("stays paused when the pointer leaves while the notice still has focus", () => {
  vi.useFakeTimers();
  const onClose = vi.fn();
  render(
    <AutoDismissNotice onClose={onClose}>
      Registered version.
    </AutoDismissNotice>,
  );
  const notice = screen.getByRole("status");
  act(() => vi.advanceTimersByTime(1000));
  fireEvent.mouseEnter(notice);
  fireEvent.focusIn(notice);
  fireEvent.mouseLeave(notice);
  act(() => vi.advanceTimersByTime(10_000));
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.focusOut(notice, { relatedTarget: document.body });
  act(() => vi.advanceTimersByTime(3999));
  expect(onClose).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("stays paused when focus leaves while the pointer still hovers", () => {
  vi.useFakeTimers();
  const onClose = vi.fn();
  render(
    <AutoDismissNotice onClose={onClose}>
      Registered version.
    </AutoDismissNotice>,
  );
  const notice = screen.getByRole("status");
  act(() => vi.advanceTimersByTime(1000));
  fireEvent.focusIn(notice);
  fireEvent.mouseEnter(notice);
  fireEvent.focusOut(notice, { relatedTarget: document.body });
  act(() => vi.advanceTimersByTime(10_000));
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.mouseLeave(notice);
  act(() => vi.advanceTimersByTime(3999));
  expect(onClose).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(onClose).toHaveBeenCalledTimes(1);
});
