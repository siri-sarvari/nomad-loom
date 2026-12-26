// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createBrowserRouter } from "react-router";
import { App } from "../../App";
import { routes } from "../../router";

if (!Range.prototype.getClientRects) {
  Range.prototype.getClientRects = function () {
    return {
      length: 0,
      item: () => null,
      [Symbol.iterator]: function* () {
        // Empty list.
      },
    } as unknown as DOMRectList;
  };
}
if (!Range.prototype.getBoundingClientRect) {
  Range.prototype.getBoundingClientRect = () =>
    ({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      toJSON: () => ({}),
    }) as DOMRect;
}

const routers: Array<{ dispose(): void }> = [];

function stubMatchMedia(narrow = false) {
  return vi.fn((query: string) => ({
    matches: narrow && query.includes("max-width"),
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", stubMatchMedia());
});

afterEach(() => {
  cleanup();
  for (const router of routers.splice(0)) router.dispose();
  localStorage.clear();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

function renderApp(path: string) {
  history.replaceState(null, "", path);
  const router = createBrowserRouter(routes);
  routers.push(router);
  render(<App router={router} />);
  return router;
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

type User = ReturnType<typeof userEvent.setup>;

function locationNow() {
  return location.pathname + location.search;
}

function key(...parts: Array<string | number>) {
  return JSON.stringify(parts);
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

function summary(
  version: number,
  {
    label = null as string | null,
    registered_at = "2026-12-18T14:30:00Z",
    is_default = false,
  } = {},
) {
  return { version, label, registered_at, is_default };
}

function version(
  job_id: string,
  namespace = "dev",
  versionNumber = 2,
  {
    label = null as string | null,
    registered_at = "2026-12-18T14:30:00Z",
    is_default = false,
    dependencies = [] as Array<{ job_id: string; version: number }>,
  } = {},
) {
  return {
    job_id,
    namespace,
    version: versionNumber,
    label,
    registered_at,
    is_default,
    dependencies,
  };
}

type DependentRow = {
  job_id: string;
  version: number;
  required_version: number;
};

function fixture({
  jobs = {},
  histories = {},
  versions = {},
  dependents = {},
}: {
  jobs?: Record<string, ReturnType<typeof job>>;
  histories?: Record<string, ReturnType<typeof summary>[]>;
  versions?: Record<string, ReturnType<typeof version>>;
  dependents?: Record<string, DependentRow[]>;
}) {
  return vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
    if (options?.method && options.method !== "GET")
      throw new Error("metadata reads must use GET");
    const url = new URL(String(input), "http://localhost");
    const namespace = url.searchParams.get("namespace") ?? "default";
    const dependentMatch = /^\/v1\/jobs\/([^/]+)\/dependents$/.exec(
      url.pathname,
    );
    if (dependentMatch) {
      let id: string;
      try {
        id = decodeURIComponent(dependentMatch[1]);
      } catch {
        return new Response("not found", { status: 404 });
      }
      if (!jobs[key(namespace, id)])
        return Response.json(
          { code: "job_not_found", message: "Job not found." },
          { status: 404 },
        );
      return Response.json(dependents[key(namespace, id)] ?? []);
    }
    const match = /^\/v1\/jobs\/([^/]+)(?:\/versions(?:\/([1-9]\d*))?)?$/.exec(
      url.pathname,
    );
    if (!match) return new Response("not found", { status: 404 });
    let id: string;
    try {
      id = decodeURIComponent(match[1]);
    } catch {
      return new Response("not found", { status: 404 });
    }
    if (!match[2] && !url.pathname.endsWith("/versions")) {
      const found = jobs[key(namespace, id)];
      return found
        ? Response.json(found)
        : Response.json(
            { code: "job_not_found", message: "Job not found." },
            { status: 404 },
          );
    }
    if (url.pathname.endsWith("/versions")) {
      if (!jobs[key(namespace, id)])
        return Response.json(
          { code: "job_not_found", message: "Job not found." },
          { status: 404 },
        );
      return Response.json(histories[key(namespace, id)] ?? []);
    }
    if (!jobs[key(namespace, id)])
      return Response.json(
        { code: "job_not_found", message: "Job not found." },
        { status: 404 },
      );
    const found = versions[key(namespace, id, Number(match[2]))];
    return found
      ? Response.json(found)
      : Response.json(
          { code: "version_not_found", message: "Version not found." },
          { status: 404 },
        );
  });
}

function requestedPaths(send: ReturnType<typeof vi.fn>) {
  return send.mock.calls.map(([input]) => {
    const url = new URL(String(input), "http://localhost");
    return url.pathname + url.search;
  });
}

type VersionOption = { version: number; label?: string | null };

function editableFixture({
  id = "catalog-api",
  namespace = "dev",
  defaultVersion = 2,
  modifyIndex = 2,
  versionOptions = [
    { version: 1, label: null },
    { version: 2, label: "stable" },
  ],
  dependencies = {} as Record<
    number,
    Array<{ job_id: string; version: number }>
  >,
  dependents = [] as DependentRow[],
}: {
  id?: string;
  namespace?: string;
  defaultVersion?: number;
  modifyIndex?: number;
  versionOptions?: VersionOption[];
  dependencies?: Record<number, Array<{ job_id: string; version: number }>>;
  dependents?: DependentRow[];
} = {}) {
  let currentJob = job(
    id,
    namespace,
    defaultVersion,
    versionOptions.length,
    modifyIndex,
  );
  let summaries = versionOptions.map((option) =>
    summary(option.version, {
      label: option.label ?? null,
      is_default: option.version === defaultVersion,
    }),
  );
  const details = new Map(
    versionOptions.map((option) => [
      option.version,
      version(id, namespace, option.version, {
        label: option.label ?? null,
        is_default: option.version === defaultVersion,
        dependencies: dependencies[option.version] ?? [],
      }),
    ]),
  );
  const dependentRows = dependents;
  const writes: Array<{
    method: string;
    path: string;
    body: Record<string, unknown>;
  }> = [];
  const encoded = encodeURIComponent(id);
  const jobPath = `/v1/jobs/${encoded}`;
  function syncDefaults() {
    summaries = summaries.map((entry) => ({
      ...entry,
      is_default: entry.version === currentJob.default_version,
    }));
    for (const [versionNumber, detail] of details)
      details.set(versionNumber, {
        ...detail,
        is_default: versionNumber === currentJob.default_version,
      });
  }
  const send = vi.fn(
    async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      const requestPath = url.pathname + url.search;
      const requestNamespace = url.searchParams.get("namespace") ?? "default";
      if (method === "GET") {
        if (requestNamespace !== namespace)
          return Response.json(
            { code: "job_not_found", message: "Job not found." },
            { status: 404 },
          );
        if (url.pathname === jobPath) return Response.json(currentJob);
        if (url.pathname === jobPath + "/versions")
          return Response.json(summaries);
        if (url.pathname === jobPath + "/dependents")
          return Response.json(dependentRows);
        const versionPrefix = jobPath + "/versions/";
        if (url.pathname.startsWith(versionPrefix)) {
          const number = Number(url.pathname.slice(versionPrefix.length));
          const found = details.get(number);
          return found
            ? Response.json(found)
            : Response.json(
                { code: "version_not_found", message: "Version not found." },
                { status: 404 },
              );
        }
        return new Response("not found", { status: 404 });
      }
      if (method !== "PUT") throw new Error("unexpected write method");
      const body = JSON.parse(String(options?.body)) as Record<string, unknown>;
      writes.push({ method, path: requestPath, body });
      if (requestNamespace !== namespace)
        return Response.json(
          { code: "job_not_found", message: "Job not found." },
          { status: 404 },
        );
      if (url.pathname === jobPath + "/default") {
        if (body.modify_index !== currentJob.modify_index)
          return Response.json(
            {
              code: "modify_index_conflict",
              message: "The job changed. Refresh and try again.",
            },
            { status: 409 },
          );
        const versionNumber = Number(body.version);
        if (!details.has(versionNumber))
          return Response.json(
            { code: "version_not_found", message: "Version not found." },
            { status: 404 },
          );
        if (versionNumber !== currentJob.default_version) {
          currentJob = {
            ...currentJob,
            default_version: versionNumber,
            modify_index: currentJob.modify_index + 1,
          };
          syncDefaults();
        }
        return new Response(null, { status: 204 });
      }
      const versionPrefix = jobPath + "/versions/";
      if (
        url.pathname.startsWith(versionPrefix) &&
        url.pathname.endsWith("/label")
      ) {
        const number = Number(
          url.pathname.slice(versionPrefix.length, -"/label".length),
        );
        const currentDetail = details.get(number);
        if (!currentDetail)
          return Response.json(
            { code: "version_not_found", message: "Version not found." },
            { status: 404 },
          );
        if (body.modify_index !== currentJob.modify_index)
          return Response.json(
            {
              code: "modify_index_conflict",
              message: "The job changed. Refresh and try again.",
            },
            { status: 409 },
          );
        const label =
          body.label === null
            ? null
            : typeof body.label === "string" && body.label.trim()
              ? body.label
              : undefined;
        if (label === undefined)
          return Response.json(
            { code: "invalid_request", message: "Enter a label." },
            { status: 400 },
          );
        if (currentDetail.label !== label) {
          currentJob = {
            ...currentJob,
            modify_index: currentJob.modify_index + 1,
          };
          details.set(number, { ...currentDetail, label });
          summaries = summaries.map((entry) =>
            entry.version === number ? { ...entry, label } : entry,
          );
          syncDefaults();
        }
        return new Response(null, { status: 204 });
      }
      return new Response("not found", { status: 404 });
    },
  );
  function updateDefaultExternally(to: number) {
    if (to === currentJob.default_version) return;
    currentJob = {
      ...currentJob,
      default_version: to,
      modify_index: currentJob.modify_index + 1,
    };
    syncDefaults();
  }
  function updateLabelExternally(versionNumber: number, label: string | null) {
    const currentDetail = details.get(versionNumber);
    if (!currentDetail || currentDetail.label === label) return;
    currentJob = { ...currentJob, modify_index: currentJob.modify_index + 1 };
    details.set(versionNumber, { ...currentDetail, label });
    summaries = summaries.map((entry) =>
      entry.version === versionNumber ? { ...entry, label } : entry,
    );
    syncDefaults();
  }
  return {
    send,
    writes,
    updateDefaultExternally,
    updateLabelExternally,
    currentJob: () => currentJob,
  };
}

async function chooseVersion(user: User, name: RegExp) {
  const history = await screen.findByRole("region", {
    name: "Version history",
  });
  await user.click(within(history).getByRole("link", { name }));
}

it("shows the default version summary and links Versions to that exact default", async () => {
  const send = fixture({
    jobs: { [key("dev", "catalog-api")]: job("catalog-api", "dev", 2, 3) },
    versions: {
      [key("dev", "catalog-api", 2)]: version("catalog-api", "dev", 2, {
        label: "stable",
        registered_at: "2026-12-15T14:30:00Z",
        is_default: true,
      }),
    },
  });
  vi.stubGlobal("fetch", send);
  renderApp("/ui/jobs/catalog-api?namespace=dev&q=cat");

  expect(
    await screen.findByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBe(document.activeElement);
  expect(
    within(screen.getByRole("region", { name: "Job summary" })).getByRole(
      "cell",
      { name: "dev" },
    ),
  ).toBeTruthy();
  const nav = screen.getByRole("navigation", { name: "Job sections" });
  expect(
    within(nav)
      .getByRole("link", { name: "Overview" })
      .getAttribute("aria-current"),
  ).toBe("page");
  expect(
    within(nav).getByRole("link", { name: "Overview" }).getAttribute("href"),
  ).toBe("/ui/jobs/catalog-api?namespace=dev&q=cat");
  expect(
    within(nav)
      .getByRole("link", { name: "Versions (3)" })
      .getAttribute("href"),
  ).toBe("/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat");

  const details = screen.getByRole("region", { name: "Default version" });
  expect(within(details).getByText("Default version")).toBeTruthy();
  expect(within(details).getByText("v2")).toBeTruthy();
  expect(within(details).getByText("stable")).toBeTruthy();
  expect(within(details).queryByText(/Selected version/)).toBeNull();
  const time = details.querySelector("time")!;
  expect(time.getAttribute("datetime")).toBe("2026-12-15T14:30:00Z");
  expect(time.textContent).toBe("15 Dec 2026");
  expect(
    within(details)
      .getByRole("link", { name: "View version" })
      .getAttribute("href"),
  ).toBe("/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat");
  expect(
    within(details).getByText("Namespace: dev · Job: catalog-api"),
  ).toBeTruthy();
  expect(within(details).queryByText(/Version:/)).toBeNull();
  expect(screen.getByRole("img", { name: "Outgoing dependency" })).toBeTruthy();
  expect(screen.getByRole("img", { name: "Incoming dependency" })).toBeTruthy();
  expect(
    screen.getByRole("button", {
      name: /Required by other jobs \(all versions\)/,
    }),
  ).toBeTruthy();
  const brand = screen.getByRole("link", { name: "Nomad Loom" });
  expect(brand.getAttribute("href")).toBe("/ui/jobs?namespace=default");
  const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
  expect(
    within(crumbs).getByRole("link", { name: "Jobs" }).getAttribute("href"),
  ).toBe("/ui/jobs?namespace=dev&q=cat");
  expect(
    within(crumbs)
      .getByRole("link", { name: "catalog-api" })
      .getAttribute("href"),
  ).toBe("/ui/jobs/catalog-api?namespace=dev&q=cat");

  expect(requestedPaths(send)).toEqual([
    "/v1/jobs/catalog-api?namespace=dev",
    "/v1/jobs/catalog-api/versions?namespace=dev",
    "/v1/jobs/catalog-api/versions/2?namespace=dev",
    "/v1/jobs/catalog-api/dependents?namespace=dev",
  ]);
  expect(requestedPaths(send).some((path) => path.includes("/source"))).toBe(
    false,
  );
});

it("shows a job summary card with job-wide facts and namespace instead of the header", async () => {
  const send = fixture({
    jobs: { [key("dev", "catalog-api")]: job("catalog-api", "dev", 2, 3) },
    histories: {
      [key("dev", "catalog-api")]: [
        summary(3, { registered_at: "2026-12-18T14:30:00Z" }),
        summary(2, {
          label: "stable",
          registered_at: "2026-12-15T14:30:00Z",
          is_default: true,
        }),
        summary(1, {
          label: "baseline",
          registered_at: "2026-12-10T09:00:00Z",
        }),
      ],
    },
    versions: {
      [key("dev", "catalog-api", 2)]: version("catalog-api", "dev", 2, {
        label: "stable",
        registered_at: "2026-12-15T14:30:00Z",
        is_default: true,
      }),
    },
    dependents: {
      [key("dev", "catalog-api")]: [
        { job_id: "frontend", version: 1, required_version: 1 },
        { job_id: "frontend", version: 2, required_version: 2 },
      ],
    },
  });
  vi.stubGlobal("fetch", send);
  renderApp("/ui/jobs/catalog-api?namespace=dev");

  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const summaryRegion = screen.getByRole("region", { name: "Job summary" });
  const table = within(summaryRegion).getByRole("table", {
    name: "Job summary",
  });
  const rowValues = Object.fromEntries(
    within(table)
      .getAllByRole("row")
      .map((row) => [
        within(row).getByRole("rowheader").textContent,
        within(row).getByRole("cell").textContent,
      ]),
  );
  expect(rowValues).toEqual({
    Namespace: "dev",
    "Registered versions": "3",
    "First registered": "Version v1 · 10 Dec 2026",
    "Latest registered": "Version v3 · 18 Dec 2026",
    Labels: "baseline (v1), stable (v2)",
    "Required by other jobs": "1 job · 2 references",
  });
  expect(screen.queryByText("Namespace: dev")).toBeNull();
});

it("keeps the job summary failure local and retries only the version summary", async () => {
  const user = userEvent.setup();
  const base = fixture({
    jobs: { [key("dev", "catalog-api")]: job("catalog-api", "dev", 1, 1) },
    histories: {
      [key("dev", "catalog-api")]: [summary(1, { is_default: true })],
    },
    versions: {
      [key("dev", "catalog-api", 1)]: version("catalog-api", "dev", 1, {
        is_default: true,
      }),
    },
  });
  let failVersions = true;
  const send = vi.fn(
    async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/v1/jobs/catalog-api/versions" && failVersions)
        return Response.json(
          { code: "internal_error", message: "Summary unavailable." },
          { status: 500 },
        );
      return base(input, options);
    },
  );
  vi.stubGlobal("fetch", send);
  renderApp("/ui/jobs/catalog-api?namespace=dev");

  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const summaryRegion = screen.getByRole("region", { name: "Job summary" });
  expect(
    within(summaryRegion).getByText(
      "Could not load version summary. Summary unavailable.",
    ),
  ).toBeTruthy();
  expect(screen.getByRole("region", { name: "Default version" })).toBeTruthy();
  failVersions = false;
  await user.click(
    within(summaryRegion).getByRole("button", { name: "Retry summary" }),
  );
  expect(
    (await within(summaryRegion).findAllByText("18 Dec 2026")).length,
  ).toBeGreaterThan(0);
  expect(
    within(summaryRegion).queryByText(/Could not load version summary/),
  ).toBeNull();
  expect(
    requestedPaths(base).filter((path) =>
      path.endsWith("/versions?namespace=dev"),
    ),
  ).toHaveLength(1);
});

it("lists version history newest first with dates, labels and independent default indicators", async () => {
  const send = fixture({
    jobs: { [key("dev", "catalog-api")]: job("catalog-api", "dev", 2, 3) },
    histories: {
      [key("dev", "catalog-api")]: [
        summary(1, {
          label: "legacy",
          registered_at: "2026-12-10T09:00:00Z",
        }),
        summary(3, { registered_at: "2026-12-18T14:30:00Z" }),
        summary(2, {
          label: "stable",
          registered_at: "2026-12-15T14:30:00Z",
          is_default: true,
        }),
      ],
    },
    versions: {
      [key("dev", "catalog-api", 2)]: version("catalog-api", "dev", 2, {
        label: "stable",
        registered_at: "2026-12-15T14:30:00Z",
        is_default: true,
      }),
    },
  });
  vi.stubGlobal("fetch", send);
  renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat");

  expect(
    await screen.findByRole("heading", {
      level: 1,
      name: "catalog-api",
    }),
  ).toBe(document.activeElement);
  expect(screen.queryByText("Namespace: dev")).toBeNull();
  const nav = screen.getByRole("navigation", { name: "Job sections" });
  expect(
    within(nav)
      .getByRole("link", { name: "Overview" })
      .getAttribute("aria-current"),
  ).toBeNull();
  expect(
    within(nav).getByRole("link", { name: "Overview" }).getAttribute("href"),
  ).toBe("/ui/jobs/catalog-api?namespace=dev&q=cat");
  expect(
    within(nav)
      .getByRole("link", { name: "Versions (3)" })
      .getAttribute("aria-current"),
  ).toBe("page");
  expect(
    within(nav)
      .getByRole("link", { name: "Versions (3)" })
      .getAttribute("href"),
  ).toBe("/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat");

  const selected = screen.getByRole("region", { name: "Version details" });
  expect(
    within(selected).getByRole("heading", {
      name: /^Version v2/,
    }),
  ).toBeTruthy();
  expect(within(selected).getByText("stable")).toBeTruthy();
  expect(within(selected).getByText("Default")).toBeTruthy();
  expect(within(selected).getByText("15 Dec 2026")).toBeTruthy();

  expect(screen.getByRole("heading", { name: "History" })).toBeTruthy();
  const history = screen.getByRole("region", { name: "Version history" });
  const links = within(history).getAllByRole("link");
  expect(links).toHaveLength(3);
  expect(links.map((link) => link.textContent)).toEqual([
    expect.stringContaining("v3"),
    expect.stringContaining("v2"),
    expect.stringContaining("v1"),
  ]);
  expect(links.map((link) => link.getAttribute("href"))).toEqual([
    "/ui/jobs/catalog-api/versions/3?namespace=dev&q=cat",
    "/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat",
    "/ui/jobs/catalog-api/versions/1?namespace=dev&q=cat",
  ]);
  expect(links[0].getAttribute("aria-current")).toBeNull();
  expect(links[1].getAttribute("aria-current")).toBe("page");
  expect(links[2].getAttribute("aria-current")).toBeNull();
  expect(links[0].textContent).toContain("18 Dec 2026");
  expect(links[0].textContent).not.toContain("Default");
  expect(links[1].textContent).toContain("stable");
  expect(links[1].textContent).toContain("Default");
  expect(links[2].textContent).toContain("legacy");
  expect(links[2].textContent).not.toContain("Default");
  expect(
    [...history.querySelectorAll("time")].map((time) => time.textContent),
  ).toEqual(["18 Dec 2026", "15 Dec 2026", "10 Dec 2026"]);

  expect(requestedPaths(send)).toEqual([
    "/v1/jobs/catalog-api?namespace=dev",
    "/v1/jobs/catalog-api/versions?namespace=dev",
    "/v1/jobs/catalog-api/versions/2?namespace=dev",
    "/v1/jobs/catalog-api/dependents?namespace=dev",
  ]);
  expect(requestedPaths(send).some((path) => path.includes("/source"))).toBe(
    false,
  );
});

it("selects a historical version and restores selection with browser history", async () => {
  const user = userEvent.setup();
  const send = fixture({
    jobs: { [key("dev", "catalog-api")]: job("catalog-api", "dev", 2, 3) },
    histories: {
      [key("dev", "catalog-api")]: [
        summary(3, { registered_at: "2026-12-18T14:30:00Z" }),
        summary(2, {
          label: "stable",
          registered_at: "2026-12-15T14:30:00Z",
          is_default: true,
        }),
        summary(1, {
          label: "legacy",
          registered_at: "2026-12-10T09:00:00Z",
        }),
      ],
    },
    versions: {
      [key("dev", "catalog-api", 2)]: version("catalog-api", "dev", 2, {
        label: "stable",
        registered_at: "2026-12-15T14:30:00Z",
        is_default: true,
      }),
      [key("dev", "catalog-api", 1)]: version("catalog-api", "dev", 1, {
        label: "legacy",
        registered_at: "2026-12-10T09:00:00Z",
      }),
    },
  });
  vi.stubGlobal("fetch", send);
  renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const historyLength = history.length;

  await chooseVersion(user, /v1/);
  await waitFor(() =>
    expect(locationNow()).toBe(
      "/ui/jobs/catalog-api/versions/1?namespace=dev&q=cat",
    ),
  );
  expect(history.length).toBe(historyLength + 1);
  expect(
    await screen.findByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBe(document.activeElement);
  const selected = screen.getByRole("region", { name: "Version details" });
  expect(within(selected).getByText("legacy")).toBeTruthy();
  expect(within(selected).queryByText("Default")).toBeNull();
  expect(within(selected).getByText("10 Dec 2026")).toBeTruthy();
  const historyRegion = screen.getByRole("region", {
    name: "Version history",
  });
  expect(
    within(historyRegion)
      .getByRole("link", { name: /v1/ })
      .getAttribute("aria-current"),
  ).toBe("page");
  expect(
    within(historyRegion)
      .getByRole("link", { name: /v2/ })
      .getAttribute("aria-current"),
  ).toBeNull();
  expect(
    within(historyRegion).getByRole("link", { name: /v2/ }).textContent,
  ).toContain("Default");

  history.back();
  await waitFor(() =>
    expect(locationNow()).toBe(
      "/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat",
    ),
  );
  expect(
    await screen.findByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBe(document.activeElement);
  expect(
    within(screen.getByRole("region", { name: "Version details" })).getByText(
      "Default",
    ),
  ).toBeTruthy();
});

it("handles a missing job with a return to Jobs preserving namespace and search", async () => {
  const send = fixture({});
  vi.stubGlobal("fetch", send);
  renderApp("/ui/jobs/missing?namespace=dev&q=cat");

  expect(
    await screen.findByRole("heading", { level: 1, name: "missing" }),
  ).toBe(document.activeElement);
  expect(screen.queryByText("Namespace: dev")).toBeNull();
  expect(screen.getByText("Job not found in namespace “dev”.")).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "Return to Jobs" }).getAttribute("href"),
  ).toBe("/ui/jobs?namespace=dev&q=cat");
  expect(requestedPaths(send)).toEqual(["/v1/jobs/missing?namespace=dev"]);
});

it("offers the job overview when a selected version is missing", async () => {
  const user = userEvent.setup();
  const send = fixture({
    jobs: { [key("dev", "catalog-api")]: job("catalog-api", "dev", 2, 2) },
    histories: {
      [key("dev", "catalog-api")]: [
        summary(2, { is_default: true }),
        summary(1),
      ],
    },
    versions: {
      [key("dev", "catalog-api", 2)]: version("catalog-api", "dev", 2, {
        is_default: true,
      }),
    },
  });
  vi.stubGlobal("fetch", send);
  renderApp("/ui/jobs/catalog-api/versions/9?namespace=dev&q=cat");

  expect(
    await screen.findByRole("heading", {
      level: 1,
      name: "catalog-api",
    }),
  ).toBe(document.activeElement);
  const selected = screen.getByRole("region", { name: "Version details" });
  expect(
    within(selected).getByText("Version v9 was not found in namespace “dev”."),
  ).toBeTruthy();
  expect(
    within(selected).queryByRole("button", { name: "View source" }),
  ).toBeNull();
  const overview = within(selected).getByRole("link", { name: "Job overview" });
  expect(overview.getAttribute("href")).toBe(
    "/ui/jobs/catalog-api?namespace=dev&q=cat",
  );
  expect(
    within(screen.getByRole("region", { name: "Version history" }))
      .getAllByRole("link")
      .map((link) => link.textContent),
  ).toEqual([expect.stringContaining("v2"), expect.stringContaining("v1")]);

  await user.click(overview);
  await waitFor(() =>
    expect(locationNow()).toBe("/ui/jobs/catalog-api?namespace=dev&q=cat"),
  );
  expect(
    await screen.findByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBe(document.activeElement);
  expect(
    within(screen.getByRole("region", { name: "Default version" })).getByText(
      "v2",
    ),
  ).toBeTruthy();
});

it("retries only the failed version history read and restores focus", async () => {
  const user = userEvent.setup();
  const counts = { job: 0, history: 0, version: 0 };
  let releaseHistory!: (response: Response) => void;
  const send = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/v1/jobs/catalog-api") {
      counts.job += 1;
      return Response.json(job("catalog-api", "dev", 2, 2));
    }
    if (url.pathname === "/v1/jobs/catalog-api/versions") {
      counts.history += 1;
      if (counts.history === 1)
        return Response.json(
          { code: "internal_error", message: "History unavailable." },
          { status: 500 },
        );
      return new Promise<Response>((resolve) => {
        releaseHistory = resolve;
      });
    }
    if (url.pathname === "/v1/jobs/catalog-api/versions/2") {
      counts.version += 1;
      return Response.json(
        version("catalog-api", "dev", 2, { is_default: true }),
      );
    }
    if (url.pathname === "/v1/jobs/catalog-api/dependents")
      return Response.json([]);
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", send);
  renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev");

  expect(
    await screen.findByText(
      "Could not load version history. History unavailable.",
    ),
  ).toBeTruthy();
  expect(
    within(screen.getByRole("region", { name: "Version details" })).getByText(
      "Default",
    ),
  ).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Retry history" }));
  const loading = await screen.findByText("Loading version history…");
  expect(loading.closest('[aria-busy="true"]')).toBeNull();
  await act(async () => {
    releaseHistory(
      Response.json([summary(2, { is_default: true }), summary(1)]),
    );
  });
  const history = await screen.findByRole("link", { name: /v1/ });
  expect(history).toBeTruthy();
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("region", { name: "Version history" }),
    ),
  );
  expect(counts).toEqual({ job: 1, history: 2, version: 1 });
});

it("retries only the failed selected version read and restores focus", async () => {
  const user = userEvent.setup();
  const counts = { job: 0, history: 0, version: 0 };
  const send = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/v1/jobs/catalog-api") {
      counts.job += 1;
      return Response.json(job("catalog-api", "dev", 2, 2));
    }
    if (url.pathname === "/v1/jobs/catalog-api/versions") {
      counts.history += 1;
      return Response.json([summary(2, { is_default: true }), summary(1)]);
    }
    if (url.pathname === "/v1/jobs/catalog-api/versions/2") {
      counts.version += 1;
      if (counts.version === 1)
        return Response.json(
          { code: "internal_error", message: "Version unavailable." },
          { status: 500 },
        );
      return Response.json(
        version("catalog-api", "dev", 2, {
          label: "stable",
          is_default: true,
        }),
      );
    }
    if (url.pathname === "/v1/jobs/catalog-api/dependents")
      return Response.json([
        { job_id: "worker", version: 1, required_version: 2 },
      ]);
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", send);
  renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev");

  expect(
    await screen.findByText("Could not load version v2. Version unavailable."),
  ).toBeTruthy();
  expect(screen.getByRole("region", { name: "Version history" })).toBeTruthy();
  const requiredBy = screen.getByRole("region", { name: "Required by" });
  expect(within(requiredBy).getByText("Required by (1)")).toBeTruthy();
  expect(
    within(requiredBy)
      .getByRole("link", { name: "worker v1" })
      .getAttribute("href"),
  ).toBe("/ui/jobs/worker/versions/1?namespace=dev");
  expect(screen.getByRole("button", { name: "Retry version" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Retry version" }));
  const selected = await screen.findByRole("region", {
    name: "Version details",
  });
  expect(await within(selected).findByText("stable")).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(selected));
  expect(counts).toEqual({ job: 1, history: 1, version: 2 });
  expect(
    requestedPaths(send).filter((path) => path.includes("/dependents")),
  ).toHaveLength(1);
});

it("retries the overview default version locally and the job through the route loader", async () => {
  const user = userEvent.setup();
  let jobCalls = 0;
  let versionCalls = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/v1/jobs/catalog-api") {
        jobCalls += 1;
        if (jobCalls === 1)
          return Response.json(
            { code: "internal_error", message: "Registry unavailable." },
            { status: 500 },
          );
        return Response.json(job("catalog-api", "dev", 2, 2));
      }
      if (url.pathname === "/v1/jobs/catalog-api/versions/2") {
        versionCalls += 1;
        if (versionCalls === 1)
          return Response.json(
            { code: "internal_error", message: "Version unavailable." },
            { status: 500 },
          );
        return Response.json(
          version("catalog-api", "dev", 2, { is_default: true }),
        );
      }
      if (url.pathname === "/v1/jobs/catalog-api/dependents")
        return Response.json([]);
      return new Response("not found", { status: 404 });
    }),
  );
  renderApp("/ui/jobs/catalog-api?namespace=dev");
  expect(
    await screen.findByText("Could not load job. Registry unavailable."),
  ).toBeTruthy();
  expect(versionCalls).toBe(0);

  await user.click(screen.getByRole("button", { name: "Retry job" }));
  expect(
    await screen.findByText(
      "Could not load default version. Version unavailable.",
    ),
  ).toBeTruthy();
  expect(jobCalls).toBe(2);
  expect(versionCalls).toBe(1);
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("region", { name: "Job inspection" }),
    ),
  );

  await user.click(
    screen.getByRole("button", { name: "Retry default version" }),
  );
  const details = await screen.findByRole("region", {
    name: "Default version",
  });
  expect(await within(details).findByText("v2")).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(details));
  expect(jobCalls).toBe(2);
  expect(versionCalls).toBe(2);
});

it("encodes job IDs containing slashes and percent signs as one API segment", async () => {
  const send = fixture({
    jobs: {
      [key("dev", "a/versions")]: job("a/versions", "dev", 1, 1),
      [key("dev", "a%2Fversions")]: job("a%2Fversions", "dev", 1, 1),
      [key("dev", "a")]: job("a", "dev", 2, 2),
    },
    histories: {
      [key("dev", "a/versions")]: [summary(1, { is_default: true })],
      [key("dev", "a%2Fversions")]: [summary(1, { is_default: true })],
      [key("dev", "a")]: [summary(2, { is_default: true })],
    },
    versions: {
      [key("dev", "a/versions", 1)]: version("a/versions", "dev", 1, {
        is_default: true,
      }),
      [key("dev", "a%2Fversions", 1)]: version("a%2Fversions", "dev", 1, {
        is_default: true,
      }),
      [key("dev", "a", 2)]: version("a", "dev", 2, { is_default: true }),
    },
  });
  vi.stubGlobal("fetch", send);
  renderApp("/ui/jobs/a%2Fversions?namespace=dev");

  expect(
    await screen.findByRole("heading", { level: 1, name: "a/versions" }),
  ).toBe(document.activeElement);
  expect(
    within(screen.getByRole("region", { name: "Job summary" })).getByRole(
      "cell",
      { name: "dev" },
    ),
  ).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "Versions (1)" }).getAttribute("href"),
  ).toBe("/ui/jobs/a%2Fversions/versions/1?namespace=dev");
  expect(requestedPaths(send)).toEqual([
    "/v1/jobs/a%2Fversions?namespace=dev",
    "/v1/jobs/a%2Fversions/versions?namespace=dev",
    "/v1/jobs/a%2Fversions/versions/1?namespace=dev",
    "/v1/jobs/a%2Fversions/dependents?namespace=dev",
  ]);

  cleanup();
  for (const router of routers.splice(0)) router.dispose();
  send.mockClear();
  renderApp("/ui/jobs/a%252Fversions?namespace=dev");
  expect(
    await screen.findByRole("heading", { level: 1, name: "a%2Fversions" }),
  ).toBe(document.activeElement);
  expect(
    within(screen.getByRole("region", { name: "Job summary" })).getByRole(
      "cell",
      { name: "dev" },
    ),
  ).toBeTruthy();
  expect(requestedPaths(send)).toEqual([
    "/v1/jobs/a%252Fversions?namespace=dev",
    "/v1/jobs/a%252Fversions/versions?namespace=dev",
    "/v1/jobs/a%252Fversions/versions/1?namespace=dev",
    "/v1/jobs/a%252Fversions/dependents?namespace=dev",
  ]);

  cleanup();
  for (const router of routers.splice(0)) router.dispose();
  send.mockClear();
  renderApp("/ui/jobs/a%2Fversions/versions/1?namespace=dev");
  expect(
    await screen.findByRole("heading", {
      level: 1,
      name: "a/versions",
    }),
  ).toBe(document.activeElement);
  expect(screen.queryByText("Namespace: dev")).toBeNull();
  expect(new Set(requestedPaths(send))).toEqual(
    new Set([
      "/v1/jobs/a%2Fversions?namespace=dev",
      "/v1/jobs/a%2Fversions/versions?namespace=dev",
      "/v1/jobs/a%2Fversions/versions/1?namespace=dev",
      "/v1/jobs/a%2Fversions/dependents?namespace=dev",
    ]),
  );

  cleanup();
  for (const router of routers.splice(0)) router.dispose();
  send.mockClear();
  renderApp("/ui/jobs/a/versions/2?namespace=dev");
  expect(await screen.findByRole("heading", { level: 1, name: "a" })).toBe(
    document.activeElement,
  );
  expect(screen.queryByText("Namespace: dev")).toBeNull();
  expect(new Set(requestedPaths(send))).toEqual(
    new Set([
      "/v1/jobs/a?namespace=dev",
      "/v1/jobs/a/versions?namespace=dev",
      "/v1/jobs/a/versions/2?namespace=dev",
      "/v1/jobs/a/dependents?namespace=dev",
    ]),
  );
  expect(requestedPaths(send).some((path) => path.includes("/source"))).toBe(
    false,
  );
});

it("shows default prerequisites, filtered dependents and the job-wide reference table", async () => {
  const user = userEvent.setup();
  const send = fixture({
    jobs: { [key("dev", "database")]: job("database", "dev", 1, 2) },
    dependents: {
      [key("dev", "database")]: [
        { job_id: "catalog-api", version: 2, required_version: 1 },
        { job_id: "reports", version: 1, required_version: 2 },
        { job_id: "worker", version: 3, required_version: 1 },
      ],
    },
    versions: {
      [key("dev", "database", 1)]: version("database", "dev", 1, {
        label: "baseline",
        registered_at: "2026-12-15T14:30:00Z",
        is_default: true,
        dependencies: [{ job_id: "foundation", version: 2 }],
      }),
    },
  });
  vi.stubGlobal("fetch", send);
  renderApp("/ui/jobs/database?namespace=dev&q=cat");

  expect(
    await screen.findByRole("heading", { level: 1, name: "database" }),
  ).toBe(document.activeElement);
  const defaultVersion = screen.getByRole("region", {
    name: "Default version",
  });
  expect(within(defaultVersion).getByText("v1")).toBeTruthy();
  expect(within(defaultVersion).getByText("baseline")).toBeTruthy();
  expect(
    within(defaultVersion)
      .getByRole("link", { name: "View version" })
      .getAttribute("href"),
  ).toBe("/ui/jobs/database/versions/1?namespace=dev&q=cat");

  const dependsOn = within(defaultVersion).getByRole("region", {
    name: "Depends on",
  });
  expect(within(dependsOn).getByText("Depends on")).toBeTruthy();
  expect(
    within(dependsOn)
      .getByRole("link", { name: "foundation v2" })
      .getAttribute("href"),
  ).toBe("/ui/jobs/foundation/versions/2?namespace=dev&q=cat");

  const requiredBy = within(defaultVersion).getByRole("region", {
    name: "Required by",
  });
  expect(within(requiredBy).getByText("Required by")).toBeTruthy();
  expect(
    within(requiredBy)
      .getAllByRole("link")
      .map((link) => [link.textContent, link.getAttribute("href")]),
  ).toEqual([
    ["catalog-api v2", "/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat"],
    ["worker v3", "/ui/jobs/worker/versions/3?namespace=dev&q=cat"],
  ]);

  const toggle = screen.getByRole("button", {
    name: "Required by other jobs (all versions) (3)",
  });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await user.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  const table = screen.getByRole("table", { name: "Incoming references" });
  expect(
    within(table)
      .getAllByRole("link")
      .map((link) => [link.textContent, link.getAttribute("href")]),
  ).toEqual([
    ["catalog-api v2", "/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat"],
    ["database v1", "/ui/jobs/database/versions/1?namespace=dev&q=cat"],
    ["reports v1", "/ui/jobs/reports/versions/1?namespace=dev&q=cat"],
    ["database v2", "/ui/jobs/database/versions/2?namespace=dev&q=cat"],
    ["worker v3", "/ui/jobs/worker/versions/3?namespace=dev&q=cat"],
    ["database v1", "/ui/jobs/database/versions/1?namespace=dev&q=cat"],
  ]);
  expect(
    requestedPaths(send).filter((path) => path.includes("/dependents")),
  ).toEqual(["/v1/jobs/database/dependents?namespace=dev"]);
});

it("lists selected version prerequisites and locates dependents from one job-wide response", async () => {
  const user = userEvent.setup();
  const send = fixture({
    jobs: { [key("dev", "database")]: job("database", "dev", 2, 2) },
    histories: {
      [key("dev", "database")]: [
        summary(2, { is_default: true }),
        summary(1, { label: "legacy" }),
      ],
    },
    versions: {
      [key("dev", "database", 1)]: version("database", "dev", 1, {
        label: "legacy",
        dependencies: [
          { job_id: "foundation", version: 2 },
          { job_id: "metrics", version: 1 },
        ],
      }),
      [key("dev", "database", 2)]: version("database", "dev", 2, {
        is_default: true,
      }),
    },
    dependents: {
      [key("dev", "database")]: [
        { job_id: "catalog-api", version: 2, required_version: 1 },
        { job_id: "reports", version: 1, required_version: 2 },
        { job_id: "worker", version: 3, required_version: 1 },
      ],
    },
  });
  vi.stubGlobal("fetch", send);
  renderApp("/ui/jobs/database/versions/1?namespace=dev&q=cat");

  expect(
    await screen.findByRole("heading", { level: 1, name: "database" }),
  ).toBe(document.activeElement);
  let selected = screen.getByRole("region", { name: "Version details" });
  const dependsOn = within(selected).getByRole("region", {
    name: "Depends on",
  });
  expect(within(dependsOn).getByText("Depends on (2)")).toBeTruthy();
  expect(
    within(dependsOn)
      .getAllByRole("link")
      .map((link) => [link.textContent, link.getAttribute("href")]),
  ).toEqual([
    ["foundation v2", "/ui/jobs/foundation/versions/2?namespace=dev&q=cat"],
    ["metrics v1", "/ui/jobs/metrics/versions/1?namespace=dev&q=cat"],
  ]);
  const requiredBy = within(selected).getByRole("region", {
    name: "Required by",
  });
  expect(within(requiredBy).getByText("Required by (2)")).toBeTruthy();
  expect(
    within(requiredBy)
      .getAllByRole("link")
      .map((link) => [link.textContent, link.getAttribute("href")]),
  ).toEqual([
    ["catalog-api v2", "/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat"],
    ["worker v3", "/ui/jobs/worker/versions/3?namespace=dev&q=cat"],
  ]);
  expect(
    screen.queryByRole("button", { name: /Incoming references/ }),
  ).toBeNull();
  expect(
    requestedPaths(send).filter((path) => path.includes("/dependents")),
  ).toEqual(["/v1/jobs/database/dependents?namespace=dev"]);

  const history = screen.getByRole("region", { name: "Version history" });
  await user.click(within(history).getByRole("link", { name: /v2/ }));
  expect(
    await screen.findByRole("heading", { level: 1, name: "database" }),
  ).toBe(document.activeElement);
  selected = screen.getByRole("region", { name: "Version details" });
  const emptyDepends = within(selected).getByRole("region", {
    name: "Depends on",
  });
  expect(within(emptyDepends).getByText("Depends on (0)")).toBeTruthy();
  expect(within(emptyDepends).getByText("None")).toBeTruthy();
  const reportsOnly = within(selected).getByRole("region", {
    name: "Required by",
  });
  expect(within(reportsOnly).getByText("Required by (1)")).toBeTruthy();
  expect(
    within(reportsOnly)
      .getAllByRole("link")
      .map((link) => [link.textContent, link.getAttribute("href")]),
  ).toEqual([
    ["reports v1", "/ui/jobs/reports/versions/1?namespace=dev&q=cat"],
  ]);
  expect(
    requestedPaths(send).filter((path) => path.includes("/dependents")),
  ).toEqual(["/v1/jobs/database/dependents?namespace=dev"]);
});

it("encodes escaped job IDs in relationship links and API requests", async () => {
  const user = userEvent.setup();
  const send = fixture({
    jobs: { [key("dev", "svc/one")]: job("svc/one", "dev", 1, 1) },
    versions: {
      [key("dev", "svc/one", 1)]: version("svc/one", "dev", 1, {
        is_default: true,
        dependencies: [{ job_id: "a%2Fb", version: 2 }],
      }),
    },
    dependents: {
      [key("dev", "svc/one")]: [
        { job_id: "consumer/one%2Ftwo", version: 1, required_version: 1 },
      ],
    },
  });
  vi.stubGlobal("fetch", send);
  renderApp("/ui/jobs/svc%2Fone?namespace=dev&q=cat");

  expect(
    await screen.findByRole("heading", { level: 1, name: "svc/one" }),
  ).toBe(document.activeElement);
  const defaultVersion = screen.getByRole("region", {
    name: "Default version",
  });
  expect(
    within(within(defaultVersion).getByRole("region", { name: "Depends on" }))
      .getByRole("link", { name: "a%2Fb v2" })
      .getAttribute("href"),
  ).toBe("/ui/jobs/a%252Fb/versions/2?namespace=dev&q=cat");
  expect(
    within(within(defaultVersion).getByRole("region", { name: "Required by" }))
      .getByRole("link", { name: "consumer/one%2Ftwo v1" })
      .getAttribute("href"),
  ).toBe("/ui/jobs/consumer%2Fone%252Ftwo/versions/1?namespace=dev&q=cat");
  await user.click(
    screen.getByRole("button", {
      name: "Required by other jobs (all versions) (1)",
    }),
  );
  const table = screen.getByRole("table", { name: "Incoming references" });
  expect(
    within(table)
      .getAllByRole("link")
      .map((link) => [link.textContent, link.getAttribute("href")]),
  ).toEqual([
    [
      "consumer/one%2Ftwo v1",
      "/ui/jobs/consumer%2Fone%252Ftwo/versions/1?namespace=dev&q=cat",
    ],
    ["svc/one v1", "/ui/jobs/svc%2Fone/versions/1?namespace=dev&q=cat"],
  ]);
  expect(requestedPaths(send)).toEqual([
    "/v1/jobs/svc%2Fone?namespace=dev",
    "/v1/jobs/svc%2Fone/versions?namespace=dev",
    "/v1/jobs/svc%2Fone/versions/1?namespace=dev",
    "/v1/jobs/svc%2Fone/dependents?namespace=dev",
  ]);
});

it("distinguishes empty incoming references from a known zero total", async () => {
  const user = userEvent.setup();
  vi.stubGlobal(
    "fetch",
    fixture({
      jobs: { [key("dev", "database")]: job("database", "dev", 1, 1) },
      versions: {
        [key("dev", "database", 1)]: version("database", "dev", 1, {
          is_default: true,
        }),
      },
    }),
  );
  renderApp("/ui/jobs/database?namespace=dev");

  expect(
    await screen.findByRole("heading", { level: 1, name: "database" }),
  ).toBe(document.activeElement);
  const defaultVersion = screen.getByRole("region", {
    name: "Default version",
  });
  const requiredBy = within(defaultVersion).getByRole("region", {
    name: "Required by",
  });
  expect(within(requiredBy).getByText("Required by")).toBeTruthy();
  expect(within(requiredBy).getByText("None")).toBeTruthy();
  expect(within(requiredBy).queryByRole("alert")).toBeNull();
  expect(
    within(defaultVersion).getByRole("region", { name: "Depends on" })
      .textContent,
  ).toContain("None");

  const toggle = screen.getByRole("button", {
    name: "Required by other jobs (all versions) (0)",
  });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await user.click(toggle);
  const incoming = screen.getByRole("region", {
    name: "Required by other jobs (all versions)",
  });
  expect(within(incoming).getByText("No incoming references.")).toBeTruthy();
  expect(within(incoming).queryByRole("alert")).toBeNull();
});

it("keeps relationships usable when dependents fail and retries only that read", async () => {
  const user = userEvent.setup();
  const base = fixture({
    jobs: { [key("dev", "database")]: job("database", "dev", 1, 1) },
    versions: {
      [key("dev", "database", 1)]: version("database", "dev", 1, {
        is_default: true,
        dependencies: [{ job_id: "foundation", version: 2 }],
      }),
    },
    dependents: {
      [key("dev", "database")]: [
        { job_id: "catalog-api", version: 2, required_version: 1 },
      ],
    },
  });
  let dependentCalls = 0;
  const send = vi.fn(
    async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname.endsWith("/dependents")) {
        dependentCalls += 1;
        if (dependentCalls < 3)
          return Response.json(
            { code: "internal_error", message: "Dependents unavailable." },
            { status: 500 },
          );
      }
      return base(input, options);
    },
  );
  vi.stubGlobal("fetch", send);
  renderApp("/ui/jobs/database?namespace=dev");

  expect(
    await screen.findByRole("heading", { level: 1, name: "database" }),
  ).toBe(document.activeElement);
  expect(
    await screen.findAllByText(
      "Could not load incoming references. Dependents unavailable.",
    ),
  ).toHaveLength(2);
  const defaultVersion = screen.getByRole("region", {
    name: "Default version",
  });
  expect(
    within(
      within(defaultVersion).getByRole("region", { name: "Depends on" }),
    ).getByRole("link", { name: "foundation v2" }),
  ).toBeTruthy();
  const requiredBy = within(defaultVersion).getByRole("region", {
    name: "Required by",
  });
  expect(within(requiredBy).queryByText("None")).toBeNull();
  const toggle = screen.getByRole("button", {
    name: "Required by other jobs (all versions)",
  });
  expect(toggle.getAttribute("aria-expanded")).toBe("true");

  await user.click(
    within(requiredBy).getByRole("button", { name: "Retry required by" }),
  );
  await waitFor(() => expect(dependentCalls).toBe(2));
  expect(
    await within(requiredBy).findByRole("button", {
      name: "Retry required by",
    }),
  ).toBeTruthy();
  await user.click(
    screen.getByRole("button", { name: "Retry incoming references" }),
  );
  const incoming = screen.getByRole("region", {
    name: "Required by other jobs (all versions)",
  });
  const table = await within(incoming).findByRole("table", {
    name: "Incoming references",
  });
  expect(
    within(table).getByRole("link", { name: "catalog-api v2" }),
  ).toBeTruthy();
  expect(
    screen.getByRole("button", {
      name: "Required by other jobs (all versions) (1)",
    }),
  ).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(incoming));
  expect(dependentCalls).toBe(3);
  expect(
    requestedPaths(send).filter((path) => path.includes("/versions/1")),
  ).toHaveLength(1);
});

it("keeps selected version details usable when dependents fail", async () => {
  const user = userEvent.setup();
  const base = fixture({
    jobs: { [key("dev", "database")]: job("database", "dev", 2, 2) },
    histories: {
      [key("dev", "database")]: [summary(2, { is_default: true }), summary(1)],
    },
    versions: {
      [key("dev", "database", 2)]: version("database", "dev", 2, {
        label: "stable",
        is_default: true,
      }),
    },
    dependents: {
      [key("dev", "database")]: [
        { job_id: "reports", version: 1, required_version: 2 },
      ],
    },
  });
  let dependentCalls = 0;
  const send = vi.fn(
    async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname.endsWith("/dependents")) {
        dependentCalls += 1;
        if (dependentCalls === 1)
          return Response.json(
            { code: "internal_error", message: "Dependents unavailable." },
            { status: 500 },
          );
      }
      return base(input, options);
    },
  );
  vi.stubGlobal("fetch", send);
  renderApp("/ui/jobs/database/versions/2?namespace=dev");

  expect(
    await screen.findByRole("heading", { level: 1, name: "database" }),
  ).toBe(document.activeElement);
  expect(
    await screen.findByText(
      "Could not load incoming references. Dependents unavailable.",
    ),
  ).toBeTruthy();
  const selected = screen.getByRole("region", { name: "Version details" });
  expect(within(selected).getByText("stable")).toBeTruthy();
  const dependsOn = within(selected).getByRole("region", {
    name: "Depends on",
  });
  expect(within(dependsOn).getByText("Depends on (0)")).toBeTruthy();
  expect(within(dependsOn).getByText("None")).toBeTruthy();
  const requiredBy = within(selected).getByRole("region", {
    name: "Required by",
  });
  expect(within(requiredBy).getByText("Required by")).toBeTruthy();
  expect(within(requiredBy).queryByText("None")).toBeNull();
  await user.click(
    within(requiredBy).getByRole("button", { name: "Retry required by" }),
  );
  expect(
    await within(requiredBy).findByRole("link", { name: "reports v1" }),
  ).toBeTruthy();
  expect(within(requiredBy).getByText("Required by (1)")).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(requiredBy));
  expect(dependentCalls).toBe(2);
  expect(
    requestedPaths(send).filter((path) => path.includes("/versions/2")),
  ).toHaveLength(1);
});

it("moves history into an expandable section above selected details on narrow screens", async () => {
  const user = userEvent.setup();
  vi.stubGlobal("matchMedia", stubMatchMedia(true));
  vi.stubGlobal(
    "fetch",
    fixture({
      jobs: { [key("dev", "catalog-api")]: job("catalog-api", "dev", 2, 2) },
      histories: {
        [key("dev", "catalog-api")]: [
          summary(2, { is_default: true }),
          summary(1),
        ],
      },
      versions: {
        [key("dev", "catalog-api", 2)]: version("catalog-api", "dev", 2, {
          is_default: true,
          dependencies: [{ job_id: "database", version: 1 }],
        }),
      },
      dependents: {
        [key("dev", "catalog-api")]: [
          { job_id: "gateway", version: 1, required_version: 2 },
        ],
      },
    }),
  );
  renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const toggle = screen.getByRole("button", { name: "History" });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  const selected = screen.getByRole("region", { name: "Version details" });
  expect(selected).toBeTruthy();
  expect(
    within(
      within(selected).getByRole("region", { name: "Depends on" }),
    ).getByRole("link", { name: "database v1" }),
  ).toBeTruthy();
  expect(
    within(
      within(selected).getByRole("region", { name: "Required by" }),
    ).getByRole("link", { name: "gateway v1" }),
  ).toBeTruthy();
  await user.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(
    within(screen.getByRole("region", { name: "Version history" }))
      .getAllByRole("link")
      .map((link) => link.textContent),
  ).toEqual([expect.stringContaining("v2"), expect.stringContaining("v1")]);
});

it("formats single-digit UTC days and exposes the original timestamp", async () => {
  vi.stubGlobal(
    "fetch",
    fixture({
      jobs: { [key("dev", "catalog-api")]: job("catalog-api", "dev", 1, 1) },
      versions: {
        [key("dev", "catalog-api", 1)]: version("catalog-api", "dev", 1, {
          registered_at: "2026-12-05T23:30:00Z",
          is_default: true,
        }),
      },
    }),
  );
  renderApp("/ui/jobs/catalog-api?namespace=dev");

  const details = await screen.findByRole("region", {
    name: "Default version",
  });
  const time = details.querySelector("time")!;
  expect(time.getAttribute("datetime")).toBe("2026-12-05T23:30:00Z");
  expect(time.getAttribute("title")).toBe("2026-12-05T23:30:00Z");
  expect(time.textContent).toBe("5 Dec 2026");
});

it("disables version navigation when job metadata is missing on a version route", async () => {
  const send = fixture({});
  vi.stubGlobal("fetch", send);
  renderApp("/ui/jobs/missing/versions/2?namespace=dev");

  expect(
    await screen.findByRole("heading", { level: 1, name: "missing" }),
  ).toBe(document.activeElement);
  expect(screen.getByText("Job not found in namespace “dev”.")).toBeTruthy();
  const nav = screen.getByRole("navigation", { name: "Job sections" });
  expect(within(nav).queryByRole("link", { name: "Versions" })).toBeNull();
  const versions = within(nav).getByText("Versions", {
    selector: "[aria-disabled]",
  });
  expect(versions.getAttribute("aria-disabled")).toBe("true");
  expect(versions.getAttribute("aria-current")).toBe("page");
  expect(
    within(nav)
      .getByRole("link", { name: "Overview" })
      .getAttribute("aria-current"),
  ).toBeNull();
  expect(
    within(nav).getByRole("link", { name: "Overview" }).getAttribute("href"),
  ).toBe("/ui/jobs/missing?namespace=dev");
  expect(requestedPaths(send)).toEqual(["/v1/jobs/missing?namespace=dev"]);
});

it("confirms a new default, refreshes metadata and keeps the selected version and address", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 2,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: null },
      { version: 2, label: "stable" },
    ],
  });
  vi.stubGlobal("fetch", store.send);
  renderApp("/ui/jobs/catalog-api/versions/1?namespace=dev&q=cat");

  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  let selected = screen.getByRole("region", { name: "Version details" });
  expect(
    within(selected).getByRole("button", { name: "Add label" }),
  ).toBeTruthy();
  await user.click(
    within(selected).getByRole("button", { name: "Make default" }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Make v1 the default?",
  });
  expect(within(dialog).getByText("Namespace: dev")).toBeTruthy();
  expect(within(dialog).getByText("Job ID: catalog-api")).toBeTruthy();
  expect(within(dialog).getByText("Current default: v2")).toBeTruthy();
  expect(within(dialog).getByText("Proposed default: v1")).toBeTruthy();
  expect(
    within(dialog).getByText(
      /Future starts that omit a version will use v1\. Existing dependency pins and running workloads stay unchanged\./,
    ),
  ).toBeTruthy();
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(store.writes).toEqual([]);

  await user.click(
    within(selected).getByRole("button", { name: "Make default" }),
  );
  const confirmation = await screen.findByRole("dialog", {
    name: "Make v1 the default?",
  });
  await user.click(
    within(confirmation).getByRole("button", { name: "Make default" }),
  );
  await waitFor(() =>
    expect(store.writes).toEqual([
      {
        method: "PUT",
        path: "/v1/jobs/catalog-api/default?namespace=dev",
        body: { version: 1, modify_index: 2 },
      },
    ]),
  );
  expect(
    await screen.findByText(
      /Made catalog-api v1 the default in namespace dev\. Future starts that omit a version will use v1\. Existing dependency pins and running workloads were unchanged\./,
    ),
  ).toBeTruthy();
  await waitFor(() => {
    const history = screen.getByRole("region", { name: "Version history" });
    expect(
      within(history).getByRole("link", { name: /v1/ }).textContent,
    ).toContain("Default");
    expect(
      within(history).getByRole("link", { name: /v2/ }).textContent,
    ).not.toContain("Default");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  selected = screen.getByRole("region", { name: "Version details" });
  expect(within(selected).getByText("Default")).toBeTruthy();
  expect(
    within(selected).queryByRole("button", { name: "Make default" }),
  ).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(selected));
  expect(locationNow()).toBe(
    "/ui/jobs/catalog-api/versions/1?namespace=dev&q=cat",
  );
  const paths = requestedPaths(store.send);
  expect(
    paths.filter((path) => path === "/v1/jobs/catalog-api?namespace=dev"),
  ).toHaveLength(2);
  expect(
    paths.filter(
      (path) => path === "/v1/jobs/catalog-api/versions?namespace=dev",
    ),
  ).toHaveLength(2);
  expect(paths.some((path) => path.includes("/source"))).toBe(false);

  await user.click(
    within(screen.getByRole("navigation", { name: "Job sections" })).getByRole(
      "link",
      { name: "Overview" },
    ),
  );
  await waitFor(() =>
    expect(locationNow()).toBe("/ui/jobs/catalog-api?namespace=dev&q=cat"),
  );
  const overviewDefault = await screen.findByRole("region", {
    name: "Default version",
  });
  await waitFor(() =>
    expect(within(overviewDefault).getByText("v1")).toBeTruthy(),
  );
});

it("adds, edits and clears a label inline while rejecting blank labels", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 1,
    versionOptions: [
      { version: 1, label: null },
      { version: 2, label: "legacy" },
    ],
  });
  vi.stubGlobal("fetch", store.send);
  renderApp("/ui/jobs/catalog-api/versions/1?namespace=dev");

  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  let selected = screen.getByRole("region", { name: "Version details" });
  expect(
    within(selected).queryByRole("button", { name: "Make default" }),
  ).toBeNull();
  await user.click(within(selected).getByRole("button", { name: "Add label" }));
  let input = screen.getByRole("textbox", {
    name: "Version label",
  }) as HTMLInputElement;
  expect(document.activeElement).toBe(input);
  expect(screen.queryByRole("button", { name: "Remove label" })).toBeNull();
  await user.type(input, "   ");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(store.writes).toEqual([]);
  expect(screen.getByText("Enter a label before saving.")).toBeTruthy();
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(input);

  await user.clear(input);
  await user.type(input, "  stable  ");
  await user.keyboard("{Enter}");
  await waitFor(() =>
    expect(store.writes).toEqual([
      {
        method: "PUT",
        path: "/v1/jobs/catalog-api/versions/1/label?namespace=dev",
        body: { label: "stable", modify_index: 1 },
      },
    ]),
  );
  expect(
    await screen.findByText(
      /Set the label for catalog-api v1 in namespace dev to “stable”\./,
    ),
  ).toBeTruthy();
  await waitFor(() => {
    selected = screen.getByRole("region", { name: "Version details" });
    expect(within(selected).getByText("stable")).toBeTruthy();
    const history = screen.getByRole("region", { name: "Version history" });
    expect(
      within(history).getByRole("link", { name: /v1/ }).textContent,
    ).toContain("stable");
  });
  const edit = within(selected).getByRole("button", { name: "Edit label" });
  await waitFor(() => expect(document.activeElement).toBe(edit));
  expect(
    within(selected).queryByRole("button", { name: "Add label" }),
  ).toBeNull();
  await user.click(edit);
  input = screen.getByRole("textbox", {
    name: "Version label",
  }) as HTMLInputElement;
  expect(input.value).toBe("stable");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
  await waitFor(() =>
    expect(document.activeElement).toBe(
      within(selected).getByRole("button", { name: "Edit label" }),
    ),
  );

  await user.click(
    within(selected).getByRole("button", { name: "Edit label" }),
  );
  input = screen.getByRole("textbox", {
    name: "Version label",
  }) as HTMLInputElement;
  await user.clear(input);
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(
    screen.getByText(
      "Enter a label, or use Remove label to clear the existing label.",
    ),
  ).toBeTruthy();
  expect(store.writes).toHaveLength(1);
  await user.click(screen.getByRole("button", { name: "Remove label" }));
  await waitFor(() =>
    expect(store.writes).toEqual([
      {
        method: "PUT",
        path: "/v1/jobs/catalog-api/versions/1/label?namespace=dev",
        body: { label: "stable", modify_index: 1 },
      },
      {
        method: "PUT",
        path: "/v1/jobs/catalog-api/versions/1/label?namespace=dev",
        body: { label: null, modify_index: 2 },
      },
    ]),
  );
  expect(
    await screen.findByText(
      /Removed the label from catalog-api v1 in namespace dev\./,
    ),
  ).toBeTruthy();
  await waitFor(() => {
    selected = screen.getByRole("region", { name: "Version details" });
    expect(
      within(selected).getByRole("button", { name: "Add label" }),
    ).toBeTruthy();
    expect(
      within(selected).queryByRole("button", { name: "Remove label" }),
    ).toBeNull();
    const history = screen.getByRole("region", { name: "Version history" });
    expect(
      within(history).getByRole("link", { name: /v1/ }).textContent,
    ).not.toContain("stable");
  });
});

it("cancels label edits with Escape and prevents duplicate saves while pending", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 1,
    versionOptions: [{ version: 1, label: null }],
  });
  const gate = deferred();
  const requestStarted = deferred();
  let puts = 0;
  const baseSend = store.send;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      if (options?.method === "PUT") {
        puts += 1;
        if (puts === 1) {
          requestStarted.resolve();
          await gate.promise;
        }
      }
      return baseSend(input, options);
    }),
  );
  renderApp("/ui/jobs/catalog-api/versions/1?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const selected = screen.getByRole("region", { name: "Version details" });

  await user.click(within(selected).getByRole("button", { name: "Add label" }));
  await user.type(
    screen.getByRole("textbox", { name: "Version label" }),
    "ignored",
  );
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
  await waitFor(() =>
    expect(document.activeElement).toBe(
      within(selected).getByRole("button", { name: "Add label" }),
    ),
  );
  expect(puts).toBe(0);

  await user.click(within(selected).getByRole("button", { name: "Add label" }));
  await user.type(
    screen.getByRole("textbox", { name: "Version label" }),
    "from button",
  );
  await user.tab();
  expect(document.activeElement).toBe(
    within(selected).getByRole("button", { name: "Save" }),
  );
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
  await waitFor(() =>
    expect(document.activeElement).toBe(
      within(selected).getByRole("button", { name: "Add label" }),
    ),
  );
  expect(puts).toBe(0);

  await user.click(within(selected).getByRole("button", { name: "Add label" }));
  await user.type(
    screen.getByRole("textbox", { name: "Version label" }),
    "  candidate  ",
  );
  await user.keyboard("{Enter}");
  await requestStarted.promise;
  expect(
    (screen.getByRole("button", { name: "Actions" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  const save = within(selected).getByRole("button", { name: "Save" });
  expect((save as HTMLButtonElement).disabled).toBe(true);
  expect(
    (
      within(selected).getByRole("button", {
        name: "Cancel",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  await user.keyboard("{Enter}");
  expect(puts).toBe(1);
  await user.click(screen.getByRole("link", { name: "Versions (1)" }));
  expect(
    screen.queryByRole("dialog", { name: "Update in progress" }),
  ).toBeNull();
  expect(locationNow()).toBe("/ui/jobs/catalog-api/versions/1?namespace=dev");
  await user.click(screen.getByRole("link", { name: "Overview" }));
  expect(
    await screen.findByRole("dialog", { name: "Update in progress" }),
  ).toBeTruthy();
  expect(locationNow()).toBe("/ui/jobs/catalog-api/versions/1?namespace=dev");
  await user.click(screen.getByRole("button", { name: "Stay here" }));
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Update in progress" }),
    ).toBeNull(),
  );
  gate.resolve();
  await waitFor(() =>
    expect(store.writes).toEqual([
      {
        method: "PUT",
        path: "/v1/jobs/catalog-api/versions/1/label?namespace=dev",
        body: { label: "candidate", modify_index: 1 },
      },
    ]),
  );
  expect(puts).toBe(1);
  expect(
    await screen.findByText(
      /Set the label for catalog-api v1 in namespace dev to “candidate”\./,
    ),
  ).toBeTruthy();
});

it("preserves a stale label draft and refreshes newer changes before requiring another save", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: null },
      { version: 2, label: "stable" },
    ],
  });
  vi.stubGlobal("fetch", store.send);
  renderApp("/ui/jobs/catalog-api/versions/1?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  store.updateDefaultExternally(2);
  store.updateLabelExternally(1, "newer");

  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(within(selected).getByRole("button", { name: "Add label" }));
  let input = screen.getByRole("textbox", {
    name: "Version label",
  }) as HTMLInputElement;
  await user.type(input, "fresh");
  await user.click(screen.getByRole("button", { name: "Save" }));

  expect(
    await screen.findByText("The job changed before your label was saved."),
  ).toBeTruthy();
  await waitFor(() =>
    expect(
      screen.getByText(/The current label for catalog-api v1 is “newer”/),
    ).toBeTruthy(),
  );
  expect(store.writes).toHaveLength(1);
  expect(store.writes[0].body).toEqual({
    label: "fresh",
    modify_index: 2,
  });
  input = screen.getByRole("textbox", {
    name: "Version label",
  }) as HTMLInputElement;
  expect(input.value).toBe("fresh");
  expect(input.disabled).toBe(false);
  const warning = screen
    .getByText("The job changed before your label was saved.")
    .closest('[role="alert"]')!;
  expect(warning.textContent).toContain("Your draft is preserved.");
  expect(warning.textContent).toContain("choose Save again");
  await waitFor(() => expect(document.activeElement).toBe(warning));
  const history = screen.getByRole("region", { name: "Version history" });
  await waitFor(() => {
    expect(
      within(history).getByRole("link", { name: /v2/ }).textContent,
    ).toContain("Default");
    expect(
      within(history).getByRole("link", { name: /v1/ }).textContent,
    ).not.toContain("Default");
  });
  expect(
    within(screen.getByRole("region", { name: "Version details" })).queryByText(
      "Default",
    ),
  ).toBeNull();
  expect(store.writes).toHaveLength(1);

  await user.click(
    within(screen.getByRole("region", { name: "Version details" })).getByRole(
      "button",
      { name: "Save" },
    ),
  );
  await waitFor(() =>
    expect(store.writes).toEqual([
      {
        method: "PUT",
        path: "/v1/jobs/catalog-api/versions/1/label?namespace=dev",
        body: { label: "fresh", modify_index: 2 },
      },
      {
        method: "PUT",
        path: "/v1/jobs/catalog-api/versions/1/label?namespace=dev",
        body: { label: "fresh", modify_index: 4 },
      },
    ]),
  );
  expect(
    await screen.findByText(
      /Set the label for catalog-api v1 in namespace dev to “fresh”\./,
    ),
  ).toBeTruthy();
  await waitFor(() => {
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(
      within(screen.getByRole("region", { name: "Version details" })).getByText(
        "fresh",
      ),
    ).toBeTruthy();
    expect(
      within(history).getByRole("link", { name: /v2/ }).textContent,
    ).toContain("Default");
  });
  expect(store.currentJob().default_version).toBe(2);
  expect(
    requestedPaths(store.send).some((path) => path.includes("/source")),
  ).toBe(false);
});

it("refreshes a stale default confirmation and requires fresh confirmation", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: null },
      { version: 2, label: null },
      { version: 3, label: null },
    ],
  });
  vi.stubGlobal("fetch", store.send);
  renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  store.updateDefaultExternally(3);

  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(
    within(selected).getByRole("button", { name: "Make default" }),
  );
  let dialog = await screen.findByRole("dialog", {
    name: "Make v2 the default?",
  });
  expect(within(dialog).getByText("Current default: v1")).toBeTruthy();
  await user.click(
    within(dialog).getByRole("button", { name: "Make default" }),
  );
  await waitFor(() =>
    expect(
      screen.getByText(
        /The latest default is now v3, and the details were refreshed\. Review them and confirm again to make v2 the default\./,
      ),
    ).toBeTruthy(),
  );
  expect(store.writes).toHaveLength(1);
  expect(store.writes[0].body).toEqual({ version: 2, modify_index: 2 });
  dialog = screen.getByRole("dialog", { name: "Make v2 the default?" });
  expect(within(dialog).getByText("Current default: v3")).toBeTruthy();
  expect(within(dialog).getByText("Proposed default: v2")).toBeTruthy();
  const confirm = within(dialog).getByRole("button", {
    name: "Make default",
  }) as HTMLButtonElement;
  await waitFor(() => expect(confirm.disabled).toBe(false));
  await user.click(confirm);
  await waitFor(() =>
    expect(store.writes).toEqual([
      {
        method: "PUT",
        path: "/v1/jobs/catalog-api/default?namespace=dev",
        body: { version: 2, modify_index: 2 },
      },
      {
        method: "PUT",
        path: "/v1/jobs/catalog-api/default?namespace=dev",
        body: { version: 2, modify_index: 3 },
      },
    ]),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(
    await screen.findByText(
      /Made catalog-api v2 the default in namespace dev\./,
    ),
  ).toBeTruthy();
  await waitFor(() => {
    const history = screen.getByRole("region", { name: "Version history" });
    expect(
      within(history).getByRole("link", { name: /v2/ }).textContent,
    ).toContain("Default");
    expect(
      within(history).getByRole("link", { name: /v3/ }).textContent,
    ).not.toContain("Default");
    expect(
      within(screen.getByRole("region", { name: "Version details" })).getByText(
        "Default",
      ),
    ).toBeTruthy();
  });
  expect(locationNow()).toBe("/ui/jobs/catalog-api/versions/2?namespace=dev");
});

it("refreshes after an unknown label outcome without replaying the write", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 1,
    versionOptions: [{ version: 1, label: null }],
  });
  let puts = 0;
  const gate = deferred();
  const requestStarted = deferred();
  let delayRefresh = false;
  const baseSend = store.send;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (method === "PUT") {
        puts += 1;
        if (puts === 1) {
          delayRefresh = true;
          return Response.json(
            { code: "internal_error", message: "The registry failed." },
            { status: 500 },
          );
        }
      }
      if (
        method === "GET" &&
        delayRefresh &&
        url.pathname === "/v1/jobs/catalog-api"
      ) {
        delayRefresh = false;
        requestStarted.resolve();
        await gate.promise;
      }
      return baseSend(input, options);
    }),
  );
  renderApp("/ui/jobs/catalog-api/versions/1?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(within(selected).getByRole("button", { name: "Add label" }));
  await user.type(
    screen.getByRole("textbox", { name: "Version label" }),
    "risky",
  );
  await user.click(screen.getByRole("button", { name: "Save" }));
  await requestStarted.promise;
  expect(
    await screen.findByText(
      "The label change may have succeeded. Refreshing the latest job details…",
    ),
  ).toBeTruthy();
  gate.resolve();

  expect(
    await screen.findByText("The label change may have succeeded."),
  ).toBeTruthy();
  await waitFor(() =>
    expect(
      screen.getByText(/The current label for catalog-api v1 is none/),
    ).toBeTruthy(),
  );
  expect(puts).toBe(1);
  expect(store.writes).toEqual([]);
  const input = screen.getByRole("textbox", {
    name: "Version label",
  }) as HTMLInputElement;
  expect(input.value).toBe("risky");
  expect(input.disabled).toBe(false);
  const save = within(
    screen.getByRole("region", { name: "Version details" }),
  ).getByRole("button", { name: "Save" }) as HTMLButtonElement;
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
  await waitFor(() =>
    expect(store.writes).toEqual([
      {
        method: "PUT",
        path: "/v1/jobs/catalog-api/versions/1/label?namespace=dev",
        body: { label: "risky", modify_index: 1 },
      },
    ]),
  );
  expect(puts).toBe(2);
  expect(
    await screen.findByText(
      /Set the label for catalog-api v1 in namespace dev to “risky”\./,
    ),
  ).toBeTruthy();
});

it("requires fresh confirmation after an unknown default outcome that did not commit", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: null },
      { version: 2, label: null },
    ],
  });
  let puts = 0;
  const baseSend = store.send;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      if (options?.method === "PUT" && String(input).includes("/default")) {
        puts += 1;
        if (puts === 1)
          return Response.json(
            { code: "internal_error", message: "The registry failed." },
            { status: 500 },
          );
      }
      return baseSend(input, options);
    }),
  );
  renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(
    within(selected).getByRole("button", { name: "Make default" }),
  );
  let dialog = await screen.findByRole("dialog", {
    name: "Make v2 the default?",
  });
  await user.click(
    within(dialog).getByRole("button", { name: "Make default" }),
  );
  expect(
    await screen.findByText(
      /The default change may have succeeded\. The latest default is v1\. Check the refreshed details and confirm again only if you still want to make v2 the default\./,
    ),
  ).toBeTruthy();
  expect(puts).toBe(1);
  expect(store.writes).toEqual([]);
  dialog = screen.getByRole("dialog", { name: "Make v2 the default?" });
  expect(within(dialog).getByText("Current default: v1")).toBeTruthy();
  expect(within(dialog).getByText("Proposed default: v2")).toBeTruthy();
  const confirm = within(dialog).getByRole("button", {
    name: "Make default",
  }) as HTMLButtonElement;
  await waitFor(() => expect(confirm.disabled).toBe(false));
  await user.click(confirm);
  await waitFor(() =>
    expect(store.writes).toEqual([
      {
        method: "PUT",
        path: "/v1/jobs/catalog-api/default?namespace=dev",
        body: { version: 2, modify_index: 2 },
      },
    ]),
  );
  expect(puts).toBe(2);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(
    await screen.findByText(
      /Made catalog-api v2 the default in namespace dev\./,
    ),
  ).toBeTruthy();
});

it("shows an already-default result after an unknown default outcome that committed", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: null },
      { version: 2, label: null },
    ],
  });
  let puts = 0;
  const baseSend = store.send;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      if (options?.method === "PUT" && String(input).includes("/default")) {
        puts += 1;
        if (puts === 1) {
          const response = await baseSend(input, options);
          expect(response.status).toBe(204);
          return Response.json(
            { code: "internal_error", message: "The registry failed." },
            { status: 500 },
          );
        }
      }
      return baseSend(input, options);
    }),
  );
  renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(
    within(selected).getByRole("button", { name: "Make default" }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Make v2 the default?",
  });
  await user.click(
    within(dialog).getByRole("button", { name: "Make default" }),
  );
  const alreadyDefault = await screen.findByRole("dialog", {
    name: "Version v2 is already the default",
  });
  expect(
    within(alreadyDefault).getByText(
      /Version v2 is now the default\. The latest details were refreshed\./,
    ),
  ).toBeTruthy();
  expect(puts).toBe(1);
  expect(store.writes).toHaveLength(1);
  await user.click(
    within(alreadyDefault).getByRole("button", { name: "Close" }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("region", { name: "Version details" }),
    ),
  );
  expect(
    within(screen.getByRole("region", { name: "Version history" })).getByRole(
      "link",
      { name: /v2/ },
    ).textContent,
  ).toContain("Default");
  expect(puts).toBe(1);
  expect(store.currentJob().default_version).toBe(2);
});

it.each(["Cancel", "Escape"] as const)(
  "restores focus when an already-default result is dismissed with %s",
  async (dismiss) => {
    const user = userEvent.setup();
    const store = editableFixture({
      defaultVersion: 1,
      modifyIndex: 2,
      versionOptions: [
        { version: 1, label: null },
        { version: 2, label: null },
      ],
    });
    let puts = 0;
    const baseSend = store.send;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
        if (options?.method === "PUT" && String(input).includes("/default")) {
          puts += 1;
          if (puts === 1) {
            const response = await baseSend(input, options);
            expect(response.status).toBe(204);
            return Response.json(
              { code: "internal_error", message: "The registry failed." },
              { status: 500 },
            );
          }
        }
        return baseSend(input, options);
      }),
    );
    renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev");
    await screen.findByRole("heading", { level: 1, name: "catalog-api" });
    const selected = screen.getByRole("region", { name: "Version details" });
    await user.click(
      within(selected).getByRole("button", { name: "Make default" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Make v2 the default?",
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Make default" }),
    );
    const alreadyDefault = await screen.findByRole("dialog", {
      name: "Version v2 is already the default",
    });
    if (dismiss === "Cancel")
      await user.click(
        within(alreadyDefault).getByRole("button", { name: "Cancel" }),
      );
    else await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("region", { name: "Version details" }),
      ),
    );
    expect(puts).toBe(1);
  },
);

it("keeps the label draft when the server confirms a rejected update", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 1,
    versionOptions: [{ version: 1, label: null }],
  });
  let puts = 0;
  const baseSend = store.send;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      if (options?.method === "PUT") {
        puts += 1;
        return Response.json(
          { code: "version_not_found", message: "Version missing." },
          { status: 404 },
        );
      }
      return baseSend(input, options);
    }),
  );
  renderApp("/ui/jobs/catalog-api/versions/1?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(within(selected).getByRole("button", { name: "Add label" }));
  const input = screen.getByRole("textbox", {
    name: "Version label",
  }) as HTMLInputElement;
  await user.type(input, "kept draft");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Version missing.")).toBeTruthy();
  expect(puts).toBe(1);
  expect(store.writes).toEqual([]);
  expect(input.value).toBe("kept draft");
  expect(input.disabled).toBe(false);
  expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
});

it("focuses a confirmed label rejection after a blocked navigation and preserves the draft", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 1,
    versionOptions: [{ version: 1, label: null }],
  });
  let puts = 0;
  const gate = deferred();
  const requestStarted = deferred();
  const baseSend = store.send;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      if (options?.method === "PUT") {
        puts += 1;
        requestStarted.resolve();
        await gate.promise;
        return Response.json(
          { code: "invalid_request", message: "Label rejected." },
          { status: 400 },
        );
      }
      return baseSend(input, options);
    }),
  );
  renderApp("/ui/jobs/catalog-api/versions/1?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(within(selected).getByRole("button", { name: "Add label" }));
  const input = screen.getByRole("textbox", {
    name: "Version label",
  }) as HTMLInputElement;
  await user.type(input, "kept after rejection");
  await user.click(within(selected).getByRole("button", { name: "Save" }));
  await requestStarted.promise;
  await user.click(screen.getByRole("link", { name: "Overview" }));
  expect(
    await screen.findByRole("dialog", { name: "Update in progress" }),
  ).toBeTruthy();
  expect(locationNow()).toBe("/ui/jobs/catalog-api/versions/1?namespace=dev");

  gate.resolve();
  const error = await screen.findByText("Label rejected.");
  const alert = error.closest('[role="alert"]')!;
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Update in progress" }),
    ).toBeNull(),
  );
  await waitFor(() => expect(document.activeElement).toBe(alert));
  expect(locationNow()).toBe("/ui/jobs/catalog-api/versions/1?namespace=dev");
  expect(input.value).toBe("kept after rejection");
  expect(input.disabled).toBe(false);
  expect(
    within(selected).getByRole<HTMLButtonElement>("button", { name: "Save" })
      .disabled,
  ).toBe(false);
  expect(puts).toBe(1);
  expect(store.writes).toEqual([]);
});

it("shows a confirmed rejection in the default dialog and keeps it open", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: null },
      { version: 2, label: null },
    ],
  });
  let puts = 0;
  const baseSend = store.send;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      if (options?.method === "PUT" && String(input).includes("/default")) {
        puts += 1;
        return Response.json(
          { code: "version_not_found", message: "Version missing." },
          { status: 404 },
        );
      }
      return baseSend(input, options);
    }),
  );
  renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(
    within(selected).getByRole("button", { name: "Make default" }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Make v2 the default?",
  });
  await user.click(
    within(dialog).getByRole("button", { name: "Make default" }),
  );
  expect(await within(dialog).findByText("Version missing.")).toBeTruthy();
  expect(puts).toBe(1);
  expect(store.writes).toEqual([]);
  expect(within(dialog).getByText("Current default: v1")).toBeTruthy();
  expect(within(dialog).getByText("Proposed default: v2")).toBeTruthy();
  expect(
    (
      within(dialog).getByRole("button", {
        name: "Make default",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(false);
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it.each(["job", "version"] as const)(
  "preserves a label draft when the %s refresh fails during conflict recovery",
  async (failedRead) => {
    const user = userEvent.setup();
    const store = editableFixture({
      defaultVersion: 1,
      modifyIndex: 2,
      versionOptions: [
        { version: 1, label: "baseline" },
        { version: 2, label: "stable" },
      ],
    });
    let externalUpdate = false;
    let failRecovery = false;
    let failedOnce = false;
    const baseSend = store.send;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
        const url = new URL(String(input), "http://localhost");
        const method = options?.method ?? "GET";
        if (
          method === "PUT" &&
          url.pathname.endsWith("/label") &&
          !externalUpdate
        ) {
          externalUpdate = true;
          store.updateLabelExternally(1, "newer");
          failRecovery = true;
        }
        if (method === "GET" && failRecovery && !failedOnce) {
          const matches =
            failedRead === "job"
              ? url.pathname === "/v1/jobs/catalog-api"
              : url.pathname === "/v1/jobs/catalog-api/versions/1";
          if (matches) {
            failedOnce = true;
            return Response.json(
              {
                code: "internal_error",
                message: `${failedRead} refresh unavailable.`,
              },
              { status: 500 },
            );
          }
        }
        return baseSend(input, options);
      }),
    );
    renderApp("/ui/jobs/catalog-api/versions/1?namespace=dev");
    await screen.findByRole("heading", { level: 1, name: "catalog-api" });
    const selected = screen.getByRole("region", {
      name: "Version details",
    });
    await user.click(
      within(selected).getByRole("button", { name: "Edit label" }),
    );
    const draft = screen.getByRole("textbox", {
      name: "Version label",
    }) as HTMLInputElement;
    await user.clear(draft);
    await user.type(draft, "fresh");
    await user.click(within(selected).getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText(
        /Could not refresh the latest job details\. The previous details are still shown\./,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("The latest job details could not be refreshed."),
    ).toBeTruthy();
    expect(screen.queryByText(/The latest details are shown/)).toBeNull();
    expect(screen.queryByText(/current label.*none/i)).toBeNull();
    expect(draft.value).toBe("fresh");
    expect(draft.disabled).toBe(true);
    expect(store.writes).toHaveLength(1);
    expect(store.writes[0].body).toEqual({
      label: "fresh",
      modify_index: 2,
    });

    await user.click(screen.getByRole("button", { name: "Retry refresh" }));
    await waitFor(() =>
      expect(
        screen.queryByText(/The previous details are still shown/),
      ).toBeNull(),
    );
    expect(
      await screen.findByText(
        /The latest details are shown\. The current label for catalog-api v1 is “newer”\. Your draft is preserved\./,
      ),
    ).toBeTruthy();
    expect(draft.value).toBe("fresh");
    await waitFor(() => expect(draft.disabled).toBe(false));
    await user.click(
      within(screen.getByRole("region", { name: "Version details" })).getByRole(
        "button",
        { name: "Save" },
      ),
    );
    await waitFor(() =>
      expect(store.writes).toEqual([
        {
          method: "PUT",
          path: "/v1/jobs/catalog-api/versions/1/label?namespace=dev",
          body: { label: "fresh", modify_index: 2 },
        },
        {
          method: "PUT",
          path: "/v1/jobs/catalog-api/versions/1/label?namespace=dev",
          body: { label: "fresh", modify_index: 3 },
        },
      ]),
    );
    expect(
      await screen.findByText(
        /Set the label for catalog-api v1 in namespace dev to “fresh”\./,
      ),
    ).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(
        within(
          screen.getByRole("region", { name: "Version details" }),
        ).getByText("fresh"),
      ).toBeTruthy();
    });
  },
);

it("preserves the default review when recovery refresh fails and retries it", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: null },
      { version: 2, label: null },
      { version: 3, label: null },
    ],
  });
  let externalUpdate = false;
  let failRecovery = false;
  let failedOnce = false;
  const baseSend = store.send;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (
        method === "PUT" &&
        url.pathname.endsWith("/default") &&
        !externalUpdate
      ) {
        externalUpdate = true;
        store.updateDefaultExternally(3);
        failRecovery = true;
      }
      if (
        method === "GET" &&
        failRecovery &&
        !failedOnce &&
        url.pathname === "/v1/jobs/catalog-api"
      ) {
        failedOnce = true;
        return Response.json(
          { code: "internal_error", message: "Job refresh unavailable." },
          { status: 500 },
        );
      }
      return baseSend(input, options);
    }),
  );
  renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(
    within(selected).getByRole("button", { name: "Make default" }),
  );
  let dialog = await screen.findByRole("dialog", {
    name: "Make v2 the default?",
  });
  await user.click(
    within(dialog).getByRole("button", { name: "Make default" }),
  );
  expect(
    await within(dialog).findByText(
      /latest job details could not be refreshed/i,
    ),
  ).toBeTruthy();
  expect(
    within(dialog).getByText(
      /Could not refresh job metadata\. Job refresh unavailable\./,
    ),
  ).toBeTruthy();
  expect(within(dialog).getByText("Current default: v1")).toBeTruthy();
  expect(within(dialog).getByText("Proposed default: v2")).toBeTruthy();
  expect(
    (
      within(dialog).getByRole("button", {
        name: "Make default",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(
    (
      within(dialog).getByRole("button", {
        name: "Cancel",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(false);
  expect(store.writes).toHaveLength(1);

  await user.click(
    within(dialog).getByRole("button", { name: "Retry refresh" }),
  );
  await waitFor(() =>
    expect(
      within(dialog).queryByText(/latest job details could not be refreshed/i),
    ).toBeNull(),
  );
  expect(
    await within(dialog).findByText(
      /The latest default is now v3, and the details were refreshed\. Review them and confirm again to make v2 the default\./,
    ),
  ).toBeTruthy();
  dialog = screen.getByRole("dialog", { name: "Make v2 the default?" });
  const confirm = within(dialog).getByRole("button", {
    name: "Make default",
  }) as HTMLButtonElement;
  await waitFor(() => expect(confirm.disabled).toBe(false));
  await user.click(confirm);
  await waitFor(() =>
    expect(store.writes).toEqual([
      {
        method: "PUT",
        path: "/v1/jobs/catalog-api/default?namespace=dev",
        body: { version: 2, modify_index: 2 },
      },
      {
        method: "PUT",
        path: "/v1/jobs/catalog-api/default?namespace=dev",
        body: { version: 2, modify_index: 3 },
      },
    ]),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() =>
    expect(
      within(screen.getByRole("region", { name: "Version details" })).getByText(
        "Default",
      ),
    ).toBeTruthy(),
  );
  expect(store.currentJob().default_version).toBe(2);
});

it("keeps the success notice and previous details when post-write refresh fails", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 1,
    versionOptions: [{ version: 1, label: null }],
  });
  let failAfterWrite = false;
  let failedOnce = false;
  const baseSend = store.send;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (method === "PUT" && url.pathname.endsWith("/label"))
        failAfterWrite = true;
      if (
        method === "GET" &&
        failAfterWrite &&
        !failedOnce &&
        url.pathname === "/v1/jobs/catalog-api"
      ) {
        failedOnce = true;
        return Response.json(
          { code: "internal_error", message: "Job refresh unavailable." },
          { status: 500 },
        );
      }
      return baseSend(input, options);
    }),
  );
  renderApp("/ui/jobs/catalog-api/versions/1?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(within(selected).getByRole("button", { name: "Add label" }));
  await user.type(
    screen.getByRole("textbox", { name: "Version label" }),
    "saved",
  );
  await user.click(within(selected).getByRole("button", { name: "Save" }));

  expect(
    await screen.findByText(
      /Set the label for catalog-api v1 in namespace dev to “saved”\./,
    ),
  ).toBeTruthy();
  expect(
    await screen.findByText(/The previous details are still shown\./),
  ).toBeTruthy();
  expect(
    within(screen.getByRole("region", { name: "Version details" })).queryByText(
      "saved",
    ),
  ).toBeNull();
  await user.click(screen.getByRole("button", { name: "Retry refresh" }));
  await waitFor(() =>
    expect(
      screen.queryByText(/The previous details are still shown\./),
    ).toBeNull(),
  );
  await waitFor(() =>
    expect(
      within(screen.getByRole("region", { name: "Version details" })).getByText(
        "saved",
      ),
    ).toBeTruthy(),
  );
});

it("shows an already-removed result when a stale Remove label conflicts", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 1,
    versionOptions: [{ version: 1, label: "baseline" }],
  });
  vi.stubGlobal("fetch", store.send);
  renderApp("/ui/jobs/catalog-api/versions/1?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  store.updateLabelExternally(1, null);
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(
    within(selected).getByRole("button", { name: "Edit label" }),
  );
  await user.click(
    within(selected).getByRole("button", { name: "Remove label" }),
  );

  expect(
    await screen.findByText("The job changed before the label was removed."),
  ).toBeTruthy();
  expect(
    await screen.findByText(
      "Version catalog-api v1 already has no label. No further change is needed.",
    ),
  ).toBeTruthy();
  expect(screen.queryByText(/choose Remove label again/i)).toBeNull();
  expect(screen.queryByText(/current label.*none/i)).toBeNull();
  expect(screen.queryByRole("button", { name: "Remove label" })).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(store.writes).toEqual([
    {
      method: "PUT",
      path: "/v1/jobs/catalog-api/versions/1/label?namespace=dev",
      body: { label: null, modify_index: 1 },
    },
  ]);
  await user.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() =>
    expect(
      within(screen.getByRole("region", { name: "Version details" })).getByRole(
        "button",
        { name: "Add label" },
      ),
    ).toBeTruthy(),
  );
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Add label" }),
    ),
  );
});

it("asks to remove the label again when a stale removal finds a different label", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 1,
    versionOptions: [{ version: 1, label: "baseline" }],
  });
  vi.stubGlobal("fetch", store.send);
  renderApp("/ui/jobs/catalog-api/versions/1?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  store.updateLabelExternally(1, "renamed");
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(
    within(selected).getByRole("button", { name: "Edit label" }),
  );
  await user.click(
    within(selected).getByRole("button", { name: "Remove label" }),
  );

  expect(
    await screen.findByText("The job changed before the label was removed."),
  ).toBeTruthy();
  expect(
    await screen.findByText(
      /The current label for catalog-api v1 is “renamed”\. Your draft is preserved\. Review the refreshed information, then choose Remove label again\./,
    ),
  ).toBeTruthy();
  expect(screen.queryByText(/choose Save again/i)).toBeNull();
  expect(
    within(screen.getByRole("region", { name: "Version details" })).getByRole(
      "button",
      { name: "Remove label" },
    ),
  ).toBeTruthy();
  expect(store.writes).toHaveLength(1);
  await user.click(
    within(screen.getByRole("region", { name: "Version details" })).getByRole(
      "button",
      { name: "Remove label" },
    ),
  );
  await waitFor(() =>
    expect(store.writes).toEqual([
      {
        method: "PUT",
        path: "/v1/jobs/catalog-api/versions/1/label?namespace=dev",
        body: { label: null, modify_index: 1 },
      },
      {
        method: "PUT",
        path: "/v1/jobs/catalog-api/versions/1/label?namespace=dev",
        body: { label: null, modify_index: 2 },
      },
    ]),
  );
  expect(
    await screen.findByText(
      /Removed the label from catalog-api v1 in namespace dev\./,
    ),
  ).toBeTruthy();
});

it("shows an already-removed result after an unknown removal that committed", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 1,
    versionOptions: [{ version: 1, label: "baseline" }],
  });
  let puts = 0;
  const baseSend = store.send;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      if (options?.method === "PUT") {
        puts += 1;
        const response = await baseSend(input, options);
        expect(response.status).toBe(204);
        return Response.json(
          { code: "internal_error", message: "The registry failed." },
          { status: 500 },
        );
      }
      return baseSend(input, options);
    }),
  );
  renderApp("/ui/jobs/catalog-api/versions/1?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(
    within(selected).getByRole("button", { name: "Edit label" }),
  );
  await user.click(
    within(selected).getByRole("button", { name: "Remove label" }),
  );

  expect(
    await screen.findByText("The label removal may have succeeded."),
  ).toBeTruthy();
  expect(
    await screen.findByText(
      "Version catalog-api v1 already has no label. No further change is needed.",
    ),
  ).toBeTruthy();
  expect(puts).toBe(1);
  expect(store.writes).toHaveLength(1);
  expect(screen.queryByText(/choose Remove label again/i)).toBeNull();
  expect(screen.queryByRole("button", { name: "Remove label" })).toBeNull();
  await waitFor(() =>
    expect(
      (
        screen.getByRole("button", {
          name: "Close",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false),
  );
  await user.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() =>
    expect(
      within(screen.getByRole("region", { name: "Version details" })).getByRole(
        "button",
        { name: "Add label" },
      ),
    ).toBeTruthy(),
  );
  expect(puts).toBe(1);
});

it("blocks navigation through conflict recovery refresh", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: "baseline" },
      { version: 2, label: "stable" },
    ],
  });
  let externalUpdate = false;
  let delayRecovery = false;
  const gate = deferred();
  const requestStarted = deferred();
  const baseSend = store.send;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (
        method === "PUT" &&
        url.pathname.endsWith("/label") &&
        !externalUpdate
      ) {
        externalUpdate = true;
        store.updateLabelExternally(1, "newer");
        delayRecovery = true;
      }
      if (
        method === "GET" &&
        delayRecovery &&
        url.pathname === "/v1/jobs/catalog-api"
      ) {
        delayRecovery = false;
        requestStarted.resolve();
        await gate.promise;
      }
      return baseSend(input, options);
    }),
  );
  renderApp("/ui/jobs/catalog-api/versions/1?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(
    within(selected).getByRole("button", { name: "Edit label" }),
  );
  const input = screen.getByRole("textbox", {
    name: "Version label",
  }) as HTMLInputElement;
  await user.clear(input);
  await user.type(input, "fresh");
  await user.click(within(selected).getByRole("button", { name: "Save" }));
  await requestStarted.promise;

  expect(
    await screen.findByText(
      "The job changed before your label was saved. Refreshing the latest job details…",
    ),
  ).toBeTruthy();
  await user.click(screen.getByRole("link", { name: "Overview" }));
  expect(
    await screen.findByRole("dialog", { name: "Update in progress" }),
  ).toBeTruthy();
  expect(locationNow()).toBe("/ui/jobs/catalog-api/versions/1?namespace=dev");
  await user.click(screen.getByRole("button", { name: "Stay here" }));
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Update in progress" }),
    ).toBeNull(),
  );
  gate.resolve();

  expect(
    await screen.findByText(
      /The latest details are shown\. The current label for catalog-api v1 is “newer”\. Your draft is preserved\./,
    ),
  ).toBeTruthy();
  await waitFor(() =>
    expect(
      (
        within(
          screen.getByRole("region", { name: "Version details" }),
        ).getByRole("button", { name: "Save" }) as HTMLButtonElement
      ).disabled,
    ).toBe(false),
  );
  await user.click(screen.getByRole("link", { name: "Overview" }));
  await waitFor(() =>
    expect(locationNow()).toBe("/ui/jobs/catalog-api?namespace=dev"),
  );
});

it("blocks navigation through default conflict recovery and focuses the refreshed warning", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: null },
      { version: 2, label: null },
      { version: 3, label: null },
    ],
  });
  let externalUpdate = false;
  let delayRecovery = false;
  const gate = deferred();
  const requestStarted = deferred();
  const baseSend = store.send;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (
        method === "PUT" &&
        url.pathname.endsWith("/default") &&
        !externalUpdate
      ) {
        externalUpdate = true;
        store.updateDefaultExternally(3);
        delayRecovery = true;
      }
      if (
        method === "GET" &&
        delayRecovery &&
        url.pathname === "/v1/jobs/catalog-api"
      ) {
        delayRecovery = false;
        requestStarted.resolve();
        await gate.promise;
      }
      return baseSend(input, options);
    }),
  );
  const router = renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(
    within(selected).getByRole("button", { name: "Make default" }),
  );
  const confirmation = await screen.findByRole("dialog", {
    name: "Make v2 the default?",
  });
  await user.click(
    within(confirmation).getByRole("button", { name: "Make default" }),
  );
  await requestStarted.promise;
  await act(async () => {
    void router.navigate("/ui/jobs/catalog-api?namespace=dev");
  });
  expect(
    await screen.findByRole("dialog", { name: "Update in progress" }),
  ).toBeTruthy();
  expect(
    screen.queryByRole("dialog", { name: "Make v2 the default?" }),
  ).toBeNull();
  expect(locationNow()).toBe("/ui/jobs/catalog-api/versions/2?namespace=dev");
  await user.click(screen.getByRole("button", { name: "Stay here" }));
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Update in progress" }),
    ).toBeNull(),
  );
  gate.resolve();

  const warning = await screen.findByText(
    /The job changed before this update was saved\. The latest default is now v3, and the details were refreshed\. Review them and confirm again to make v2 the default\./,
  );
  const warningAlert = warning.closest('[role="alert"]')!;
  await waitFor(() => expect(document.activeElement).toBe(warningAlert));
  const dialog = await screen.findByRole("dialog", {
    name: "Make v2 the default?",
  });
  const confirm = within(dialog).getByRole<HTMLButtonElement>("button", {
    name: "Make default",
  });
  await waitFor(() => expect(confirm.disabled).toBe(false));
  expect(store.writes).toHaveLength(1);
  expect(store.writes[0].body).toEqual({ version: 2, modify_index: 2 });
  expect(locationNow()).toBe("/ui/jobs/catalog-api/versions/2?namespace=dev");

  await user.click(confirm);
  await waitFor(() =>
    expect(store.writes).toEqual([
      {
        method: "PUT",
        path: "/v1/jobs/catalog-api/default?namespace=dev",
        body: { version: 2, modify_index: 2 },
      },
      {
        method: "PUT",
        path: "/v1/jobs/catalog-api/default?namespace=dev",
        body: { version: 2, modify_index: 3 },
      },
    ]),
  );
  expect(
    await screen.findByText(
      /Made catalog-api v2 the default in namespace dev\./,
    ),
  ).toBeTruthy();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(locationNow()).toBe("/ui/jobs/catalog-api/versions/2?namespace=dev");
});

it("shows only the update-in-progress dialog while a default change is pending", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: null },
      { version: 2, label: null },
    ],
  });
  const gate = deferred();
  const requestStarted = deferred();
  const baseSend = store.send;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      if (options?.method === "PUT" && String(input).includes("/default")) {
        requestStarted.resolve();
        await gate.promise;
      }
      return baseSend(input, options);
    }),
  );
  const router = renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(
    within(selected).getByRole("button", { name: "Make default" }),
  );
  const confirmation = await screen.findByRole("dialog", {
    name: "Make v2 the default?",
  });
  await user.click(
    within(confirmation).getByRole("button", { name: "Make default" }),
  );
  await requestStarted.promise;
  await act(async () => {
    void router.navigate("/ui/jobs/catalog-api?namespace=dev");
  });

  expect(
    await screen.findByRole("dialog", { name: "Update in progress" }),
  ).toBeTruthy();
  expect(
    screen.queryByRole("dialog", { name: "Make v2 the default?" }),
  ).toBeNull();
  expect(locationNow()).toBe("/ui/jobs/catalog-api/versions/2?namespace=dev");
  await user.click(screen.getByRole("button", { name: "Stay here" }));
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Update in progress" }),
    ).toBeNull(),
  );
  expect(
    await screen.findByRole("dialog", { name: "Make v2 the default?" }),
  ).toBeTruthy();
  gate.resolve();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(
    await screen.findByText(
      /Made catalog-api v2 the default in namespace dev\./,
    ),
  ).toBeTruthy();
  expect(locationNow()).toBe("/ui/jobs/catalog-api/versions/2?namespace=dev");
  expect(store.writes).toHaveLength(1);
});

it("keeps the recovered label review index frozen across a background refresh", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 1,
    versionOptions: [
      { version: 1, label: "baseline" },
      { version: 2, label: "stable" },
    ],
  });
  let externalUpdate = false;
  const baseSend = store.send;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (
        method === "PUT" &&
        url.pathname.endsWith("/label") &&
        !externalUpdate
      ) {
        externalUpdate = true;
        store.updateLabelExternally(1, "newer");
      }
      return baseSend(input, options);
    }),
  );
  const router = renderApp("/ui/jobs/catalog-api/versions/1?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(
    within(selected).getByRole("button", { name: "Edit label" }),
  );
  const input = screen.getByRole("textbox", {
    name: "Version label",
  }) as HTMLInputElement;
  await user.clear(input);
  await user.type(input, "fresh");
  await user.click(within(selected).getByRole("button", { name: "Save" }));
  expect(
    await screen.findByText(
      /The latest details are shown\. The current label for catalog-api v1 is “newer”\./,
    ),
  ).toBeTruthy();

  store.updateLabelExternally(1, "background");
  await act(async () => {
    await router.revalidate();
  });
  expect(
    screen.getByText(
      /The latest details are shown\. The current label for catalog-api v1 is “newer”\./,
    ),
  ).toBeTruthy();
  expect(
    screen.queryByText(/current label for catalog-api v1 is “background”/),
  ).toBeNull();
  await user.click(
    within(screen.getByRole("region", { name: "Version details" })).getByRole(
      "button",
      { name: "Save" },
    ),
  );
  await waitFor(() => expect(store.writes).toHaveLength(2));
  expect(store.writes[1].body).toEqual({
    label: "fresh",
    modify_index: 2,
  });
  expect(
    await screen.findByText(
      /The latest details are shown\. The current label for catalog-api v1 is “background”\./,
    ),
  ).toBeTruthy();
  expect(input.value).toBe("fresh");
});

it("keeps the recovered default review index frozen across a background refresh", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: null },
      { version: 2, label: null },
      { version: 3, label: null },
    ],
  });
  let externalUpdate = false;
  const baseSend = store.send;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (
        method === "PUT" &&
        url.pathname.endsWith("/default") &&
        !externalUpdate
      ) {
        externalUpdate = true;
        store.updateDefaultExternally(3);
      }
      return baseSend(input, options);
    }),
  );
  const router = renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(
    within(selected).getByRole("button", { name: "Make default" }),
  );
  let dialog = await screen.findByRole("dialog", {
    name: "Make v2 the default?",
  });
  await user.click(
    within(dialog).getByRole("button", { name: "Make default" }),
  );
  expect(
    await within(dialog).findByText(
      /The latest default is now v3, and the details were refreshed\./,
    ),
  ).toBeTruthy();

  store.updateDefaultExternally(1);
  await act(async () => {
    await router.revalidate();
  });
  dialog = screen.getByRole("dialog", { name: "Make v2 the default?" });
  expect(within(dialog).getByText("Current default: v3")).toBeTruthy();
  expect(
    within(dialog).getByText(
      /The latest default is now v3, and the details were refreshed\./,
    ),
  ).toBeTruthy();
  const confirm = within(dialog).getByRole("button", {
    name: "Make default",
  }) as HTMLButtonElement;
  await waitFor(() => expect(confirm.disabled).toBe(false));
  await user.click(confirm);
  await waitFor(() => expect(store.writes).toHaveLength(2));
  expect(store.writes[1].body).toEqual({
    version: 2,
    modify_index: 3,
  });
  expect(
    await within(
      screen.getByRole("dialog", { name: "Make v2 the default?" }),
    ).findByText(
      /The latest default is now v1, and the details were refreshed\./,
    ),
  ).toBeTruthy();
});

it("auto-expands failed history on narrow screens", async () => {
  vi.stubGlobal("matchMedia", stubMatchMedia(true));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/v1/jobs/catalog-api")
        return Response.json(job("catalog-api", "dev", 2, 2));
      if (url.pathname === "/v1/jobs/catalog-api/versions")
        return Response.json(
          { code: "internal_error", message: "History unavailable." },
          { status: 500 },
        );
      if (url.pathname === "/v1/jobs/catalog-api/versions/2")
        return Response.json(
          version("catalog-api", "dev", 2, { is_default: true }),
        );
      if (url.pathname === "/v1/jobs/catalog-api/dependents")
        return Response.json([]);
      return new Response("not found", { status: 404 });
    }),
  );
  renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev");

  expect(
    await screen.findByText(
      "Could not load version history. History unavailable.",
    ),
  ).toBeTruthy();
  expect(
    screen
      .getByRole("button", { name: "History" })
      .getAttribute("aria-expanded"),
  ).toBe("true");
  expect(screen.getByRole("button", { name: "Retry history" })).toBeTruthy();
});

it("fetches source only on request and closes it when the selection changes", async () => {
  const user = userEvent.setup();
  const base = fixture({
    jobs: { [key("dev", "catalog-api")]: job("catalog-api", "dev", 2, 2) },
    histories: {
      [key("dev", "catalog-api")]: [
        summary(2, { is_default: true }),
        summary(1),
      ],
    },
    versions: {
      [key("dev", "catalog-api", 2)]: version("catalog-api", "dev", 2, {
        is_default: true,
      }),
      [key("dev", "catalog-api", 1)]: version("catalog-api", "dev", 1),
    },
  });
  const send = vi.fn(
    async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const match = /^\/v1\/jobs\/catalog-api\/versions\/(\d+)\/source$/.exec(
        url.pathname,
      );
      if (match) {
        const variables =
          match[1] === "1" ? '{"serial":9007199254740993}' : "{}";
        return new Response(
          `{"jobspec":"# version ${match[1]}\\r\\njob \\"catalog-api\\" {}\\r\\n","variables":${variables}}`,
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        );
      }
      return base(input, options);
    },
  );
  vi.stubGlobal("fetch", send);
  renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  let selected = screen.getByRole("region", { name: "Version details" });
  expect(
    within(selected).queryByText(
      "Original inputs may contain unmasked sensitive values.",
    ),
  ).toBeNull();
  expect(
    within(selected).getByText("Namespace: dev · Job: catalog-api"),
  ).toBeTruthy();
  expect(requestedPaths(send).some((path) => path.includes("/source"))).toBe(
    false,
  );

  await user.click(
    within(selected).getByRole("button", { name: "View source" }),
  );
  await screen.findByRole("textbox", { name: "Original jobspec HCL" });
  await user.click(screen.getByRole("tab", { name: "Variables" }));
  expect(
    await screen.findByText(/No separate variable values were supplied\./),
  ).toBeTruthy();

  await chooseVersion(user, /v1/);
  await waitFor(() =>
    expect(locationNow()).toBe(
      "/ui/jobs/catalog-api/versions/1?namespace=dev&q=cat",
    ),
  );
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  expect(
    screen.queryByRole("textbox", { name: "Original jobspec HCL" }),
  ).toBeNull();
  selected = screen.getByRole("region", { name: "Version details" });
  expect(
    within(selected).getByText("Namespace: dev · Job: catalog-api"),
  ).toBeTruthy();
  await user.click(
    within(selected).getByRole("button", { name: "View source" }),
  );
  await screen.findByRole("textbox", { name: "Original jobspec HCL" });
  expect(
    requestedPaths(send).filter((path) => path.includes("/source")),
  ).toEqual([
    "/v1/jobs/catalog-api/versions/2/source?namespace=dev",
    "/v1/jobs/catalog-api/versions/1/source?namespace=dev",
  ]);

  await user.click(
    within(screen.getByRole("navigation", { name: "Job sections" })).getByRole(
      "link",
      { name: "Overview" },
    ),
  );
  await waitFor(() =>
    expect(locationNow()).toBe("/ui/jobs/catalog-api?namespace=dev&q=cat"),
  );
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  expect(
    screen.queryByRole("textbox", { name: "Original jobspec HCL" }),
  ).toBeNull();
  const defaultVersion = screen.getByRole("region", {
    name: "Default version",
  });
  expect(
    within(defaultVersion).getByText("Namespace: dev · Job: catalog-api"),
  ).toBeTruthy();
  await user.click(
    within(defaultVersion).getByRole("button", { name: "View source" }),
  );
  await screen.findByRole("textbox", { name: "Original jobspec HCL" });
  expect(
    requestedPaths(send).filter((path) => path.includes("/source")),
  ).toEqual([
    "/v1/jobs/catalog-api/versions/2/source?namespace=dev",
    "/v1/jobs/catalog-api/versions/1/source?namespace=dev",
    "/v1/jobs/catalog-api/versions/2/source?namespace=dev",
  ]);
});

it("keeps version details usable when source fails and retries only source", async () => {
  const user = userEvent.setup();
  const base = fixture({
    jobs: { [key("dev", "catalog-api")]: job("catalog-api", "dev", 2, 2) },
    histories: {
      [key("dev", "catalog-api")]: [
        summary(2, { is_default: true }),
        summary(1),
      ],
    },
    versions: {
      [key("dev", "catalog-api", 2)]: version("catalog-api", "dev", 2, {
        is_default: true,
        dependencies: [{ job_id: "database", version: 1 }],
      }),
      [key("dev", "catalog-api", 1)]: version("catalog-api", "dev", 1),
    },
  });
  let sourceCalls = 0;
  const send = vi.fn(
    async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/v1/jobs/catalog-api/versions/2/source") {
        sourceCalls += 1;
        if (sourceCalls === 1)
          return Response.json(
            { code: "internal_error", message: "Source unavailable." },
            { status: 500 },
          );
        return Response.json({
          jobspec: 'job "catalog-api" {}\r\n',
          variables: {},
        });
      }
      return base(input, options);
    },
  );
  vi.stubGlobal("fetch", send);
  renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const metadataBefore = requestedPaths(send).filter(
    (path) => !path.includes("/source"),
  ).length;
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(
    within(selected).getByRole("button", { name: "View source" }),
  );
  expect(
    await screen.findByText("Could not load source. Source unavailable."),
  ).toBeTruthy();
  expect(sourceCalls).toBe(1);
  expect(within(selected).getByText("Depends on (1)")).toBeTruthy();
  expect(within(selected).getByText("Required by (0)")).toBeTruthy();
  expect(
    within(selected).getByRole("link", { name: "database v1" }),
  ).toBeTruthy();
  expect(
    within(selected).getByRole("button", { name: "Add label" }),
  ).toBeTruthy();
  expect(
    within(screen.getByRole("region", { name: "Version history" })).getByRole(
      "link",
      { name: /v1/ },
    ),
  ).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Retry source" }));
  await screen.findByRole("textbox", { name: "Original jobspec HCL" });
  expect(sourceCalls).toBe(2);
  expect(
    requestedPaths(send).filter((path) => !path.includes("/source")),
  ).toHaveLength(metadataBefore);
});

it("keeps stale overview details visible and retries after a transient job refresh failure", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 2,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: null },
      { version: 2, label: "stable" },
    ],
    dependencies: { 2: [{ job_id: "database", version: 1 }] },
    dependents: [{ job_id: "gateway", version: 1, required_version: 2 }],
  });
  const baseSend = store.send;
  let failJob = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (
        method === "GET" &&
        failJob &&
        url.pathname === "/v1/jobs/catalog-api"
      ) {
        failJob = false;
        return Response.json(
          { code: "internal_error", message: "Overview refresh unavailable." },
          { status: 500 },
        );
      }
      return baseSend(input, options);
    }),
  );
  const router = renderApp("/ui/jobs/catalog-api?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const initial = await screen.findByRole("region", {
    name: "Default version",
  });
  expect(within(initial).getByText("stable")).toBeTruthy();
  expect(
    within(initial).getByRole("link", { name: "database v1" }),
  ).toBeTruthy();
  expect(
    within(initial).getByRole("link", { name: "gateway v1" }),
  ).toBeTruthy();

  store.updateLabelExternally(2, "refreshed");
  failJob = true;
  await act(async () => {
    await router.revalidate();
  });
  expect(
    await screen.findByText(
      "Could not refresh job details. The previous details are still shown. Could not refresh job metadata. Overview refresh unavailable.",
    ),
  ).toBeTruthy();
  const stale = screen.getByRole("region", { name: "Default version" });
  expect(within(stale).getByText("stable")).toBeTruthy();
  expect(within(stale).getByRole("link", { name: "database v1" })).toBeTruthy();
  expect(within(stale).getByRole("link", { name: "gateway v1" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Retry refresh" })).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Retry refresh" }));
  await waitFor(() =>
    expect(
      screen.queryByText(/The previous details are still shown/),
    ).toBeNull(),
  );
  const recovered = screen.getByRole("region", { name: "Default version" });
  expect(await within(recovered).findByText("refreshed")).toBeTruthy();
  expect(within(recovered).queryByText("stable")).toBeNull();
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("region", { name: "Job inspection" }),
    ),
  );
});

it("retains the overview summary through a transient default version failure and retries it", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 2,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: null },
      { version: 2, label: "stable" },
    ],
    dependencies: { 2: [{ job_id: "database", version: 1 }] },
    dependents: [{ job_id: "gateway", version: 1, required_version: 2 }],
  });
  const baseSend = store.send;
  let failVersion = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (
        method === "GET" &&
        failVersion &&
        url.pathname === "/v1/jobs/catalog-api/versions/2"
      ) {
        failVersion = false;
        return Response.json(
          { code: "internal_error", message: "Version refresh unavailable." },
          { status: 500 },
        );
      }
      return baseSend(input, options);
    }),
  );
  const router = renderApp("/ui/jobs/catalog-api?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const initial = await screen.findByRole("region", {
    name: "Default version",
  });
  expect(within(initial).getByText("stable")).toBeTruthy();

  store.updateLabelExternally(2, "refreshed");
  failVersion = true;
  await act(async () => {
    await router.revalidate();
  });
  expect(
    await screen.findByText(
      "Could not refresh job details. The previous details are still shown. Could not refresh default version v2. Version refresh unavailable.",
    ),
  ).toBeTruthy();
  const stale = screen.getByRole("region", { name: "Default version" });
  expect(within(stale).getByText("stable")).toBeTruthy();
  expect(within(stale).getByRole("link", { name: "database v1" })).toBeTruthy();
  expect(within(stale).getByRole("link", { name: "gateway v1" })).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Retry refresh" }));
  await waitFor(() =>
    expect(
      screen.queryByText(/The previous details are still shown/),
    ).toBeNull(),
  );
  expect(
    await within(
      screen.getByRole("region", { name: "Default version" }),
    ).findByText("refreshed"),
  ).toBeTruthy();
});

it("does not combine a retained overview summary with a changed default version", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: "old-default" },
      { version: 2, label: "new-default" },
    ],
  });
  const baseSend = store.send;
  let failVersion = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (
        method === "GET" &&
        failVersion &&
        url.pathname === "/v1/jobs/catalog-api/versions/2"
      ) {
        failVersion = false;
        return Response.json(
          { code: "internal_error", message: "Version 2 unavailable." },
          { status: 500 },
        );
      }
      return baseSend(input, options);
    }),
  );
  const router = renderApp("/ui/jobs/catalog-api?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  expect(
    within(screen.getByRole("region", { name: "Default version" })).getByText(
      "old-default",
    ),
  ).toBeTruthy();

  store.updateDefaultExternally(2);
  failVersion = true;
  await act(async () => {
    await router.revalidate();
  });
  expect(
    await screen.findByText(
      "Could not load default version. Version 2 unavailable.",
    ),
  ).toBeTruthy();
  expect(screen.queryByText("old-default")).toBeNull();
  expect(screen.queryByText("new-default")).toBeNull();
  expect(screen.queryByText(/The previous details are still shown/)).toBeNull();
  expect(
    within(screen.getByRole("navigation", { name: "Job sections" }))
      .getByRole("link", { name: "Versions (2)" })
      .getAttribute("href"),
  ).toBe("/ui/jobs/catalog-api/versions/2?namespace=dev");
  await user.click(
    screen.getByRole("button", { name: "Retry default version" }),
  );
  expect(
    await within(
      screen.getByRole("region", { name: "Default version" }),
    ).findByText("new-default"),
  ).toBeTruthy();
  expect(screen.queryByText("old-default")).toBeNull();
});

it("maps confirmed missing Overview refreshes to missing states instead of stale details", async () => {
  const base = fixture({
    jobs: { [key("dev", "catalog-api")]: job("catalog-api", "dev", 2, 2) },
    versions: {
      [key("dev", "catalog-api", 2)]: version("catalog-api", "dev", 2, {
        label: "stable",
        is_default: true,
      }),
    },
  });
  let missingJob = false;
  const send = vi.fn(
    async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (
        method === "GET" &&
        missingJob &&
        url.pathname === "/v1/jobs/catalog-api"
      )
        return Response.json(
          { code: "job_not_found", message: "Job not found." },
          { status: 404 },
        );
      return base(input, options);
    },
  );
  vi.stubGlobal("fetch", send);
  const router = renderApp("/ui/jobs/catalog-api?namespace=dev&q=cat");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  expect(
    within(screen.getByRole("region", { name: "Default version" })).getByText(
      "stable",
    ),
  ).toBeTruthy();

  missingJob = true;
  await act(async () => {
    await router.revalidate();
  });
  expect(
    await screen.findByText("Job not found in namespace “dev”."),
  ).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "Return to Jobs" }).getAttribute("href"),
  ).toBe("/ui/jobs?namespace=dev&q=cat");
  expect(screen.queryByText("stable")).toBeNull();
  expect(screen.queryByText(/The previous details are still shown/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry refresh" })).toBeNull();

  const missingVersionStore = editableFixture({
    defaultVersion: 1,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: "old-default" },
      { version: 2, label: "new-default" },
    ],
  });
  const missingVersionBase = missingVersionStore.send;
  let hideVersion = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (
        method === "GET" &&
        hideVersion &&
        url.pathname === "/v1/jobs/catalog-api/versions/2"
      )
        return Response.json(
          { code: "version_not_found", message: "Version not found." },
          { status: 404 },
        );
      return missingVersionBase(input, options);
    }),
  );
  cleanup();
  for (const active of routers.splice(0)) active.dispose();
  const versionRouter = renderApp("/ui/jobs/catalog-api?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  expect(
    within(screen.getByRole("region", { name: "Default version" })).getByText(
      "old-default",
    ),
  ).toBeTruthy();
  missingVersionStore.updateDefaultExternally(2);
  hideVersion = true;
  await act(async () => {
    await versionRouter.revalidate();
  });
  expect(
    await screen.findByText(
      "Default version v2 was not found in namespace “dev”.",
    ),
  ).toBeTruthy();
  expect(screen.queryByText("old-default")).toBeNull();
  expect(screen.queryByText(/The previous details are still shown/)).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Retry default version" }),
  ).toBeNull();
});

it("discards stale overview details when the job changes", async () => {
  const store = editableFixture({
    defaultVersion: 2,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: null },
      { version: 2, label: "stable" },
    ],
  });
  const baseSend = store.send;
  let failedPath = "";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (method === "GET" && url.pathname === failedPath) {
        failedPath = "";
        const message = url.pathname.includes("/other")
          ? "Other job unavailable."
          : "Job unavailable.";
        return Response.json(
          { code: "internal_error", message },
          { status: 500 },
        );
      }
      return baseSend(input, options);
    }),
  );
  const router = renderApp("/ui/jobs/catalog-api?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  failedPath = "/v1/jobs/catalog-api";
  await act(async () => {
    await router.revalidate();
  });
  await screen.findByText(/The previous details are still shown/);
  expect(
    within(screen.getByRole("region", { name: "Default version" })).getByText(
      "stable",
    ),
  ).toBeTruthy();

  failedPath = "/v1/jobs/other";
  await act(async () => {
    await router.navigate("/ui/jobs/other?namespace=dev");
  });
  expect(
    await screen.findByRole("heading", { level: 1, name: "other" }),
  ).toBeTruthy();
  expect(
    await screen.findByText("Could not load job. Other job unavailable."),
  ).toBeTruthy();
  expect(screen.queryByText("stable")).toBeNull();
  expect(screen.queryByText(/The previous details are still shown/)).toBeNull();
});

it.each(["job", "version"] as const)(
  "keeps stale version details visible and retries after a transient %s refresh failure",
  async (failedRead) => {
    const user = userEvent.setup();
    const store = editableFixture({
      defaultVersion: 2,
      modifyIndex: 2,
      versionOptions: [
        { version: 1, label: null },
        { version: 2, label: "stable" },
      ],
      dependencies: { 2: [{ job_id: "database", version: 1 }] },
      dependents: [{ job_id: "gateway", version: 1, required_version: 2 }],
    });
    const baseSend = store.send;
    const failedPath =
      failedRead === "job"
        ? "/v1/jobs/catalog-api"
        : "/v1/jobs/catalog-api/versions/2";
    let failOnce = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
        const url = new URL(String(input), "http://localhost");
        const method = options?.method ?? "GET";
        if (method === "GET" && failOnce && url.pathname === failedPath) {
          failOnce = false;
          return Response.json(
            {
              code: "internal_error",
              message: `${failedRead} refresh unavailable.`,
            },
            { status: 500 },
          );
        }
        return baseSend(input, options);
      }),
    );
    const router = renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev");
    await screen.findByRole("heading", { level: 1, name: "catalog-api" });
    expect(
      within(screen.getByRole("region", { name: "Version details" })).getByText(
        "stable",
      ),
    ).toBeTruthy();

    store.updateLabelExternally(2, "refreshed");
    failOnce = true;
    await act(async () => {
      await router.revalidate();
    });
    const staleMessage =
      failedRead === "job"
        ? "Could not refresh the latest job details. The previous details are still shown. Could not refresh job metadata. job refresh unavailable."
        : "Could not refresh the latest job details. The previous details are still shown. Could not refresh version v2. version refresh unavailable.";
    expect(await screen.findByText(staleMessage)).toBeTruthy();
    let selected = screen.getByRole("region", { name: "Version details" });
    expect(within(selected).getByText("stable")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry refresh" })).toBeTruthy();
    const history = screen.getByRole("region", { name: "Version history" });
    expect(within(history).getAllByRole("link").length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: "Retry refresh" }));
    await waitFor(() =>
      expect(
        screen.queryByText(/The previous details are still shown/),
      ).toBeNull(),
    );
    selected = screen.getByRole("region", { name: "Version details" });
    expect(await within(selected).findByText("refreshed")).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("region", { name: "Job inspection" }),
      ),
    );
    expect(locationNow()).toBe("/ui/jobs/catalog-api/versions/2?namespace=dev");
  },
);

it("shows the missing-job state instead of stale version details after a confirmed 404 refresh", async () => {
  const base = fixture({
    jobs: { [key("dev", "catalog-api")]: job("catalog-api", "dev", 2, 2) },
    histories: {
      [key("dev", "catalog-api")]: [
        summary(2, { is_default: true }),
        summary(1),
      ],
    },
    versions: {
      [key("dev", "catalog-api", 2)]: version("catalog-api", "dev", 2, {
        label: "stable",
        is_default: true,
      }),
    },
  });
  let missingJob = false;
  const send = vi.fn(
    async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (
        method === "GET" &&
        missingJob &&
        url.pathname === "/v1/jobs/catalog-api"
      )
        return Response.json(
          { code: "job_not_found", message: "Job not found." },
          { status: 404 },
        );
      return base(input, options);
    },
  );
  vi.stubGlobal("fetch", send);
  const router = renderApp(
    "/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat",
  );
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  expect(
    within(screen.getByRole("region", { name: "Version details" })).getByText(
      "stable",
    ),
  ).toBeTruthy();

  missingJob = true;
  await act(async () => {
    await router.revalidate();
  });
  expect(
    await screen.findByText("Job not found in namespace “dev”."),
  ).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "Return to Jobs" }).getAttribute("href"),
  ).toBe("/ui/jobs?namespace=dev&q=cat");
  expect(screen.queryByRole("region", { name: "Version details" })).toBeNull();
  expect(screen.queryByText("stable")).toBeNull();
  expect(screen.queryByText(/The previous details are still shown/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry refresh" })).toBeNull();
  const nav = screen.getByRole("navigation", { name: "Job sections" });
  const versions = within(nav).getByText("Versions", {
    selector: "[aria-disabled]",
  });
  expect(versions.getAttribute("aria-disabled")).toBe("true");
});

it("shows the missing-version state instead of stale version details after a confirmed 404 refresh", async () => {
  const base = fixture({
    jobs: { [key("dev", "catalog-api")]: job("catalog-api", "dev", 2, 2) },
    histories: {
      [key("dev", "catalog-api")]: [
        summary(2, { is_default: true }),
        summary(1),
      ],
    },
    versions: {
      [key("dev", "catalog-api", 2)]: version("catalog-api", "dev", 2, {
        label: "stable",
        is_default: true,
      }),
    },
  });
  let missingVersion = false;
  const send = vi.fn(
    async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (
        method === "GET" &&
        missingVersion &&
        url.pathname === "/v1/jobs/catalog-api/versions/2"
      )
        return Response.json(
          { code: "version_not_found", message: "Version not found." },
          { status: 404 },
        );
      return base(input, options);
    },
  );
  vi.stubGlobal("fetch", send);
  const router = renderApp(
    "/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat",
  );
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  expect(
    within(screen.getByRole("region", { name: "Version details" })).getByText(
      "stable",
    ),
  ).toBeTruthy();

  missingVersion = true;
  await act(async () => {
    await router.revalidate();
  });
  expect(
    await screen.findByText("Version v2 was not found in namespace “dev”."),
  ).toBeTruthy();
  const selected = screen.getByRole("region", { name: "Version details" });
  expect(
    within(selected)
      .getByRole("link", { name: "Job overview" })
      .getAttribute("href"),
  ).toBe("/ui/jobs/catalog-api?namespace=dev&q=cat");
  expect(within(selected).queryByText("stable")).toBeNull();
  expect(
    within(selected).queryByRole("button", { name: "Add label" }),
  ).toBeNull();
  expect(screen.queryByText(/The previous details are still shown/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry refresh" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry version" })).toBeNull();
});

it("discards stale version data when the selected version changes", async () => {
  const store = editableFixture({
    defaultVersion: 2,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: null },
      { version: 2, label: "stable" },
    ],
  });
  const baseSend = store.send;
  let failNextJob = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (
        method === "GET" &&
        failNextJob &&
        url.pathname === "/v1/jobs/catalog-api"
      ) {
        failNextJob = false;
        return Response.json(
          { code: "internal_error", message: "Job unavailable." },
          { status: 500 },
        );
      }
      return baseSend(input, options);
    }),
  );
  const router = renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  expect(
    within(screen.getByRole("region", { name: "Version details" })).getByText(
      "stable",
    ),
  ).toBeTruthy();

  failNextJob = true;
  await act(async () => {
    await router.revalidate();
  });
  await screen.findByText(/The previous details are still shown/);
  failNextJob = true;
  await act(async () => {
    await router.navigate("/ui/jobs/catalog-api/versions/1?namespace=dev");
  });
  expect(
    await screen.findByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeTruthy();
  expect(
    await screen.findByText("Could not load job. Job unavailable."),
  ).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Version details" })).toBeNull();
  expect(screen.queryByText("stable")).toBeNull();
  expect(screen.queryByText(/The previous details are still shown/)).toBeNull();
});

it("does not combine a stale version snapshot with a changed default version", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: "old-default" },
      { version: 2, label: "new-default" },
    ],
  });
  const baseSend = store.send;
  let failVersion = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (
        method === "GET" &&
        failVersion &&
        url.pathname === "/v1/jobs/catalog-api/versions/1"
      ) {
        failVersion = false;
        return Response.json(
          { code: "internal_error", message: "Version 1 unavailable." },
          { status: 500 },
        );
      }
      return baseSend(input, options);
    }),
  );
  const router = renderApp("/ui/jobs/catalog-api/versions/1?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  expect(
    within(screen.getByRole("region", { name: "Version details" })).getByText(
      "old-default",
    ),
  ).toBeTruthy();

  store.updateDefaultExternally(2);
  failVersion = true;
  await act(async () => {
    await router.revalidate();
  });
  expect(
    await screen.findByText(
      "Could not load version v1. Version 1 unavailable.",
    ),
  ).toBeTruthy();
  expect(screen.queryByText(/The previous details are still shown/)).toBeNull();
  const selected = screen.getByRole("region", { name: "Version details" });
  expect(within(selected).queryByText("old-default")).toBeNull();
  expect(
    within(selected).getByRole("button", { name: "Retry version" }),
  ).toBeTruthy();
  expect(within(selected).queryByText("Default")).toBeNull();

  await user.click(
    within(selected).getByRole("button", { name: "Retry version" }),
  );
  expect(await within(selected).findByText("old-default")).toBeTruthy();
  expect(within(selected).queryByText("Default")).toBeNull();
  expect(
    within(selected).getByRole("button", { name: "Make default" }),
  ).toBeTruthy();
});

it("keeps a failed history refresh independent from current version details", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 2,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: null },
      { version: 2, label: "stable" },
    ],
  });
  const baseSend = store.send;
  let failHistory = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (
        method === "GET" &&
        failHistory &&
        url.pathname === "/v1/jobs/catalog-api/versions"
      ) {
        failHistory = false;
        return Response.json(
          { code: "internal_error", message: "History refresh unavailable." },
          { status: 500 },
        );
      }
      return baseSend(input, options);
    }),
  );
  const router = renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  store.updateLabelExternally(2, "refreshed");
  failHistory = true;
  await act(async () => {
    await router.revalidate();
  });
  expect(
    await screen.findByText(
      "Could not load version history. History refresh unavailable.",
    ),
  ).toBeTruthy();
  expect(screen.queryByText(/The previous details are still shown/)).toBeNull();
  const selected = screen.getByRole("region", { name: "Version details" });
  expect(within(selected).getByText("refreshed")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Retry history" }));
  await waitFor(() =>
    expect(
      screen.queryByText(
        "Could not load version history. History refresh unavailable.",
      ),
    ).toBeNull(),
  );
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("region", { name: "Version history" }),
    ),
  );
  expect(
    within(screen.getByRole("region", { name: "Version history" })).getByRole(
      "link",
      { name: /v2/ },
    ).textContent,
  ).toContain("refreshed");
});

it("preserves the displayed label index across a stale version refresh and requires fresh review before saving", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 2,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: null },
      { version: 2, label: "stable" },
    ],
  });
  const baseSend = store.send;
  let failVersion = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (
        method === "GET" &&
        failVersion &&
        url.pathname === "/v1/jobs/catalog-api/versions/2"
      ) {
        failVersion = false;
        return Response.json(
          { code: "internal_error", message: "Version refresh unavailable." },
          { status: 500 },
        );
      }
      return baseSend(input, options);
    }),
  );
  const router = renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  expect(
    within(screen.getByRole("region", { name: "Version details" })).getByText(
      "stable",
    ),
  ).toBeTruthy();

  store.updateLabelExternally(2, "external");
  failVersion = true;
  await act(async () => {
    await router.revalidate();
  });
  expect(
    await screen.findByText(
      "Could not refresh the latest job details. The previous details are still shown. Could not refresh version v2. Version refresh unavailable.",
    ),
  ).toBeTruthy();
  let selected = screen.getByRole("region", { name: "Version details" });
  expect(within(selected).getByText("stable")).toBeTruthy();
  await user.click(
    within(selected).getByRole("button", { name: "Edit label" }),
  );
  let input = screen.getByRole("textbox", {
    name: "Version label",
  }) as HTMLInputElement;
  expect(input.value).toBe("stable");
  await user.clear(input);
  await user.type(input, "draft");
  await user.click(within(selected).getByRole("button", { name: "Save" }));

  expect(
    await screen.findByText("The job changed before your label was saved."),
  ).toBeTruthy();
  await waitFor(() =>
    expect(
      screen.getByText(/The current label for catalog-api v2 is “external”/),
    ).toBeTruthy(),
  );
  expect(store.writes).toEqual([
    {
      method: "PUT",
      path: "/v1/jobs/catalog-api/versions/2/label?namespace=dev",
      body: { label: "draft", modify_index: 2 },
    },
  ]);
  expect(store.currentJob().modify_index).toBe(3);
  input = screen.getByRole("textbox", {
    name: "Version label",
  }) as HTMLInputElement;
  expect(input.value).toBe("draft");
  expect(screen.queryByText(/The previous details are still shown/)).toBeNull();

  selected = screen.getByRole("region", { name: "Version details" });
  await user.click(within(selected).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(store.writes).toHaveLength(2));
  expect(store.writes[1]).toMatchObject({
    method: "PUT",
    path: "/v1/jobs/catalog-api/versions/2/label?namespace=dev",
    body: { label: "draft", modify_index: 3 },
  });
  await waitFor(() => expect(store.currentJob().modify_index).toBe(4));
});

it("shows the missing-job state when the history refresh confirms the job is gone", async () => {
  const base = fixture({
    jobs: { [key("dev", "catalog-api")]: job("catalog-api", "dev", 2, 2) },
    histories: {
      [key("dev", "catalog-api")]: [
        summary(2, { is_default: true }),
        summary(1),
      ],
    },
    versions: {
      [key("dev", "catalog-api", 2)]: version("catalog-api", "dev", 2, {
        label: "stable",
        is_default: true,
      }),
    },
  });
  let race = false;
  const send = vi.fn(
    async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (method === "GET" && race) {
        if (url.pathname === "/v1/jobs/catalog-api/versions")
          return Response.json(
            { code: "job_not_found", message: "Job not found." },
            { status: 404 },
          );
        if (url.pathname === "/v1/jobs/catalog-api/versions/2")
          return Response.json(
            {
              code: "internal_error",
              message: "Version temporarily unavailable.",
            },
            { status: 500 },
          );
      }
      return base(input, options);
    },
  );
  vi.stubGlobal("fetch", send);
  const router = renderApp(
    "/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat",
  );
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  expect(
    within(screen.getByRole("region", { name: "Version details" })).getByText(
      "stable",
    ),
  ).toBeTruthy();

  race = true;
  await act(async () => {
    await router.revalidate();
  });
  expect(
    await screen.findByText("Job not found in namespace “dev”."),
  ).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "Return to Jobs" }).getAttribute("href"),
  ).toBe("/ui/jobs?namespace=dev&q=cat");
  expect(screen.queryByRole("region", { name: "Version details" })).toBeNull();
  expect(screen.queryByText("stable")).toBeNull();
  expect(screen.queryByText(/The previous details are still shown/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry refresh" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry version" })).toBeNull();
  const nav = screen.getByRole("navigation", { name: "Job sections" });
  expect(
    within(nav)
      .getByText("Versions", { selector: "[aria-disabled]" })
      .getAttribute("aria-disabled"),
  ).toBe("true");
});

it("offers Retry refresh when default conflict recovery changes the default and the version read fails", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: null },
      { version: 2, label: null },
      { version: 3, label: null },
    ],
  });
  let externalUpdate = false;
  let failVersion = false;
  const baseSend = store.send;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (
        method === "PUT" &&
        url.pathname.endsWith("/default") &&
        !externalUpdate
      ) {
        externalUpdate = true;
        store.updateDefaultExternally(3);
        failVersion = true;
      }
      if (
        method === "GET" &&
        failVersion &&
        url.pathname === "/v1/jobs/catalog-api/versions/2"
      ) {
        failVersion = false;
        return Response.json(
          { code: "internal_error", message: "Version refresh unavailable." },
          { status: 500 },
        );
      }
      return baseSend(input, options);
    }),
  );
  renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(
    within(selected).getByRole("button", { name: "Make default" }),
  );
  const confirmation = await screen.findByRole("dialog", {
    name: "Make v2 the default?",
  });
  await user.click(
    within(confirmation).getByRole("button", { name: "Make default" }),
  );

  expect(
    await screen.findByText(
      /The latest job details could not be refreshed\. Could not refresh version v2\. Version refresh unavailable\./,
    ),
  ).toBeTruthy();
  let dialog = screen.getByRole("dialog", { name: "Make v2 the default?" });
  expect(
    within(dialog).queryByText(/Refreshing the latest job details/),
  ).toBeNull();
  expect(
    (
      within(dialog).getByRole("button", {
        name: "Make default",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(
    (
      within(dialog).getByRole("button", {
        name: "Cancel",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(false);
  await user.click(
    within(dialog).getByRole("button", { name: "Retry refresh" }),
  );
  await waitFor(() =>
    expect(
      within(dialog).queryByText(/latest job details could not be refreshed/i),
    ).toBeNull(),
  );
  dialog = screen.getByRole("dialog", { name: "Make v2 the default?" });
  expect(
    await within(dialog).findByText(
      /The latest default is now v3, and the details were refreshed\./,
    ),
  ).toBeTruthy();
  expect(
    (
      within(dialog).getByRole("button", {
        name: "Make default",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(false);
});

it("offers Retry refresh when label conflict recovery changes the default and the version read fails", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: "baseline" },
      { version: 2, label: "stable" },
      { version: 3, label: null },
    ],
  });
  let externalUpdate = false;
  let failVersion = false;
  const baseSend = store.send;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (
        method === "PUT" &&
        url.pathname.endsWith("/label") &&
        !externalUpdate
      ) {
        externalUpdate = true;
        store.updateLabelExternally(1, "newer");
        store.updateDefaultExternally(3);
        failVersion = true;
      }
      if (
        method === "GET" &&
        failVersion &&
        url.pathname === "/v1/jobs/catalog-api/versions/1"
      ) {
        failVersion = false;
        return Response.json(
          { code: "internal_error", message: "Version refresh unavailable." },
          { status: 500 },
        );
      }
      return baseSend(input, options);
    }),
  );
  renderApp("/ui/jobs/catalog-api/versions/1?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(
    within(selected).getByRole("button", { name: "Edit label" }),
  );
  let draft = screen.getByRole("textbox", {
    name: "Version label",
  }) as HTMLInputElement;
  await user.clear(draft);
  await user.type(draft, "fresh");
  await user.click(within(selected).getByRole("button", { name: "Save" }));

  const title = await screen.findByText(
    "The latest job details could not be refreshed.",
  );
  const conflictAlert = title.closest<HTMLElement>('[role="alert"]')!;
  expect(conflictAlert.textContent).toContain("Your draft is preserved.");
  expect(conflictAlert.textContent).toContain(
    "Choose Retry refresh before trying again.",
  );
  expect(screen.queryByText(/The previous details are still shown/)).toBeNull();
  expect(draft.value).toBe("fresh");
  expect(draft.disabled).toBe(true);
  expect(store.writes).toHaveLength(1);
  expect(store.writes[0].body).toEqual({
    label: "fresh",
    modify_index: 2,
  });

  await user.click(
    within(conflictAlert).getByRole("button", { name: "Retry refresh" }),
  );
  expect(
    await screen.findByText(
      /The latest details are shown\. The current label for catalog-api v1 is “newer”\. Your draft is preserved\./,
    ),
  ).toBeTruthy();
  await waitFor(() => {
    draft = screen.getByRole<HTMLInputElement>("textbox", {
      name: "Version label",
    });
    expect(draft.disabled).toBe(false);
    expect(draft.value).toBe("fresh");
  });
});

it("settles label conflict recovery when the scoped version retry restores details", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: "baseline" },
      { version: 2, label: "stable" },
      { version: 3, label: null },
    ],
  });
  let externalUpdate = false;
  let failVersion = false;
  const baseSend = store.send;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (
        method === "PUT" &&
        url.pathname.endsWith("/label") &&
        !externalUpdate
      ) {
        externalUpdate = true;
        store.updateLabelExternally(1, "newer");
        store.updateDefaultExternally(3);
        failVersion = true;
      }
      if (
        method === "GET" &&
        failVersion &&
        url.pathname === "/v1/jobs/catalog-api/versions/1"
      ) {
        failVersion = false;
        return Response.json(
          { code: "internal_error", message: "Version refresh unavailable." },
          { status: 500 },
        );
      }
      return baseSend(input, options);
    }),
  );
  renderApp("/ui/jobs/catalog-api/versions/1?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(
    within(selected).getByRole("button", { name: "Edit label" }),
  );
  let draft = screen.getByRole("textbox", {
    name: "Version label",
  }) as HTMLInputElement;
  await user.clear(draft);
  await user.type(draft, "fresh");
  await user.click(within(selected).getByRole("button", { name: "Save" }));

  const title = await screen.findByText(
    "The latest job details could not be refreshed.",
  );
  const conflictAlert = title.closest<HTMLElement>('[role="alert"]')!;
  expect(
    within(conflictAlert).getByRole("button", { name: "Retry refresh" }),
  ).toBeTruthy();
  await user.click(
    within(screen.getByRole("region", { name: "Version details" })).getByRole(
      "button",
      { name: "Retry version" },
    ),
  );

  expect(
    await screen.findByText(
      /The latest details are shown\. The current label for catalog-api v1 is “newer”\. Your draft is preserved\./,
    ),
  ).toBeTruthy();
  expect(
    screen.queryByText("The latest job details could not be refreshed."),
  ).toBeNull();
  await waitFor(() => {
    draft = screen.getByRole<HTMLInputElement>("textbox", {
      name: "Version label",
    });
    expect(draft.disabled).toBe(false);
    expect(draft.value).toBe("fresh");
  });
});

it("settles label conflict recovery into the missing-version state when the refresh confirms it is gone", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: "baseline" },
      { version: 2, label: "stable" },
      { version: 3, label: null },
    ],
  });
  let externalUpdate = false;
  let hideVersion = false;
  const baseSend = store.send;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (
        method === "PUT" &&
        url.pathname.endsWith("/label") &&
        !externalUpdate
      ) {
        externalUpdate = true;
        store.updateLabelExternally(1, "newer");
        store.updateDefaultExternally(3);
        hideVersion = true;
      }
      if (
        method === "GET" &&
        hideVersion &&
        url.pathname === "/v1/jobs/catalog-api/versions/1"
      )
        return Response.json(
          { code: "version_not_found", message: "Version not found." },
          { status: 404 },
        );
      return baseSend(input, options);
    }),
  );
  renderApp("/ui/jobs/catalog-api/versions/1?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(
    within(selected).getByRole("button", { name: "Edit label" }),
  );
  const draft = screen.getByRole("textbox", {
    name: "Version label",
  }) as HTMLInputElement;
  await user.clear(draft);
  await user.type(draft, "fresh");
  await user.click(within(selected).getByRole("button", { name: "Save" }));

  expect(
    await screen.findByText("Version v1 was not found in namespace “dev”."),
  ).toBeTruthy();
  expect(
    screen.queryByText("The job changed before your label was saved."),
  ).toBeNull();
  expect(screen.queryByText(/Refreshing the latest job details/)).toBeNull();
  expect(screen.queryByRole("textbox", { name: "Version label" })).toBeNull();
  expect(
    within(screen.getByRole("region", { name: "Version details" }))
      .getByRole("link", { name: "Job overview" })
      .getAttribute("href"),
  ).toBe("/ui/jobs/catalog-api?namespace=dev");
  expect(screen.queryByRole("button", { name: "Retry refresh" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry version" })).toBeNull();
});

it("settles default conflict recovery into the missing-version state when the refresh confirms it is gone", async () => {
  const user = userEvent.setup();
  const store = editableFixture({
    defaultVersion: 1,
    modifyIndex: 2,
    versionOptions: [
      { version: 1, label: null },
      { version: 2, label: null },
      { version: 3, label: null },
    ],
  });
  let externalUpdate = false;
  let hideVersion = false;
  const baseSend = store.send;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      if (
        method === "PUT" &&
        url.pathname.endsWith("/default") &&
        !externalUpdate
      ) {
        externalUpdate = true;
        store.updateDefaultExternally(3);
        hideVersion = true;
      }
      if (
        method === "GET" &&
        hideVersion &&
        url.pathname === "/v1/jobs/catalog-api/versions/2"
      )
        return Response.json(
          { code: "version_not_found", message: "Version not found." },
          { status: 404 },
        );
      return baseSend(input, options);
    }),
  );
  renderApp("/ui/jobs/catalog-api/versions/2?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const selected = screen.getByRole("region", { name: "Version details" });
  await user.click(
    within(selected).getByRole("button", { name: "Make default" }),
  );
  const confirmation = await screen.findByRole("dialog", {
    name: "Make v2 the default?",
  });
  await user.click(
    within(confirmation).getByRole("button", { name: "Make default" }),
  );

  expect(
    await screen.findByText("Version v2 was not found in namespace “dev”."),
  ).toBeTruthy();
  expect(
    screen.queryByRole("dialog", { name: "Make v2 the default?" }),
  ).toBeNull();
  expect(
    screen.queryByRole("dialog", { name: "Update in progress" }),
  ).toBeNull();
  expect(screen.queryByText(/Refreshing the latest job details/)).toBeNull();
  expect(
    screen.queryByText(/latest job details could not be refreshed/i),
  ).toBeNull();
  expect(
    within(screen.getByRole("region", { name: "Version details" }))
      .getByRole("link", { name: "Job overview" })
      .getAttribute("href"),
  ).toBe("/ui/jobs/catalog-api?namespace=dev");
  expect(screen.queryByRole("button", { name: "Retry refresh" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry version" })).toBeNull();
});
