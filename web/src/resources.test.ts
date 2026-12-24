import { afterEach, expect, it, vi } from "vitest";
import { ReadSuperseded } from "./reads";
import {
  invalidateDependentsResources,
  readDependentsResource,
} from "./resources";

afterEach(() => {
  invalidateDependentsResources();
  vi.unstubAllGlobals();
});

const target = { namespace: "dev", id: "catalog" };

function dependents(version: number) {
  return [{ job_id: "worker", version, required_version: 1 }];
}

it("reuses ready dependent snapshots until refreshed or invalidated", async () => {
  let calls = 0;
  const send = vi.fn(async () => {
    calls += 1;
    return Response.json(dependents(calls));
  });
  vi.stubGlobal("fetch", send);

  const first = await readDependentsResource(target);
  const second = await readDependentsResource(target);
  expect(send).toHaveBeenCalledTimes(1);
  expect(second).toBe(first);
  expect(first).toMatchObject({ status: "ready", value: dependents(1) });

  const fresh = await readDependentsResource(target, undefined, {
    fresh: true,
  });
  expect(send).toHaveBeenCalledTimes(2);
  expect(fresh).toMatchObject({ status: "ready", value: dependents(2) });
  await readDependentsResource(target);
  expect(send).toHaveBeenCalledTimes(2);

  invalidateDependentsResources();
  const afterInvalidation = await readDependentsResource(target);
  expect(send).toHaveBeenCalledTimes(3);
  expect(afterInvalidation).toMatchObject({
    status: "ready",
    value: dependents(3),
  });
});

it("does not cache failed reads or keep stale data after a failed refresh", async () => {
  let calls = 0;
  const send = vi.fn(async () => {
    calls += 1;
    if (calls === 1)
      return Response.json(
        { code: "internal_error", message: "References unavailable." },
        { status: 500 },
      );
    if (calls === 3)
      return Response.json(
        { code: "internal_error", message: "Refresh failed." },
        { status: 500 },
      );
    return Response.json(dependents(calls));
  });
  vi.stubGlobal("fetch", send);

  const failed = await readDependentsResource(target);
  expect(failed).toMatchObject({
    status: "failed",
    message: "References unavailable.",
  });
  const recovered = await readDependentsResource(target);
  expect(send).toHaveBeenCalledTimes(2);
  expect(recovered).toMatchObject({ status: "ready", value: dependents(2) });

  const refreshFailed = await readDependentsResource(target, undefined, {
    fresh: true,
  });
  expect(refreshFailed).toMatchObject({
    status: "failed",
    message: "Refresh failed.",
  });
  const retried = await readDependentsResource(target);
  expect(send).toHaveBeenCalledTimes(4);
  expect(retried).toMatchObject({ status: "ready", value: dependents(4) });
});

it("does not cache superseded dependent reads", async () => {
  let calls = 0;
  let seenSignal: AbortSignal | undefined;
  const send = vi.fn((_input: string | URL | Request, init?: RequestInit) => {
    calls += 1;
    if (calls === 1) {
      seenSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new Error("aborted")),
        );
      });
    }
    return Promise.resolve(Response.json(dependents(calls)));
  });
  vi.stubGlobal("fetch", send);
  const controller = new AbortController();
  const pending = readDependentsResource(target, controller.signal);
  expect(seenSignal?.aborted).toBe(false);
  controller.abort();
  await expect(pending).rejects.toBeInstanceOf(ReadSuperseded);
  expect((await readDependentsResource(target)).status).toBe("ready");
  expect(send).toHaveBeenCalledTimes(2);
});

it("does not let a late response overwrite the newer active snapshot", async () => {
  const pending = new Map<string, (response: Response) => void>();
  let calls = 0;
  const send = vi.fn((input: string | URL | Request) => {
    calls += 1;
    const url = new URL(String(input), "http://localhost");
    const match = /^\/v1\/jobs\/([^/]+)\/dependents$/.exec(url.pathname);
    if (!match) throw new Error("unexpected request");
    const id = decodeURIComponent(match[1]);
    if (calls > 2) return Promise.resolve(Response.json(dependents(3)));
    return new Promise<Response>((resolve) => {
      pending.set(id, resolve);
    });
  });
  vi.stubGlobal("fetch", send);

  const first = readDependentsResource({ namespace: "dev", id: "first" });
  const second = readDependentsResource({ namespace: "dev", id: "second" });
  const release = (id: string, version: number) => {
    const resolve = pending.get(id);
    if (!resolve) throw new Error("missing request");
    pending.delete(id);
    resolve(Response.json(dependents(version)));
  };
  release("second", 2);
  expect(await second).toMatchObject({
    status: "ready",
    value: dependents(2),
  });
  release("first", 1);
  expect(await first).toMatchObject({
    status: "ready",
    value: dependents(1),
  });
  expect(send).toHaveBeenCalledTimes(2);
  await expect(
    readDependentsResource({ namespace: "dev", id: "second" }),
  ).resolves.toMatchObject({ status: "ready", value: dependents(2) });
  expect(send).toHaveBeenCalledTimes(2);
  await readDependentsResource({ namespace: "dev", id: "first" });
  expect(send).toHaveBeenCalledTimes(3);
});
