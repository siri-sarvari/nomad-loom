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
      const found = histories[key(namespace, id)];
      return found
        ? Response.json(found)
        : Response.json(
            { code: "job_not_found", message: "Job not found." },
            { status: 404 },
          );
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
  expect(screen.getByText("dev / catalog-api")).toBeTruthy();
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
  const time = details.querySelector("time")!;
  expect(time.getAttribute("datetime")).toBe("2026-12-15T14:30:00Z");
  expect(time.textContent).toBe("15 Dec 2026");
  expect(
    within(details)
      .getByRole("link", { name: "View version" })
      .getAttribute("href"),
  ).toBe("/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat");

  expect(requestedPaths(send)).toEqual([
    "/v1/jobs/catalog-api?namespace=dev",
    "/v1/jobs/catalog-api/versions/2?namespace=dev",
    "/v1/jobs/catalog-api/dependents?namespace=dev",
  ]);
  expect(requestedPaths(send).some((path) => path.includes("/source"))).toBe(
    false,
  );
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
      name: "catalog-api v2",
    }),
  ).toBe(document.activeElement);
  expect(screen.getByText("dev / catalog-api")).toBeTruthy();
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

  const selected = screen.getByRole("region", { name: "Selected version" });
  expect(
    within(selected).getByRole("heading", {
      name: "Selected version v2",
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
  await screen.findByRole("heading", { level: 1, name: "catalog-api v2" });
  const historyLength = history.length;

  await chooseVersion(user, /v1/);
  await waitFor(() =>
    expect(locationNow()).toBe(
      "/ui/jobs/catalog-api/versions/1?namespace=dev&q=cat",
    ),
  );
  expect(history.length).toBe(historyLength + 1);
  expect(
    await screen.findByRole("heading", { level: 1, name: "catalog-api v1" }),
  ).toBe(document.activeElement);
  const selected = screen.getByRole("region", { name: "Selected version" });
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
    await screen.findByRole("heading", { level: 1, name: "catalog-api v2" }),
  ).toBe(document.activeElement);
  expect(
    within(screen.getByRole("region", { name: "Selected version" })).getByText(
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
  expect(screen.getByText("dev / missing")).toBeTruthy();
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
      name: "catalog-api v9",
    }),
  ).toBe(document.activeElement);
  const selected = screen.getByRole("region", { name: "Selected version" });
  expect(
    within(selected).getByText("Version v9 was not found in namespace “dev”."),
  ).toBeTruthy();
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
    within(screen.getByRole("region", { name: "Selected version" })).getByText(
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
    name: "Selected version",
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
  expect(screen.getByText("dev / a/versions")).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "Versions (1)" }).getAttribute("href"),
  ).toBe("/ui/jobs/a%2Fversions/versions/1?namespace=dev");
  expect(requestedPaths(send)).toEqual([
    "/v1/jobs/a%2Fversions?namespace=dev",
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
  expect(screen.getByText("dev / a%2Fversions")).toBeTruthy();
  expect(requestedPaths(send)).toEqual([
    "/v1/jobs/a%252Fversions?namespace=dev",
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
      name: "a/versions v1",
    }),
  ).toBe(document.activeElement);
  expect(screen.getByText("dev / a/versions")).toBeTruthy();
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
  expect(await screen.findByRole("heading", { level: 1, name: "a v2" })).toBe(
    document.activeElement,
  );
  expect(screen.getByText("dev / a")).toBeTruthy();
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
    name: "Incoming references across all versions (3)",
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
    await screen.findByRole("heading", { level: 1, name: "database v1" }),
  ).toBe(document.activeElement);
  let selected = screen.getByRole("region", { name: "Selected version" });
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
    await screen.findByRole("heading", { level: 1, name: "database v2" }),
  ).toBe(document.activeElement);
  selected = screen.getByRole("region", { name: "Selected version" });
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
      name: "Incoming references across all versions (1)",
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
    name: "Incoming references across all versions (0)",
  });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await user.click(toggle);
  const incoming = screen.getByRole("region", {
    name: "Incoming references across all versions",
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
    name: "Incoming references across all versions",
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
    name: "Incoming references across all versions",
  });
  const table = await within(incoming).findByRole("table", {
    name: "Incoming references",
  });
  expect(
    within(table).getByRole("link", { name: "catalog-api v2" }),
  ).toBeTruthy();
  expect(
    screen.getByRole("button", {
      name: "Incoming references across all versions (1)",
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
    await screen.findByRole("heading", { level: 1, name: "database v2" }),
  ).toBe(document.activeElement);
  expect(
    await screen.findByText(
      "Could not load incoming references. Dependents unavailable.",
    ),
  ).toBeTruthy();
  const selected = screen.getByRole("region", { name: "Selected version" });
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
  await screen.findByRole("heading", { level: 1, name: "catalog-api v2" });
  const toggle = screen.getByRole("button", { name: "History" });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  const selected = screen.getByRole("region", { name: "Selected version" });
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
    await screen.findByRole("heading", { level: 1, name: "missing v2" }),
  ).toBe(document.activeElement);
  expect(screen.getByText("Job not found in namespace “dev”.")).toBeTruthy();
  const nav = screen.getByRole("navigation", { name: "Job sections" });
  expect(within(nav).queryByRole("link", { name: "Versions" })).toBeNull();
  const versions = within(nav).getByRole("button", { name: "Versions" });
  expect(versions.hasAttribute("disabled")).toBe(true);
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
