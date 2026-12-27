// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter } from "react-router";
import { App } from "./App";
import { routes } from "./router";

const routers: Array<{ dispose(): void }> = [];

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }));
});

afterEach(() => {
  cleanup();
  for (const router of routers.splice(0)) router.dispose();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function renderRouter(initialEntry: string) {
  const router = createMemoryRouter(routes, { initialEntries: [initialEntry] });
  routers.push(router);
  render(<App router={router} />);
  return router;
}

function job(
  job_id: string,
  namespace = "dev",
  default_version = 2,
  version_count = 2,
  modify_index = 2,
) {
  return { job_id, namespace, default_version, version_count, modify_index };
}

function summary(versionNumber: number, is_default: boolean) {
  return {
    version: versionNumber,
    label: null,
    registered_at: "2026-12-18T14:30:00Z",
    is_default,
  };
}

function version(job_id: string, namespace = "dev", versionNumber = 2) {
  return {
    job_id,
    namespace,
    version: versionNumber,
    label: null,
    registered_at: "2026-12-18T14:30:00Z",
    is_default: true,
    dependencies: [],
  };
}

function errorResponse(message = "Registry unavailable.") {
  return Response.json({ code: "internal_error", message }, { status: 500 });
}

it("reads escaped route identities through the URL module, not router params", async () => {
  const rawId = "a%2Fb";
  const encodedId = encodeURIComponent(rawId);
  const requests: Array<{
    url: string;
    method: string | undefined;
    signal: AbortSignal | null | undefined;
  }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      requests.push({
        url: String(input),
        method: options?.method,
        signal: options?.signal,
      });
      if (url.pathname === `/v1/jobs/${encodedId}`)
        return Response.json(job(rawId));
      if (url.pathname === `/v1/jobs/${encodedId}/versions`)
        return Response.json([summary(2, true), summary(1, false)]);
      if (url.pathname === `/v1/jobs/${encodedId}/versions/2`)
        return Response.json(version(rawId));
      if (url.pathname === `/v1/jobs/${encodedId}/dependents`)
        return Response.json([]);
      return Response.json(
        { code: "job_not_found", message: "Job not found." },
        { status: 404 },
      );
    }),
  );
  const router = renderRouter("/ui/jobs/a%252Fb/versions/2?namespace=dev");
  await waitFor(() =>
    expect(router.state.loaderData.version).toMatchObject({
      resource: '["version","dev","a%2Fb",2]',
      selection: { page: "version", namespace: "dev", id: rawId, version: 2 },
      reads: {
        job: { resource: '["job","dev","a%2Fb"]', status: "ready" },
        versions: { status: "ready" },
        version: {
          resource: '["version","dev","a%2Fb",2]',
          status: "ready",
          value: version(rawId),
        },
      },
    }),
  );
  expect(screen.getByRole("heading", { level: 1, name: "a%2Fb" })).toBe(
    document.activeElement,
  );
  expect(
    screen.getByRole("link", { name: "Overview" }).getAttribute("href"),
  ).toBe("/ui/jobs/a%252Fb?namespace=dev");
  expect(
    screen.getByRole("link", { name: "Versions (2)" }).getAttribute("href"),
  ).toBe("/ui/jobs/a%252Fb/versions/2?namespace=dev");
  expect(screen.getByRole("heading", { name: /^Version v2/ })).toBeTruthy();
  expect(requests.every((request) => request.method === "GET")).toBe(true);
  expect(requests.some((request) => request.url.includes(encodedId))).toBe(
    true,
  );
  expect(requests.some((request) => request.url.includes("/source"))).toBe(
    false,
  );
  expect(
    requests.some((request) => request.url.startsWith("/v1/jobs/a%2Fb")),
  ).toBe(false);
});

it.each([
  ["overview", ""],
  ["version", "/versions/2"],
])(
  "reloads %s with exact escaped IDs distinct from router params",
  async (key, suffix) => {
    const send = vi.fn(async (input: string | URL | Request) => {
      const path = new URL(String(input), "http://localhost").pathname;
      const id = decodeURIComponent(path.split("/")[3]);
      if (path.endsWith("/versions")) return Response.json([summary(2, true)]);
      if (path.endsWith("/versions/2")) return Response.json(version(id));
      return Response.json(job(id));
    });
    vi.stubGlobal("fetch", send);
    const url = (id: string) =>
      "/ui/jobs/" + encodeURIComponent(id) + suffix + "?namespace=dev";
    const snapshot = (id: string) => ({
      selection: { id },
      reads: {
        job: { status: "ready", value: { job_id: id } },
        version: { status: "ready", value: { job_id: id, version: 2 } },
      },
    });
    const router = renderRouter(url("catalog.api"));
    await waitFor(() =>
      expect(router.state.loaderData[key]).toMatchObject(
        snapshot("catalog.api"),
      ),
    );
    send.mockClear();
    await act(async () => {
      await router.navigate(url("catalog%2Eapi"));
    });
    expect(router.state.loaderData[key]).toMatchObject(
      snapshot("catalog%2Eapi"),
    );
    expect(send.mock.calls.map(([input]) => String(input))).toContain(
      "/v1/jobs/catalog%252Eapi?namespace=dev",
    );
  },
);

it("keeps local search navigation local and revalidates when the resource changes", async () => {
  const send = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/v1/namespaces")
      return Response.json(["default", "dev"]);
    if (url.pathname === "/v1/jobs") {
      const namespace = url.searchParams.get("namespace") ?? "";
      return Response.json([job("catalog-api", namespace)]);
    }
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", send);
  const router = renderRouter("/ui/jobs?namespace=dev");
  await waitFor(() =>
    expect(router.state.loaderData.jobs).toMatchObject({
      resource: '["jobs","dev"]',
      selection: { page: "jobs", namespace: "dev" },
      reads: { jobs: { status: "ready" } },
    }),
  );
  const requestsBefore = send.mock.calls.length;
  await act(async () => {
    await router.navigate("/ui/jobs?namespace=dev&q=cat", { replace: true });
  });
  expect(router.state.location.search).toBe("?namespace=dev&q=cat");
  expect(send).toHaveBeenCalledTimes(requestsBefore);
  expect(router.state.loaderData.jobs).toMatchObject({
    selection: { page: "jobs", namespace: "dev" },
  });
  expect(router.state.loaderData.jobs).not.toHaveProperty("selection.q");
  expect(
    (
      await screen.findByRole<HTMLInputElement>("searchbox", {
        name: "Search jobs",
      })
    ).value,
  ).toBe("cat");

  await act(async () => {
    await router.navigate("/ui/jobs?namespace=default");
  });
  await waitFor(() =>
    expect(router.state.loaderData.jobs).toMatchObject({
      resource: '["jobs","default"]',
      selection: { page: "jobs", namespace: "default" },
      reads: { jobs: { status: "ready" } },
    }),
  );
  expect(send.mock.calls.map(([input]) => String(input))).toContainEqual(
    "/v1/jobs?namespace=default",
  );
});

it("retries independent failures while preserving the previous snapshot during refresh", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/v1/namespaces")
        return errorResponse("Namespaces down.");
      if (url.pathname === "/v1/jobs")
        return Response.json([job("catalog-api", "dev", 1, 1, 1)]);
      return new Response("not found", { status: 404 });
    }),
  );
  const router = renderRouter("/ui/jobs?namespace=dev");
  await waitFor(() =>
    expect(router.state.loaderData.jobs).toMatchObject({
      resource: '["jobs","dev"]',
      reads: {
        namespaces: { status: "failed", message: "Namespaces down." },
        jobs: { status: "ready", value: [job("catalog-api", "dev", 1, 1, 1)] },
      },
    }),
  );
  expect(screen.getByRole("heading", { level: 1, name: "Jobs" })).toBeTruthy();
  const previous = router.state.loaderData.jobs;

  let resolveNamespaces!: (response: Response) => void;
  let resolveJobs!: (response: Response) => void;
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string | URL | Request) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/v1/namespaces")
        return new Promise<Response>((resolve) => {
          resolveNamespaces = resolve;
        });
      if (url.pathname === "/v1/jobs")
        return new Promise<Response>((resolve) => {
          resolveJobs = resolve;
        });
      return Promise.resolve(new Response("not found", { status: 404 }));
    }),
  );
  const refresh = router.revalidate();
  await waitFor(() => expect(router.state.revalidation).toBe("loading"));
  expect(router.state.loaderData.jobs).toBe(previous);
  resolveNamespaces(Response.json(["default", "dev"]));
  resolveJobs(Response.json([job("catalog-api", "dev", 3, 3, 3)]));
  await act(async () => {
    await refresh;
  });
  await waitFor(() =>
    expect(router.state.loaderData.jobs).toMatchObject({
      resource: '["jobs","dev"]',
      reads: {
        namespaces: { status: "ready", value: ["default", "dev"] },
        jobs: { status: "ready", value: [job("catalog-api", "dev", 3, 3, 3)] },
      },
    }),
  );
});

it("discards superseded responses even when returning to the same URL", async () => {
  const pending: Array<{
    namespace: string;
    signal: AbortSignal | null | undefined;
    resolve: (response: Response) => void;
  }> = [];
  let deferJobs = false;
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/v1/namespaces")
        return Promise.resolve(Response.json(["default", "dev", "other"]));
      if (url.pathname === "/v1/jobs") {
        const namespace = url.searchParams.get("namespace") ?? "";
        if (!deferJobs) return Promise.resolve(Response.json([]));
        return new Promise<Response>((resolve) => {
          pending.push({ namespace, signal: options?.signal, resolve });
        });
      }
      return Promise.resolve(new Response("not found", { status: 404 }));
    }),
  );
  const router = renderRouter("/ui/jobs?namespace=default");
  await waitFor(() =>
    expect(router.state.loaderData.jobs).toMatchObject({
      resource: '["jobs","default"]',
      reads: { jobs: { status: "ready" } },
    }),
  );

  deferJobs = true;
  const firstDev = router.navigate("/ui/jobs?namespace=dev");
  await waitFor(() => expect(pending).toHaveLength(1));
  const other = router.navigate("/ui/jobs?namespace=other");
  await waitFor(() => expect(pending).toHaveLength(2));
  const secondDev = router.navigate("/ui/jobs?namespace=dev");
  await waitFor(() => expect(pending).toHaveLength(3));
  expect(pending.map((request) => request.namespace)).toEqual([
    "dev",
    "other",
    "dev",
  ]);
  expect(pending[0].signal?.aborted).toBe(true);
  expect(pending[1].signal?.aborted).toBe(true);
  expect(pending[2].signal?.aborted).toBe(false);

  pending[2].resolve(Response.json([job("current", "dev")]));
  await act(async () => {
    await secondDev;
  });
  await waitFor(() =>
    expect(router.state.loaderData.jobs).toMatchObject({
      resource: '["jobs","dev"]',
      reads: { jobs: { status: "ready", value: [job("current", "dev")] } },
    }),
  );

  pending[0].resolve(Response.json([job("stale", "dev")]));
  pending[1].resolve(Response.json([job("other", "other")]));
  await Promise.allSettled([firstDev, other]);
  await waitFor(() =>
    expect(router.state.loaderData.jobs).toMatchObject({
      resource: '["jobs","dev"]',
      reads: { jobs: { status: "ready", value: [job("current", "dev")] } },
    }),
  );
  expect(router.state.location.search).toBe("?namespace=dev");
});

it.each(["/", "/ui"])(
  "replaces history when redirecting %s and does not read metadata itself",
  async (entry) => {
    const send = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/v1/namespaces") return Response.json([]);
      return Response.json([]);
    });
    vi.stubGlobal("fetch", send);
    const router = createMemoryRouter(routes, {
      initialEntries: ["/ui/register", entry],
      initialIndex: 1,
    });
    routers.push(router);
    render(<App router={router} />);
    await waitFor(() =>
      expect(
        router.state.location.pathname + router.state.location.search,
      ).toBe("/ui/jobs?namespace=default"),
    );
    expect(router.state.historyAction).toBe("REPLACE");
    expect(await screen.findByRole("heading", { level: 1, name: "Jobs" })).toBe(
      document.activeElement,
    );
    expect(send.mock.calls.map(([input]) => String(input))).toEqual([
      "/v1/namespaces",
      "/v1/jobs?namespace=default",
    ]);

    await act(async () => {
      await router.navigate(-1);
    });
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/ui/register"),
    );
    expect(
      await screen.findByRole("heading", { level: 1, name: "Register job" }),
    ).toBe(document.activeElement);
    expect(send).toHaveBeenCalledTimes(2);
  },
);
