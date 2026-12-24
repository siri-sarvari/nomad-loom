// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { Read } from "./reads";
import { useScopedRead } from "./scopedReads";

const failed = (resource: string, message = "Unavailable."): Read<string[]> => {
  const error = new Error(message);
  return { resource, status: "failed", message, error };
};

it("retries only the scoped read and preserves an unaffected result", async () => {
  let resolve!: (read: Read<string[]>) => void;
  const load = vi.fn((signal?: AbortSignal) => {
    void signal;
    return new Promise<Read<string[]>>((done) => (resolve = done));
  });
  const base = failed("namespaces");
  const { result } = renderHook(() => useScopedRead(base, load));
  expect(result.current.read).toBe(base);
  expect(result.current.pending).toBe(false);

  act(() => result.current.retry());
  expect(result.current.pending).toBe(true);
  expect(load).toHaveBeenCalledTimes(1);
  expect(load.mock.calls[0][0]).toBeInstanceOf(AbortSignal);

  const next: Read<string[]> = {
    resource: "namespaces",
    status: "ready",
    value: ["default", "dev"],
  };
  await act(async () => resolve(next));
  await waitFor(() => expect(result.current.pending).toBe(false));
  expect(result.current.read).toBe(next);
});

it("keeps previous ready data visible while refreshing the same resource", async () => {
  let resolve!: (read: Read<string[]>) => void;
  const load = vi.fn((signal?: AbortSignal) => {
    void signal;
    return new Promise<Read<string[]>>((done) => (resolve = done));
  });
  const base: Read<string[]> = {
    resource: "namespaces",
    status: "ready",
    value: ["default"],
  };
  const { result } = renderHook(() => useScopedRead(base, load));
  act(() => result.current.retry());
  expect(result.current.pending).toBe(true);
  expect(result.current.read).toEqual(base);

  const next: Read<string[]> = {
    resource: "namespaces",
    status: "ready",
    value: ["default", "dev"],
  };
  await act(async () => resolve(next));
  expect(result.current.pending).toBe(false);
  expect(result.current.read).toEqual(next);
});

it("keeps structured failures and aborts superseded retries", async () => {
  const error = new Error("Registry unavailable.");
  const returned: Read<string[]> = {
    resource: "jobs",
    status: "failed",
    message: error.message,
    error,
  };
  const load = vi.fn(async (signal?: AbortSignal): Promise<Read<string[]>> => {
    void signal;
    return returned;
  });
  const base = failed("jobs");
  const { result, rerender } = renderHook(
    ({ read }) => useScopedRead(read, load),
    { initialProps: { read: base } },
  );
  await act(async () => result.current.retry());
  await waitFor(() => expect(result.current.pending).toBe(false));
  expect(result.current.read).toBe(returned);

  let resolveFirst!: (read: Read<string[]>) => void;
  let signals: Array<AbortSignal | undefined> = [];
  load.mockImplementation((signal?: AbortSignal) => {
    signals = [...signals, signal];
    return new Promise<Read<string[]>>((done) => (resolveFirst = done));
  });
  act(() => result.current.retry());
  expect(signals[0]?.aborted).toBe(false);
  const replacement: Read<string[]> = {
    resource: "jobs",
    status: "ready",
    value: ["fresh"],
  };
  rerender({ read: replacement });
  expect(signals[0]?.aborted).toBe(true);
  expect(result.current.pending).toBe(false);
  expect(result.current.read).toBe(replacement);

  await act(async () => {
    resolveFirst({ resource: "jobs", status: "ready", value: ["stale"] });
  });
  expect(result.current.read).toBe(replacement);
});

it("turns a rejected retry into a typed failure with its cause", async () => {
  const error = new Error("Network down.");
  const load = vi.fn(async (): Promise<Read<string[]>> => {
    throw error;
  });
  const base = failed("jobs");
  const { result } = renderHook(() => useScopedRead(base, load));
  await act(async () => result.current.retry());
  await waitFor(() => expect(result.current.pending).toBe(false));
  expect(result.current.read).toEqual({
    resource: "jobs",
    status: "failed",
    message: "Network down.",
    error,
  });
});

it("discards a retry result for a different resource", async () => {
  const load = vi.fn(async (): Promise<Read<string[]>> => ({
    resource: "namespaces",
    status: "ready",
    value: ["wrong"],
  }));
  const base = failed("jobs");
  const { result } = renderHook(() => useScopedRead(base, load));
  await act(async () => result.current.retry());
  await waitFor(() => expect(result.current.pending).toBe(false));
  expect(result.current.read).toMatchObject({
    resource: "jobs",
    status: "failed",
    message: "Registry read did not match the requested resource.",
    error: expect.any(Error),
  });
});
