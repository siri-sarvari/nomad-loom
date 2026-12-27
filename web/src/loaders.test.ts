import type {
  LoaderFunctionArgs,
  ShouldRevalidateFunctionArgs,
} from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { RegistryError } from "./api";
import {
  jobsLoader,
  overviewLoader,
  shouldRevalidateMetadata,
  versionLoader,
} from "./loaders";
import { ReadSuperseded } from "./reads";
import { invalidateDependentsResources } from "./resources";

afterEach(() => {
  invalidateDependentsResources();
  vi.unstubAllGlobals();
});

function request(path: string, signal?: AbortSignal) {
  return new Request(
    "http://localhost" + path,
    signal ? { signal } : undefined,
  );
}

function args(
  path: string,
  params: Record<string, string> = {},
  signal?: AbortSignal,
) {
  return {
    request: request(path, signal),
    params,
    context: {},
  } as LoaderFunctionArgs;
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

function version(
  job_id: string,
  namespace = "dev",
  versionNumber = 2,
  is_default = true,
  dependencies: Array<{ job_id: string; version: number }> = [],
) {
  return {
    job_id,
    namespace,
    version: versionNumber,
    label: null,
    registered_at: "2026-12-18T14:30:00Z",
    is_default,
    dependencies,
  };
}

function summary(versionNumber: number, is_default: boolean) {
  return {
    version: versionNumber,
    label: null,
    registered_at: "2026-12-18T14:30:00Z",
    is_default,
  };
}

function errorResponse(message = "Registry unavailable.") {
  return Response.json({ code: "internal_error", message }, { status: 500 });
}

function urls(fetch: ReturnType<typeof vi.fn>) {
  return fetch.mock.calls.map(([input]) => String(input));
}

it("loads namespace discovery and jobs for the parsed namespace", async () => {
  const send = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/v1/namespaces") return Response.json(["dev"]);
    if (url.pathname === "/v1/jobs") return Response.json([job("catalog-api")]);
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", send);
  const result = await jobsLoader(args("/ui/jobs?namespace=dev&q=cat"));
  expect(result).toMatchObject({
    resource: '["jobs","dev"]',
    selection: { page: "jobs", namespace: "dev" },
    reads: {
      namespaces: {
        resource: '["namespaces"]',
        status: "ready",
        value: ["dev"],
      },
      jobs: {
        resource: '["jobs","dev"]',
        status: "ready",
        value: [job("catalog-api")],
      },
    },
  });
  expect(urls(send)).toEqual(["/v1/namespaces", "/v1/jobs?namespace=dev"]);
});

it("reports independent jobs route failures without failing the route", async () => {
  const send = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/v1/namespaces")
      return errorResponse("No discovery.");
    if (url.pathname === "/v1/jobs") return Response.json([job("catalog-api")]);
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", send);
  const result = await jobsLoader(args("/ui/jobs?namespace=dev"));
  expect(result).toMatchObject({
    resource: '["jobs","dev"]',
    reads: {
      namespaces: {
        status: "failed",
        message: "No discovery.",
      },
      jobs: { status: "ready", value: [job("catalog-api")] },
    },
  });
});

it("reads the exact default version after job metadata on overview", async () => {
  const rawId = "a%2Fb";
  const encodedId = encodeURIComponent(rawId);
  const send = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === `/v1/jobs/${encodedId}`)
      return Response.json(job(rawId, "dev", 2));
    if (url.pathname === `/v1/jobs/${encodedId}/versions`)
      return Response.json([summary(2, true), summary(1, false)]);
    if (url.pathname === `/v1/jobs/${encodedId}/versions/2`)
      return Response.json(version(rawId, "dev", 2));
    if (url.pathname === `/v1/jobs/${encodedId}/dependents`)
      return Response.json([
        { job_id: "worker", version: 3, required_version: 2 },
      ]);
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", send);
  const result = await overviewLoader(
    args("/ui/jobs/a%252Fb?namespace=dev", { id: "catalog.api" }),
  );
  expect(result).toMatchObject({
    resource: '["overview","dev","a%2Fb"]',
    selection: { page: "overview", namespace: "dev", id: rawId },
    reads: {
      job: {
        resource: '["job","dev","a%2Fb"]',
        status: "ready",
        value: job(rawId, "dev", 2),
      },
      versions: {
        resource: '["versions","dev","a%2Fb"]',
        status: "ready",
        value: [summary(2, true), summary(1, false)],
      },
      version: {
        resource: '["version","dev","a%2Fb",2]',
        status: "ready",
        value: version(rawId, "dev", 2),
      },
      dependents: {
        resource: '["dependents","dev","a%2Fb"]',
        status: "ready",
        value: [{ job_id: "worker", version: 3, required_version: 2 }],
      },
    },
  });
  expect(urls(send)).toEqual([
    `/v1/jobs/${encodedId}?namespace=dev`,
    `/v1/jobs/${encodedId}/versions?namespace=dev`,
    `/v1/jobs/${encodedId}/versions/2?namespace=dev`,
    `/v1/jobs/${encodedId}/dependents?namespace=dev`,
  ]);
});

it("keeps overview job and version failures independent", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/v1/jobs/missing") return errorResponse("Absent.");
      return new Response("not found", { status: 404 });
    }),
  );
  const missing = await overviewLoader(args("/ui/jobs/missing?namespace=dev"));
  expect(missing).toMatchObject({
    reads: {
      job: { status: "failed", message: "Absent." },
      versions: null,
      version: null,
      dependents: null,
    },
  });

  const send = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/v1/jobs/catalog")
      return Response.json(job("catalog"));
    if (url.pathname === "/v1/jobs/catalog/versions")
      return Response.json([summary(2, true)]);
    if (url.pathname === "/v1/jobs/catalog/versions/2")
      return errorResponse("Version read failed.");
    if (url.pathname === "/v1/jobs/catalog/dependents")
      return Response.json([]);
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", send);
  const failedVersion = await overviewLoader(
    args("/ui/jobs/catalog?namespace=dev"),
  );
  expect(failedVersion).toMatchObject({
    reads: {
      job: { status: "ready", value: job("catalog") },
      versions: { status: "ready", value: [summary(2, true)] },
      version: { status: "failed", message: "Version read failed." },
      dependents: { status: "ready", value: [] },
    },
  });
  expect(urls(send)).toHaveLength(4);
});

it("preserves structured registry errors for failed reads", async () => {
  const send = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/v1/jobs/missing")
      return Response.json(
        { code: "job_not_found", message: "Job not found." },
        { status: 404 },
      );
    if (url.pathname === "/v1/jobs/catalog")
      return Response.json(job("catalog"));
    if (url.pathname === "/v1/jobs/catalog/versions")
      return Response.json([summary(2, true)]);
    if (url.pathname === "/v1/jobs/catalog/versions/9")
      return Response.json(
        { code: "version_not_found", message: "Version not found." },
        { status: 404 },
      );
    if (url.pathname === "/v1/jobs/broken") return Response.json({});
    if (url.pathname === "/v1/jobs/busy") return errorResponse("Busy.");
    if (url.pathname === "/v1/jobs/down") throw new TypeError("offline");
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", send);

  const missing = await overviewLoader(args("/ui/jobs/missing?namespace=dev"));
  const jobRead = missing.reads?.job;
  expect(jobRead).toMatchObject({
    status: "failed",
    message: "Job not found.",
  });
  if (jobRead?.status === "failed") {
    expect(jobRead.error).toBeInstanceOf(RegistryError);
    expect(jobRead.error).toMatchObject({
      status: 404,
      code: "job_not_found",
      outcome: "failed",
    });
  }

  const versionMissing = await versionLoader(
    args("/ui/jobs/catalog/versions/9?namespace=dev"),
  );
  const versionRead = versionMissing.reads?.version;
  expect(versionRead).toMatchObject({
    status: "failed",
    message: "Version not found.",
  });
  if (versionRead?.status === "failed") {
    expect(versionRead.error).toMatchObject({
      status: 404,
      code: "version_not_found",
      outcome: "failed",
    });
  }

  const broken = await overviewLoader(args("/ui/jobs/broken?namespace=dev"));
  const brokenRead = broken.reads?.job;
  if (brokenRead?.status === "failed") {
    expect(brokenRead.error).toMatchObject({
      status: 200,
      code: "invalid_response",
      outcome: "failed",
    });
  } else {
    throw new Error("expected malformed read failure");
  }

  const busy = await overviewLoader(args("/ui/jobs/busy?namespace=dev"));
  const busyRead = busy.reads?.job;
  if (busyRead?.status === "failed") {
    expect(busyRead.error).toMatchObject({
      status: 500,
      code: "internal_error",
      outcome: "failed",
    });
  } else {
    throw new Error("expected server read failure");
  }

  const down = await overviewLoader(args("/ui/jobs/down?namespace=dev"));
  const downRead = down.reads?.job;
  if (downRead?.status === "failed") {
    expect(downRead.error).toMatchObject({
      status: 0,
      code: "invalid_response",
      outcome: "failed",
    });
  } else {
    throw new Error("expected transport read failure");
  }
});

it("loads job metadata before history and the exact selected version", async () => {
  const rawId = "a%2Fb";
  const encodedId = encodeURIComponent(rawId);
  const send = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === `/v1/jobs/${encodedId}`)
      return Response.json(job(rawId, "dev", 2));
    if (url.pathname === `/v1/jobs/${encodedId}/versions`)
      return Response.json([summary(2, true), summary(1, false)]);
    if (url.pathname === `/v1/jobs/${encodedId}/versions/1`)
      return Response.json(version(rawId, "dev", 1, false));
    if (url.pathname === `/v1/jobs/${encodedId}/dependents`)
      return Response.json([
        { job_id: "worker", version: 1, required_version: 1 },
      ]);
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", send);
  const result = await versionLoader(
    args("/ui/jobs/a%252Fb/versions/1?namespace=dev", {
      id: "catalog.api",
      version: "1",
    }),
  );
  expect(result).toMatchObject({
    resource: '["version","dev","a%2Fb",1]',
    selection: { page: "version", namespace: "dev", id: rawId, version: 1 },
    reads: {
      job: { status: "ready", value: job(rawId, "dev", 2) },
      versions: {
        resource: '["versions","dev","a%2Fb"]',
        status: "ready",
        value: [summary(2, true), summary(1, false)],
      },
      version: {
        resource: '["version","dev","a%2Fb",1]',
        status: "ready",
        value: version(rawId, "dev", 1, false),
      },
      dependents: {
        resource: '["dependents","dev","a%2Fb"]',
        status: "ready",
        value: [{ job_id: "worker", version: 1, required_version: 1 }],
      },
    },
  });
  const requested = urls(send);
  expect(requested[0]).toBe(`/v1/jobs/${encodedId}?namespace=dev`);
  expect(new Set(requested.slice(1))).toEqual(
    new Set([
      `/v1/jobs/${encodedId}/versions?namespace=dev`,
      `/v1/jobs/${encodedId}/versions/1?namespace=dev`,
      `/v1/jobs/${encodedId}/dependents?namespace=dev`,
    ]),
  );
});

it("keeps version history and selected version failures independent", async () => {
  const send = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/v1/jobs/catalog")
      return Response.json(job("catalog"));
    if (url.pathname === "/v1/jobs/catalog/versions")
      return errorResponse("History failed.");
    if (url.pathname === "/v1/jobs/catalog/versions/1")
      return Response.json(version("catalog", "dev", 1, false));
    if (url.pathname === "/v1/jobs/catalog/dependents")
      return Response.json([]);
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", send);
  const result = await versionLoader(
    args("/ui/jobs/catalog/versions/1?namespace=dev"),
  );
  expect(result).toMatchObject({
    reads: {
      job: { status: "ready" },
      versions: { status: "failed", message: "History failed." },
      version: { status: "ready", value: version("catalog", "dev", 1, false) },
      dependents: { status: "ready", value: [] },
    },
  });
});

it("reuses job-wide dependents across version changes and refreshes on revalidation", async () => {
  const send = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/v1/jobs/catalog")
      return Response.json(job("catalog"));
    if (url.pathname === "/v1/jobs/catalog/versions")
      return Response.json([summary(2, true), summary(1, false)]);
    if (url.pathname === "/v1/jobs/catalog/versions/1")
      return Response.json(version("catalog", "dev", 1, false));
    if (url.pathname === "/v1/jobs/catalog/versions/2")
      return Response.json(version("catalog", "dev", 2, true));
    if (url.pathname === "/v1/jobs/catalog/dependents")
      return Response.json([
        { job_id: "worker", version: 1, required_version: 2 },
      ]);
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", send);
  const first = await versionLoader(
    args("/ui/jobs/catalog/versions/1?namespace=dev"),
  );
  const second = await versionLoader(
    args("/ui/jobs/catalog/versions/2?namespace=dev"),
  );
  expect(first).toMatchObject({
    reads: {
      dependents: {
        resource: '["dependents","dev","catalog"]',
        status: "ready",
        value: [{ job_id: "worker", version: 1, required_version: 2 }],
      },
    },
  });
  expect(second?.reads?.dependents).toBe(first?.reads?.dependents);
  expect(urls(send).filter((url) => url.includes("/dependents"))).toHaveLength(
    1,
  );

  const current = new URL(
    "http://localhost/ui/jobs/catalog/versions/2?namespace=dev",
  );
  shouldRevalidateMetadata({
    currentUrl: current,
    nextUrl: current,
    currentParams: {},
    nextParams: {},
    defaultShouldRevalidate: true,
  } as ShouldRevalidateFunctionArgs);
  const refreshed = await versionLoader(
    args("/ui/jobs/catalog/versions/2?namespace=dev"),
  );
  expect(refreshed?.reads?.dependents).toMatchObject({ status: "ready" });
  expect(urls(send).filter((url) => url.includes("/dependents"))).toHaveLength(
    2,
  );
});

it("keeps dependent-reference failures independent from version details", async () => {
  const send = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/v1/jobs/catalog")
      return Response.json(job("catalog"));
    if (url.pathname === "/v1/jobs/catalog/versions")
      return Response.json([summary(2, true)]);
    if (url.pathname === "/v1/jobs/catalog/versions/2")
      return Response.json(version("catalog", "dev", 2));
    if (url.pathname === "/v1/jobs/catalog/dependents")
      return errorResponse("References unavailable.");
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", send);
  const overview = await overviewLoader(args("/ui/jobs/catalog?namespace=dev"));
  expect(overview).toMatchObject({
    reads: {
      job: { status: "ready" },
      version: { status: "ready" },
      dependents: {
        status: "failed",
        message: "References unavailable.",
      },
    },
  });
  const versions = await versionLoader(
    args("/ui/jobs/catalog/versions/2?namespace=dev"),
  );
  expect(versions).toMatchObject({
    reads: {
      job: { status: "ready" },
      versions: { status: "ready" },
      version: { status: "ready" },
      dependents: {
        status: "failed",
        message: "References unavailable.",
      },
    },
  });
  expect(urls(send).filter((url) => url.includes("/dependents"))).toHaveLength(
    2,
  );
});

it("skips dependent reads when job metadata fails", async () => {
  const send = vi.fn(async () => errorResponse("Job missing."));
  vi.stubGlobal("fetch", send);
  const overview = await overviewLoader(args("/ui/jobs/missing?namespace=dev"));
  expect(overview).toMatchObject({
    reads: {
      job: { status: "failed", message: "Job missing." },
      version: null,
      dependents: null,
    },
  });
  const versions = await versionLoader(
    args("/ui/jobs/missing/versions/2?namespace=dev"),
  );
  expect(versions).toMatchObject({
    reads: {
      job: { status: "failed", message: "Job missing." },
      versions: null,
      version: null,
      dependents: null,
    },
  });
  expect(send).toHaveBeenCalledTimes(2);
});

it("rejects malformed or mismatched routes before reading metadata", async () => {
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  await expect(jobsLoader(args("/ui/register"))).resolves.toEqual({
    resource: null,
    selection: null,
    reads: null,
  });
  await expect(
    overviewLoader(args("/ui/jobs/%FF?namespace=dev")),
  ).resolves.toEqual({ resource: null, selection: null, reads: null });
  await expect(
    overviewLoader(args("/ui/jobs/a%2Fb?namespace=dev")),
  ).resolves.toEqual({ resource: null, selection: null, reads: null });
  await expect(
    versionLoader(args("/ui/jobs/catalog/versions/0?namespace=dev")),
  ).resolves.toEqual({ resource: null, selection: null, reads: null });
  expect(send).not.toHaveBeenCalled();
});

it("discards metadata reads superseded by navigation cancellation", async () => {
  const controller = new AbortController();
  let requestSignal: AbortSignal | null | undefined;
  let resolveRead!: (response: Response) => void;
  const send = vi.fn(
    (_input: string | URL | Request, options?: RequestInit) => {
      requestSignal = options?.signal ?? null;
      return new Promise<Response>((resolve) => {
        resolveRead = resolve;
      });
    },
  );
  vi.stubGlobal("fetch", send);
  const pending = overviewLoader(
    args("/ui/jobs/catalog?namespace=dev", {}, controller.signal),
  );
  expect(send).toHaveBeenCalledTimes(1);
  controller.abort();
  expect(requestSignal?.aborted).toBe(true);
  resolveRead(Response.json(job("catalog")));
  await expect(pending).rejects.toBeInstanceOf(ReadSuperseded);
});

it("reads only metadata through GET requests", async () => {
  const send = vi.fn(
    async (input: string | URL | Request, options?: RequestInit) => {
      void options;
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/v1/namespaces") return Response.json(["dev"]);
      if (url.pathname === "/v1/jobs") return Response.json([job("catalog")]);
      if (url.pathname === "/v1/jobs/catalog")
        return Response.json(job("catalog"));
      if (url.pathname === "/v1/jobs/catalog/versions")
        return Response.json([summary(2, true)]);
      if (url.pathname === "/v1/jobs/catalog/versions/2")
        return Response.json(version("catalog"));
      if (url.pathname === "/v1/jobs/catalog/dependents")
        return Response.json([]);
      return new Response("not found", { status: 404 });
    },
  );
  vi.stubGlobal("fetch", send);
  await jobsLoader(args("/ui/jobs?namespace=dev"));
  await overviewLoader(args("/ui/jobs/catalog?namespace=dev"));
  await versionLoader(args("/ui/jobs/catalog/versions/2?namespace=dev"));
  const calls = send.mock.calls;
  expect(calls.length).toBeGreaterThan(0);
  for (const [input, options] of calls) {
    const path = new URL(String(input), "http://localhost").pathname;
    expect(options?.method).toBe("GET");
    expect(path).not.toContain("/source");
  }
});

it("skips metadata revalidation when only local search changes", () => {
  const revalidate = (
    current: string,
    next: string,
    defaultShouldRevalidate = true,
  ) =>
    shouldRevalidateMetadata({
      currentUrl: new URL("http://localhost" + current),
      nextUrl: new URL("http://localhost" + next),
      currentParams: {},
      nextParams: {},
      defaultShouldRevalidate,
    } as ShouldRevalidateFunctionArgs);
  expect(
    revalidate("/ui/jobs?namespace=dev", "/ui/jobs?namespace=dev&q=cat"),
  ).toBe(false);
  expect(
    revalidate(
      "/ui/jobs/catalog/versions/2?namespace=dev&q=a",
      "/ui/jobs/catalog/versions/2?namespace=dev&q=ab",
    ),
  ).toBe(false);
  expect(
    revalidate("/ui/jobs?namespace=dev", "/ui/jobs?namespace=dev&q=cat", false),
  ).toBe(false);
  expect(revalidate("/ui/jobs?namespace=dev", "/ui/jobs?namespace=dev")).toBe(
    true,
  );
  expect(
    revalidate("/ui/jobs?namespace=dev", "/ui/jobs?namespace=default"),
  ).toBe(true);
  expect(
    revalidate(
      "/ui/jobs/catalog?namespace=dev&q=a",
      "/ui/jobs/other?namespace=dev&q=a",
    ),
  ).toBe(true);
  expect(
    revalidate(
      "/ui/jobs/catalog/versions/1?namespace=dev&q=a",
      "/ui/jobs/catalog/versions/2?namespace=dev&q=a",
    ),
  ).toBe(true);
  expect(
    revalidate(
      "/ui/jobs/catalog%2Eapi?namespace=dev",
      "/ui/jobs/catalog%252Eapi?namespace=dev",
      false,
    ),
  ).toBe(true);
  expect(
    revalidate(
      "/ui/jobs/catalog%2Eapi/versions/2?namespace=dev",
      "/ui/jobs/catalog%252Eapi/versions/2?namespace=dev",
      false,
    ),
  ).toBe(true);
});
