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

beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      media: "",
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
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

type JobRecord = {
  job_id: string;
  namespace: string;
  default_version: number;
  version_count: number;
  modify_index: number;
};

type DependentRow = {
  job_id: string;
  version: number;
  required_version: number;
};

function job(
  job_id: string,
  namespace = "dev",
  default_version = 1,
  version_count = 1,
  modify_index = version_count,
): JobRecord {
  return { job_id, namespace, default_version, version_count, modify_index };
}

function fixture({
  jobs = [],
  dependents = {},
}: {
  jobs?: JobRecord[];
  dependents?: Record<string, DependentRow[]>;
}) {
  const jobMap = new Map<string, JobRecord>();
  for (const entry of jobs) {
    jobMap.set(key(entry.namespace, entry.job_id), { ...entry });
  }
  const dependentMap = new Map<string, DependentRow[]>();
  for (const [entryKey, rows] of Object.entries(dependents)) {
    dependentMap.set(
      entryKey,
      rows.map((row) => ({ ...row })),
    );
  }
  const deletes: Array<{
    namespace: string;
    id: string;
    modify_index: number;
  }> = [];
  let deleteOverride:
    | ((
        index: number,
        target: { namespace: string; id: string },
      ) => Response | undefined | Promise<Response | undefined>)
    | null = null;
  let dependentsFailures = 0;
  let jobFailures = 0;

  const send = vi.fn(
    async (input: string | URL | Request, options?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = options?.method ?? "GET";
      const namespace = url.searchParams.get("namespace") ?? "default";
      const jsonError = (status: number, code: string, message: string) =>
        Response.json({ code, message }, { status });

      if (url.pathname === "/v1/namespaces" && method === "GET") {
        return Response.json(
          [
            ...new Set([...jobMap.values()].map((entry) => entry.namespace)),
          ].sort(),
        );
      }
      if (url.pathname === "/v1/jobs" && method === "GET") {
        return Response.json(
          [...jobMap.values()]
            .filter((entry) => entry.namespace === namespace)
            .sort((a, b) => a.job_id.localeCompare(b.job_id)),
        );
      }
      const match = /^\/v1\/jobs\/([^/]+)(?:\/(.*))?$/.exec(url.pathname);
      if (!match)
        throw new Error(`Unexpected request ${method} ${url.pathname}`);
      const id = decodeURIComponent(match[1]);
      const suffix = match[2] ?? "";
      const entryKey = key(namespace, id);
      const found = jobMap.get(entryKey);

      if (method === "GET") {
        if (!suffix) {
          if (jobFailures > 0) {
            jobFailures -= 1;
            return jsonError(
              500,
              "internal_error",
              "Job metadata unavailable.",
            );
          }
          return found
            ? Response.json(found)
            : jsonError(404, "job_not_found", "Job not found.");
        }
        if (!found) return jsonError(404, "job_not_found", "Job not found.");
        if (suffix === "dependents") {
          if (dependentsFailures > 0) {
            dependentsFailures -= 1;
            return jsonError(500, "internal_error", "References unavailable.");
          }
          return Response.json(dependentMap.get(entryKey) ?? []);
        }
        if (suffix === "versions") {
          return Response.json(
            Array.from({ length: found.version_count }, (_, index) => ({
              version: index + 1,
              label: null,
              registered_at: "2026-12-18T14:30:00Z",
              is_default: index + 1 === found.default_version,
            })).reverse(),
          );
        }
        const versionMatch = /^versions\/([1-9]\d*)$/.exec(suffix);
        if (versionMatch) {
          const version = Number(versionMatch[1]);
          if (version > found.version_count)
            return jsonError(404, "version_not_found", "Version not found.");
          return Response.json({
            job_id: id,
            namespace,
            version,
            label: null,
            registered_at: "2026-12-18T14:30:00Z",
            is_default: version === found.default_version,
            dependencies: [],
          });
        }
        throw new Error(`Unexpected request ${method} ${url.pathname}`);
      }

      if (method === "DELETE" && !suffix) {
        const index = Number(url.searchParams.get("modify_index"));
        deletes.push({ namespace, id, modify_index: index });
        if (deleteOverride) {
          const response = await deleteOverride(index, { namespace, id });
          if (response) return response;
        }
        if (!found) return jsonError(404, "job_not_found", "Job not found.");
        if (index !== found.modify_index)
          return jsonError(
            409,
            "modify_index_conflict",
            "The job changed. Refresh the job before retrying.",
          );
        if ((dependentMap.get(entryKey) ?? []).length > 0)
          return jsonError(
            409,
            "job_referenced",
            "Another registered version still references this job.",
          );
        jobMap.delete(entryKey);
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected request ${method} ${url.pathname}`);
    },
  );

  return {
    send,
    deletes,
    addDependent(namespace: string, id: string, row: DependentRow) {
      const entryKey = key(namespace, id);
      dependentMap.set(entryKey, [...(dependentMap.get(entryKey) ?? []), row]);
    },
    registerVersion(namespace: string, id: string) {
      const entryKey = key(namespace, id);
      const found = jobMap.get(entryKey);
      if (!found) throw new Error("job missing");
      jobMap.set(entryKey, {
        ...found,
        version_count: found.version_count + 1,
        modify_index: found.modify_index + 1,
      });
    },
    failDependents(count = 1) {
      dependentsFailures = count;
    },
    failJob(count = 1) {
      jobFailures = count;
    },
    removeJob(namespace: string, id: string) {
      jobMap.delete(key(namespace, id));
    },
    setDeleteOverride(
      override:
        | ((
            index: number,
            target: { namespace: string; id: string },
          ) => Response | undefined | Promise<Response | undefined>)
        | null,
    ) {
      deleteOverride = override;
    },
    job(namespace: string, id: string) {
      return jobMap.get(key(namespace, id));
    },
  };
}

function requestedPaths(send: ReturnType<typeof vi.fn>) {
  return send.mock.calls.map(([input]) => {
    const url = new URL(String(input), "http://localhost");
    return url.pathname + url.search;
  });
}

async function openUnregister(user: User) {
  const actions = screen.getByRole("button", { name: "Actions" });
  await user.click(actions);
  const menu = await screen.findByRole("menu");
  await user.click(
    within(menu).getByRole("menuitem", { name: "Unregister job" }),
  );
  const dialog = await screen.findByRole("dialog");
  return { actions, dialog };
}

async function waitForEligible(dialog: HTMLElement) {
  await within(dialog).findByText("Namespace: dev");
}

it("keeps Unregister job in the header menu on both tabs and cancels with focus restored", async () => {
  const user = userEvent.setup();
  const store = fixture({
    jobs: [job("catalog-api", "dev", 2, 3, 4)],
  });
  vi.stubGlobal("fetch", store.send);
  renderApp("/ui/jobs/catalog-api?namespace=dev&q=cat");

  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  const { actions, dialog } = await openUnregister(user);
  await waitForEligible(dialog);

  expect(within(dialog).getByText("Namespace: dev")).toBeTruthy();
  expect(within(dialog).getByText("Job ID: catalog-api")).toBeTruthy();
  expect(within(dialog).getByText("Registered versions: 3")).toBeTruthy();
  expect(
    within(dialog).getByText(
      /permanently deletes all 3 registered versions and their original inputs\. This cannot be undone\./,
    ),
  ).toBeTruthy();
  expect(
    within(dialog).getByText(/cannot verify whether a Nomad job is running/i),
  ).toBeTruthy();
  expect(within(dialog).getByText(/does not stop workloads/i)).toBeTruthy();
  expect(
    within(dialog).getByRole<HTMLButtonElement>("button", {
      name: "Unregister job",
    }).disabled,
  ).toBe(false);
  const cancel = within(dialog).getByRole("button", { name: "Cancel" });
  expect(document.activeElement).toBe(cancel);
  const paths = requestedPaths(store.send);
  expect(paths.slice(-2)).toEqual([
    "/v1/jobs/catalog-api?namespace=dev",
    "/v1/jobs/catalog-api/dependents?namespace=dev",
  ]);

  await user.click(cancel);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(actions);
  expect(store.deletes).toEqual([]);

  const nav = screen.getByRole("navigation", { name: "Job sections" });
  await user.click(within(nav).getByRole("link", { name: "Versions (3)" }));
  await screen.findByRole("heading", { level: 1, name: "catalog-api v2" });
  const versionActions = screen.getByRole("button", { name: "Actions" });
  await user.click(versionActions);
  await user.click(
    within(await screen.findByRole("menu")).getByRole("menuitem", {
      name: "Unregister job",
    }),
  );
  const versionDialog = await screen.findByRole("dialog", {
    name: "Unregister job?",
  });
  await waitForEligible(versionDialog);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(versionActions);
  expect(store.deletes).toEqual([]);
});

it("shows fresh blockers including references from non-default consumer versions", async () => {
  const user = userEvent.setup();
  const store = fixture({
    jobs: [
      job("database", "dev", 2, 2, 3),
      job("catalog-worker", "dev", 3, 3, 3),
      job("reports", "dev", 1, 1, 1),
    ],
  });
  vi.stubGlobal("fetch", store.send);
  renderApp("/ui/jobs/database?namespace=dev&q=db");
  await screen.findByRole("heading", { level: 1, name: "database" });

  // New references do not change the prerequisite's modification index.
  store.addDependent("dev", "database", {
    job_id: "catalog-worker",
    version: 2,
    required_version: 1,
  });
  store.addDependent("dev", "database", {
    job_id: "reports",
    version: 1,
    required_version: 2,
  });

  const { dialog } = await openUnregister(user);
  const table = await within(dialog).findByRole("table", {
    name: "Incoming references",
  });
  expect(
    within(dialog).getByText(
      /cannot be unregistered because other registered versions still reference it\./i,
    ),
  ).toBeTruthy();
  expect(
    within(dialog).getByText(
      /including references from non-default consumer versions/i,
    ),
  ).toBeTruthy();
  expect(within(table).getAllByRole("row")).toHaveLength(3);
  expect(
    within(table)
      .getByRole("link", { name: "catalog-worker v2" })
      .getAttribute("href"),
  ).toBe("/ui/jobs/catalog-worker/versions/2?namespace=dev&q=db");
  expect(
    within(table)
      .getByRole("link", { name: "database v1" })
      .getAttribute("href"),
  ).toBe("/ui/jobs/database/versions/1?namespace=dev&q=db");
  expect(
    within(table)
      .getByRole("link", { name: "reports v1" })
      .getAttribute("href"),
  ).toBe("/ui/jobs/reports/versions/1?namespace=dev&q=db");
  expect(
    within(dialog).getByRole<HTMLButtonElement>("button", {
      name: "Unregister job",
    }).disabled,
  ).toBe(true);
  expect(store.deletes).toEqual([]);
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("offers Retry when removal eligibility cannot be checked", async () => {
  const user = userEvent.setup();
  const store = fixture({ jobs: [job("catalog-api", "dev", 1, 2, 2)] });
  vi.stubGlobal("fetch", store.send);
  renderApp("/ui/jobs/catalog-api?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  store.failDependents();

  const { dialog } = await openUnregister(user);
  expect(
    await within(dialog).findByText(
      "Could not check whether catalog-api can be unregistered. References unavailable.",
    ),
  ).toBeTruthy();
  expect(
    within(dialog).getByRole<HTMLButtonElement>("button", {
      name: "Unregister job",
    }).disabled,
  ).toBe(true);
  expect(store.deletes).toEqual([]);

  await user.click(within(dialog).getByRole("button", { name: "Retry" }));
  await waitForEligible(dialog);
  expect(within(dialog).getByText("Registered versions: 2")).toBeTruthy();
  expect(
    within(dialog).getByRole<HTMLButtonElement>("button", {
      name: "Unregister job",
    }).disabled,
  ).toBe(false);
  expect(
    requestedPaths(store.send).filter((path) =>
      path.startsWith("/v1/jobs/catalog-api/dependents"),
    ).length,
  ).toBeGreaterThanOrEqual(3);
});

it("refreshes a stale index, requires fresh confirmation and returns to Jobs preserving view state", async () => {
  const user = userEvent.setup();
  const store = fixture({
    jobs: [job("catalog-api", "dev", 1, 2, 2), job("worker", "other", 1, 1, 1)],
  });
  vi.stubGlobal("fetch", store.send);
  renderApp("/ui/jobs/catalog-api?namespace=dev&q=cat");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });

  const { dialog } = await openUnregister(user);
  await waitForEligible(dialog);
  expect(within(dialog).getByText("Registered versions: 2")).toBeTruthy();
  store.registerVersion("dev", "catalog-api");

  await user.click(
    within(dialog).getByRole("button", { name: "Unregister job" }),
  );
  expect(
    await within(dialog).findByText(
      /The job changed before it could be removed\. The latest namespace, job ID, version count and incoming references are shown\. Review them and confirm again to unregister the job\./,
    ),
  ).toBeTruthy();
  expect(within(dialog).getByText("Registered versions: 3")).toBeTruthy();
  expect(store.deletes).toEqual([
    { namespace: "dev", id: "catalog-api", modify_index: 2 },
  ]);
  const confirm = within(dialog).getByRole<HTMLButtonElement>("button", {
    name: "Unregister job",
  });
  await waitFor(() => expect(confirm.disabled).toBe(false));

  await user.click(confirm);
  await waitFor(() =>
    expect(locationNow()).toBe("/ui/jobs?namespace=dev&q=cat"),
  );
  expect(store.deletes).toEqual([
    { namespace: "dev", id: "catalog-api", modify_index: 2 },
    { namespace: "dev", id: "catalog-api", modify_index: 3 },
  ]);
  expect(
    await screen.findByText(
      /catalog-api was removed from namespace dev\. Every registered version and its original inputs were deleted\. Workloads were not stopped\./,
    ),
  ).toBeTruthy();
  expect(
    await screen.findByText("No jobs are registered in namespace “dev”."),
  ).toBeTruthy();
  const namespace = screen.getByRole<HTMLInputElement>("combobox", {
    name: "Namespace",
  });
  expect(namespace.value).toBe("dev");
  expect(
    screen.getByRole<HTMLInputElement>("searchbox", { name: "Search jobs" })
      .value,
  ).toBe("cat");
  await user.click(namespace);
  const options = within(screen.getByRole("listbox"))
    .getAllByRole("option")
    .map((option) => option.textContent);
  expect(options).toEqual(["default", "other"]);
  await user.keyboard("{Escape}");
});

it("replaces confirmation with refreshed blockers after a new reference appears", async () => {
  const user = userEvent.setup();
  const store = fixture({ jobs: [job("database", "dev", 1, 1, 1)] });
  vi.stubGlobal("fetch", store.send);
  renderApp("/ui/jobs/database?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "database" });

  const { dialog } = await openUnregister(user);
  await waitForEligible(dialog);
  store.addDependent("dev", "database", {
    job_id: "catalog-worker",
    version: 1,
    required_version: 1,
  });
  await user.click(
    within(dialog).getByRole("button", { name: "Unregister job" }),
  );
  expect(
    await within(dialog).findByText(
      /A new reference blocks removal\. Another registered version now references this job\. Review the updated blockers\./,
    ),
  ).toBeTruthy();
  const table = await within(dialog).findByRole("table", {
    name: "Incoming references",
  });
  expect(
    within(table).getByRole("link", { name: "catalog-worker v1" }),
  ).toBeTruthy();
  expect(
    within(dialog).getByRole<HTMLButtonElement>("button", {
      name: "Unregister job",
    }).disabled,
  ).toBe(true);
  expect(store.deletes).toHaveLength(1);
  expect(store.job("dev", "database")).toBeTruthy();
});

it.each([
  { status: 500, code: "modify_index_conflict" },
  { status: 400, code: "job_referenced" },
] as const)(
  "treats an unexpected $status $code removal error as an unknown outcome",
  async ({ status, code }) => {
    const user = userEvent.setup();
    const store = fixture({ jobs: [job("catalog-api", "dev", 1, 1, 1)] });
    store.setDeleteOverride(() =>
      Response.json({ code, message: "Unexpected removal error." }, { status }),
    );
    vi.stubGlobal("fetch", store.send);
    renderApp("/ui/jobs/catalog-api?namespace=dev");
    await screen.findByRole("heading", { level: 1, name: "catalog-api" });

    const { dialog } = await openUnregister(user);
    await waitForEligible(dialog);
    await user.click(
      within(dialog).getByRole("button", { name: "Unregister job" }),
    );
    expect(
      await within(dialog).findByText(
        /The removal may not have completed\. The latest job details are shown\. Check them and confirm again only if you still want to unregister the job\./,
      ),
    ).toBeTruthy();
    expect(
      within(dialog).queryByText(
        /The job changed before it could be removed\./,
      ),
    ).toBeNull();
    expect(
      within(dialog).queryByText(/A new reference blocks removal\./),
    ).toBeNull();
    expect(store.deletes).toHaveLength(1);
    const confirm = within(dialog).getByRole<HTMLButtonElement>("button", {
      name: "Unregister job",
    });
    await waitFor(() => expect(confirm.disabled).toBe(false));
  },
);

it("refreshes after an unknown removal outcome without replaying the write", async () => {
  const user = userEvent.setup();
  const store = fixture({ jobs: [job("catalog-api", "dev", 1, 1, 1)] });
  let failed = false;
  store.setDeleteOverride(() => {
    if (failed) return undefined;
    failed = true;
    return Response.json(
      { code: "internal_error", message: "Registry unavailable." },
      { status: 500 },
    );
  });
  vi.stubGlobal("fetch", store.send);
  renderApp("/ui/jobs/catalog-api?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });

  const { dialog } = await openUnregister(user);
  await waitForEligible(dialog);
  await user.click(
    within(dialog).getByRole("button", { name: "Unregister job" }),
  );
  expect(
    await within(dialog).findByText(
      /The removal may not have completed\. The latest job details are shown\. Check them and confirm again only if you still want to unregister the job\./,
    ),
  ).toBeTruthy();
  expect(store.deletes).toHaveLength(1);
  const confirm = within(dialog).getByRole<HTMLButtonElement>("button", {
    name: "Unregister job",
  });
  await waitFor(() => expect(confirm.disabled).toBe(false));

  await user.click(confirm);
  await waitFor(() => expect(locationNow()).toBe("/ui/jobs?namespace=dev"));
  expect(store.deletes).toHaveLength(2);
  expect(
    await screen.findByText(/catalog-api was removed from namespace dev\./),
  ).toBeTruthy();
});

it("retries when the initial job metadata check fails", async () => {
  const user = userEvent.setup();
  const store = fixture({ jobs: [job("catalog-api", "dev", 1, 2, 2)] });
  vi.stubGlobal("fetch", store.send);
  renderApp("/ui/jobs/catalog-api?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  store.failJob();

  const { dialog } = await openUnregister(user);
  expect(
    await within(dialog).findByText(
      "Could not check whether catalog-api can be unregistered. Job metadata unavailable.",
    ),
  ).toBeTruthy();
  expect(
    within(dialog).getByRole<HTMLButtonElement>("button", {
      name: "Unregister job",
    }).disabled,
  ).toBe(true);

  await user.click(within(dialog).getByRole("button", { name: "Retry" }));
  await waitForEligible(dialog);
  expect(within(dialog).getByText("Registered versions: 2")).toBeTruthy();
  expect(store.deletes).toEqual([]);
});

it("closes the dialog and requires a fresh check when navigating to another job", async () => {
  const user = userEvent.setup();
  const store = fixture({
    jobs: [job("job-a", "dev", 1, 2, 2), job("job-b", "dev", 1, 1, 1)],
  });
  vi.stubGlobal("fetch", store.send);
  const router = renderApp("/ui/jobs/job-a/versions/1?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "job-a v1" });

  const { dialog } = await openUnregister(user);
  await waitForEligible(dialog);
  expect(within(dialog).getByText("Registered versions: 2")).toBeTruthy();

  await act(async () => {
    await router.navigate("/ui/jobs/job-b/versions/1?namespace=dev");
  });
  await screen.findByRole("heading", { level: 1, name: "job-b v1" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(store.deletes).toEqual([]);

  const next = await openUnregister(user);
  await waitForEligible(next.dialog);
  expect(within(next.dialog).getByText("Registered versions: 1")).toBeTruthy();
  expect(
    within(next.dialog).getByText(
      /permanently deletes its only registered version and its original inputs\. This cannot be undone\./,
    ),
  ).toBeTruthy();
  await user.click(
    within(next.dialog).getByRole("button", { name: "Unregister job" }),
  );
  await waitFor(() => expect(locationNow()).toBe("/ui/jobs?namespace=dev"));
  expect(store.deletes).toEqual([
    { namespace: "dev", id: "job-b", modify_index: 1 },
  ]);
});

it.each([
  {
    tab: "overview",
    path: "/ui/jobs/catalog-api?namespace=dev&q=cat",
    heading: "catalog-api",
  },
  {
    tab: "version",
    path: "/ui/jobs/catalog-api/versions/1?namespace=dev&q=cat",
    heading: "catalog-api v1",
  },
])(
  "blocks navigation during removal on the $tab route and returns to Jobs after the pending write succeeds",
  async ({ tab, path, heading }) => {
    const user = userEvent.setup();
    const store = fixture({ jobs: [job("catalog-api", "dev", 2, 2, 2)] });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const requestStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    store.setDeleteOverride(async () => {
      started();
      await gate;
      return undefined;
    });
    vi.stubGlobal("fetch", store.send);
    const router = renderApp(path);
    await screen.findByRole("heading", { level: 1, name: heading });
    const selected =
      tab === "version"
        ? screen.getByRole("region", { name: "Selected version" })
        : null;

    const { dialog } = await openUnregister(user);
    await waitForEligible(dialog);
    await user.click(
      within(dialog).getByRole("button", { name: "Unregister job" }),
    );
    await requestStarted;
    const confirm = within(dialog).getByRole<HTMLButtonElement>("button", {
      name: "Unregister job",
    });
    await waitFor(() => expect(confirm.disabled).toBe(true));
    expect(store.deletes).toHaveLength(1);
    if (selected) {
      expect(
        within(selected).getByRole<HTMLButtonElement>("button", {
          name: "Add label",
          hidden: true,
        }).disabled,
      ).toBe(true);
      expect(
        within(selected).getByRole<HTMLButtonElement>("button", {
          name: "Make default",
          hidden: true,
        }).disabled,
      ).toBe(true);
    }

    await act(async () => {
      void router.navigate("/ui/jobs?namespace=dev");
    });
    expect(
      await screen.findByRole("dialog", { name: "Removal in progress" }),
    ).toBeTruthy();
    expect(locationNow()).toBe(path);
    expect(
      screen.queryByRole("dialog", { name: "Unregister job?" }),
    ).toBeNull();

    release();
    await waitFor(() =>
      expect(locationNow()).toBe("/ui/jobs?namespace=dev&q=cat"),
    );
    expect(
      await screen.findByText(/catalog-api was removed from namespace dev\./),
    ).toBeTruthy();
    expect(store.deletes).toHaveLength(1);
  },
);

it("keeps the removal destination when an unrelated navigation races the successful response", async () => {
  const user = userEvent.setup();
  const store = fixture({ jobs: [job("catalog-api", "dev", 1, 1, 1)] });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const requestStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  store.setDeleteOverride(async () => {
    started();
    await gate;
    return undefined;
  });
  vi.stubGlobal("fetch", store.send);
  const router = renderApp(
    "/ui/jobs/catalog-api/versions/1?namespace=dev&q=cat",
  );
  await screen.findByRole("heading", { level: 1, name: "catalog-api v1" });

  const { dialog } = await openUnregister(user);
  await waitForEligible(dialog);
  await user.click(
    within(dialog).getByRole("button", { name: "Unregister job" }),
  );
  await requestStarted;

  await act(async () => {
    release();
    for (let index = 0; index < 20; index += 1) await Promise.resolve();
    void router.navigate("/ui/register");
  });
  await waitFor(() =>
    expect(locationNow()).toBe("/ui/jobs?namespace=dev&q=cat"),
  );
  expect(
    await screen.findByText(/catalog-api was removed from namespace dev\./),
  ).toBeTruthy();
  expect(store.deletes).toHaveLength(1);
});

it("returns to Jobs after staying on a blocked removal and then completing the write", async () => {
  const user = userEvent.setup();
  const store = fixture({ jobs: [job("catalog-api", "dev", 1, 1, 1)] });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const requestStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  store.setDeleteOverride(async () => {
    started();
    await gate;
    return undefined;
  });
  vi.stubGlobal("fetch", store.send);
  const router = renderApp(
    "/ui/jobs/catalog-api/versions/1?namespace=dev&q=cat",
  );
  await screen.findByRole("heading", { level: 1, name: "catalog-api v1" });

  const { dialog } = await openUnregister(user);
  await waitForEligible(dialog);
  await user.click(
    within(dialog).getByRole("button", { name: "Unregister job" }),
  );
  await requestStarted;
  await act(async () => {
    void router.navigate("/ui/jobs/catalog-api?namespace=dev&q=cat");
  });
  expect(
    await screen.findByRole("dialog", { name: "Removal in progress" }),
  ).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Stay here" }));
  expect(
    await screen.findByRole("dialog", { name: "Unregister job?" }),
  ).toBeTruthy();
  expect(locationNow()).toBe(
    "/ui/jobs/catalog-api/versions/1?namespace=dev&q=cat",
  );

  release();
  await waitFor(() =>
    expect(locationNow()).toBe("/ui/jobs?namespace=dev&q=cat"),
  );
  expect(
    await screen.findByText(/catalog-api was removed from namespace dev\./),
  ).toBeTruthy();
  expect(store.deletes).toHaveLength(1);
});

it("keeps an unknown removal on the version route with a focused warning, retry and navigation recovery", async () => {
  const user = userEvent.setup();
  const store = fixture({ jobs: [job("catalog-api", "dev", 2, 2, 2)] });
  let deleteAttempts = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const requestStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  store.setDeleteOverride(async () => {
    deleteAttempts += 1;
    if (deleteAttempts === 1) {
      started();
      await gate;
      return Response.json(
        { code: "internal_error", message: "Registry unavailable." },
        { status: 500 },
      );
    }
    return undefined;
  });
  vi.stubGlobal("fetch", store.send);
  const router = renderApp(
    "/ui/jobs/catalog-api/versions/1?namespace=dev&q=cat",
  );
  await screen.findByRole("heading", { level: 1, name: "catalog-api v1" });

  const { dialog } = await openUnregister(user);
  await waitForEligible(dialog);
  store.failJob();
  await user.click(
    within(dialog).getByRole("button", { name: "Unregister job" }),
  );
  await requestStarted;
  await act(async () => {
    void router.navigate("/ui/jobs/catalog-api?namespace=dev&q=cat");
  });
  expect(
    await screen.findByRole("dialog", { name: "Removal in progress" }),
  ).toBeTruthy();
  expect(locationNow()).toBe(
    "/ui/jobs/catalog-api/versions/1?namespace=dev&q=cat",
  );

  release();
  const warning = await screen.findByText(
    /The removal may have succeeded, but the latest job details could not be refreshed\. Check the registry before trying again\./,
  );
  const warningAlert = warning.closest('[role="alert"]')!;
  const recoveredDialog = await screen.findByRole("dialog", {
    name: "Unregister job?",
  });
  expect(
    await within(recoveredDialog).findByText(
      "Could not check whether catalog-api can be unregistered. Job metadata unavailable.",
    ),
  ).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(warningAlert));
  expect(locationNow()).toBe(
    "/ui/jobs/catalog-api/versions/1?namespace=dev&q=cat",
  );
  expect(
    screen.queryByRole("dialog", { name: "Removal in progress" }),
  ).toBeNull();
  expect(deleteAttempts).toBe(1);

  await user.click(
    within(recoveredDialog).getByRole("button", { name: "Retry" }),
  );
  const recoveredWarning = await screen.findByText(
    /The removal may not have completed\. The latest job details are shown\. Check them and confirm again only if you still want to unregister the job\./,
  );
  const recoveredAlert = recoveredWarning.closest('[role="alert"]')!;
  await waitFor(() => expect(document.activeElement).toBe(recoveredAlert));
  const confirm = within(recoveredDialog).getByRole<HTMLButtonElement>(
    "button",
    {
      name: "Unregister job",
    },
  );
  await waitFor(() => expect(confirm.disabled).toBe(false));
  expect(deleteAttempts).toBe(1);
  expect(locationNow()).toBe(
    "/ui/jobs/catalog-api/versions/1?namespace=dev&q=cat",
  );

  await user.click(confirm);
  await waitFor(() =>
    expect(locationNow()).toBe("/ui/jobs?namespace=dev&q=cat"),
  );
  expect(
    await screen.findByText(/catalog-api was removed from namespace dev\./),
  ).toBeTruthy();
  expect(deleteAttempts).toBe(2);
  expect(store.deletes).toHaveLength(2);
});

it("offers Return to Jobs when the job disappears before the check completes", async () => {
  const user = userEvent.setup();
  const store = fixture({ jobs: [job("catalog-api", "dev", 1, 2, 2)] });
  vi.stubGlobal("fetch", store.send);
  renderApp("/ui/jobs/catalog-api?namespace=dev&q=cat");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });
  store.removeJob("dev", "catalog-api");

  await openUnregister(user);
  const dialog = await screen.findByRole("dialog", { name: "Job not found" });
  expect(
    within(dialog).getByText(
      /Job catalog-api is no longer registered in namespace dev\. Return to Jobs to refresh the registry\./,
    ),
  ).toBeTruthy();
  await user.click(
    within(dialog).getByRole("button", { name: "Return to Jobs" }),
  );
  await waitFor(() =>
    expect(locationNow()).toBe("/ui/jobs?namespace=dev&q=cat"),
  );
  expect(store.deletes).toEqual([]);
});

it("refreshes the stale job view when closing after a missing-job delete", async () => {
  const user = userEvent.setup();
  const store = fixture({ jobs: [job("catalog-api", "dev", 1, 1, 1)] });
  vi.stubGlobal("fetch", store.send);
  renderApp("/ui/jobs/catalog-api?namespace=dev");
  await screen.findByRole("heading", { level: 1, name: "catalog-api" });

  const { dialog } = await openUnregister(user);
  await waitForEligible(dialog);
  store.removeJob("dev", "catalog-api");
  await user.click(
    within(dialog).getByRole("button", { name: "Unregister job" }),
  );
  const missingDialog = await screen.findByRole("dialog", {
    name: "Job not found",
  });
  expect(
    within(missingDialog).getByText(
      /The job is no longer registered\. It may have been removed before this request completed\./,
    ),
  ).toBeTruthy();
  expect(store.deletes).toHaveLength(1);

  await user.click(
    within(missingDialog).getByRole("button", { name: "Cancel" }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(
    await screen.findByText("Job not found in namespace “dev”."),
  ).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "Return to Jobs" }).getAttribute("href"),
  ).toBe("/ui/jobs?namespace=dev");
});
