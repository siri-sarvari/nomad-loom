import { expect, it, vi } from "vitest";
import { ReadSuperseded, readResource, resourceKey } from "./reads";

it("tags ready reads with their resource identity", async () => {
  const signal = new AbortController().signal;
  const load = vi.fn(async (received?: AbortSignal) => {
    expect(received).toBe(signal);
    return ["catalog-api"];
  });
  await expect(
    readResource(resourceKey("jobs", "dev"), signal, load),
  ).resolves.toEqual({
    resource: '["jobs","dev"]',
    status: "ready",
    value: ["catalog-api"],
  });
  expect(load).toHaveBeenCalledTimes(1);
});

it("isolates failed reads with their resource identity and error cause", async () => {
  const failure = new Error("Registry unavailable.");
  await expect(
    readResource(resourceKey("jobs", "dev"), undefined, async () => {
      throw failure;
    }),
  ).resolves.toEqual({
    resource: '["jobs","dev"]',
    status: "failed",
    message: "Registry unavailable.",
    error: failure,
  });
  await expect(
    readResource("namespaces", undefined, async () => {
      throw "unexpected";
    }),
  ).resolves.toEqual({
    resource: "namespaces",
    status: "failed",
    message: "Registry request failed.",
    error: "unexpected",
  });
});

it("rejects before loading when the read is already superseded", async () => {
  const controller = new AbortController();
  controller.abort();
  const load = vi.fn(async () => ["dev"]);
  await expect(
    readResource("namespaces", controller.signal, load),
  ).rejects.toBeInstanceOf(ReadSuperseded);
  expect(load).not.toHaveBeenCalled();
});

it("discards a response that arrives after cancellation", async () => {
  const controller = new AbortController();
  let resolve!: (value: string[]) => void;
  const pending = readResource(
    "namespaces",
    controller.signal,
    () =>
      new Promise<string[]>((done) => {
        resolve = done;
      }),
  );
  controller.abort();
  resolve(["dev"]);
  await expect(pending).rejects.toBeInstanceOf(ReadSuperseded);
});
