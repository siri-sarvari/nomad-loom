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
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

function renderApp(path: string) {
  history.replaceState(null, "", path);
  const router = createBrowserRouter(routes);
  routers.push(router);
  const view = render(<App router={router} />);
  return { router, view };
}

type User = ReturnType<typeof userEvent.setup>;

function namespaceCombobox() {
  return screen.getByRole<HTMLInputElement>("combobox", {
    name: "Namespace",
  });
}

function visibleNamespaceOptions() {
  return within(screen.getByRole("listbox"))
    .getAllByRole("option")
    .map((option) => option.textContent);
}

async function namespaceOptions(user: User) {
  await user.click(namespaceCombobox());
  const options = visibleNamespaceOptions();
  await user.keyboard("{Escape}");
  return options;
}

async function chooseNamespace(user: User, namespace: string) {
  await user.click(namespaceCombobox());
  await user.click(await screen.findByRole("option", { name: namespace }));
}

function job(
  job_id: string,
  namespace: string,
  default_version = 1,
  version_count = 1,
) {
  return {
    job_id,
    namespace,
    default_version,
    version_count,
    modify_index: version_count,
  };
}

function registryFetch({
  namespaces,
  jobs,
}: {
  namespaces: string[];
  jobs: Record<string, ReturnType<typeof job>[]>;
}) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/v1/namespaces") return Response.json(namespaces);
    if (url.pathname === "/v1/jobs") {
      const namespace = url.searchParams.get("namespace") ?? "";
      return Response.json(jobs[namespace] ?? []);
    }
    return new Response("not found", { status: 404 });
  });
}

function locationNow() {
  return location.pathname + location.search;
}

it("browses and searches namespaces with identical job IDs and restores history", async () => {
  const user = userEvent.setup();
  vi.stubGlobal(
    "fetch",
    registryFetch({
      namespaces: ["production", "default", "development"],
      jobs: {
        default: [
          job("catalog-api", "default", 2, 3),
          job("catalog-worker", "default", 1, 1),
        ],
        development: [
          job("catalog-api", "development", 4, 2),
          job("worker", "development", 1, 1),
        ],
      },
    }),
  );
  renderApp("/ui/jobs?namespace=default");

  const table = await screen.findByRole("table", {
    name: "Jobs in namespace default",
  });
  expect(
    within(table)
      .getAllByRole("columnheader")
      .map((header) => header.textContent),
  ).toEqual(["Job ID", "Default version", "Version count"]);
  const defaultRow = within(table).getByRole("row", { name: /catalog-api/ });
  expect(
    within(defaultRow)
      .getByRole("link", { name: "catalog-api" })
      .getAttribute("href"),
  ).toBe("/ui/jobs/catalog-api?namespace=default");
  expect(within(defaultRow).getByText("v2")).toBeTruthy();
  expect(within(defaultRow).getByText("3")).toBeTruthy();
  expect(await namespaceOptions(user)).toEqual([
    "default",
    "development",
    "production",
  ]);
  expect(namespaceCombobox().value).toBe("default");
  expect(screen.queryByText("Loading namespaces…")).toBeNull();
  const historyLength = history.length;

  await chooseNamespace(user, "development");
  await waitFor(() =>
    expect(locationNow()).toBe("/ui/jobs?namespace=development"),
  );
  expect(history.length).toBe(historyLength + 1);
  const devTable = await screen.findByRole("table", {
    name: "Jobs in namespace development",
  });
  const devRow = within(devTable).getByRole("row", { name: /catalog-api/ });
  expect(within(devRow).getByText("v4")).toBeTruthy();
  expect(within(devRow).getByText("2")).toBeTruthy();
  expect(within(devTable).queryByText("catalog-worker")).toBeNull();
  expect(
    within(devTable)
      .getByRole("link", { name: "catalog-api" })
      .getAttribute("href"),
  ).toBe("/ui/jobs/catalog-api?namespace=development");

  const search = screen.getByRole<HTMLInputElement>("searchbox", {
    name: "Search jobs",
  });
  await user.type(search, "API");
  await waitFor(() =>
    expect(locationNow()).toBe("/ui/jobs?namespace=development&q=API"),
  );
  expect(history.length).toBe(historyLength + 1);
  expect(document.activeElement).toBe(search);
  expect(
    within(screen.getByRole("table", { name: "Jobs in namespace development" }))
      .getByRole("link", { name: "catalog-api" })
      .getAttribute("href"),
  ).toBe("/ui/jobs/catalog-api?namespace=development&q=API");
  expect(
    within(
      screen.getByRole("table", { name: "Jobs in namespace development" }),
    ).queryByText("worker"),
  ).toBeNull();

  await chooseNamespace(user, "default");
  await waitFor(() =>
    expect(locationNow()).toBe("/ui/jobs?namespace=default&q=API"),
  );
  const filteredDefault = await screen.findByRole("table", {
    name: "Jobs in namespace default",
  });
  const filteredRow = within(filteredDefault).getByRole("row", {
    name: /catalog-api/,
  });
  expect(within(filteredRow).getByText("v2")).toBeTruthy();
  expect(within(filteredRow).getByText("3")).toBeTruthy();
  expect(
    within(filteredRow)
      .getByRole("link", { name: "catalog-api" })
      .getAttribute("href"),
  ).toBe("/ui/jobs/catalog-api?namespace=default&q=API");
  expect(within(filteredDefault).queryByText("catalog-worker")).toBeNull();

  await chooseNamespace(user, "development");
  const devAgain = await screen.findByRole("table", {
    name: "Jobs in namespace development",
  });
  const jobLink = within(devAgain).getByRole("link", { name: "catalog-api" });
  expect(jobLink.getAttribute("href")).toBe(
    "/ui/jobs/catalog-api?namespace=development&q=API",
  );
  await user.click(jobLink);
  await waitFor(() =>
    expect(locationNow()).toBe(
      "/ui/jobs/catalog-api?namespace=development&q=API",
    ),
  );
  expect(
    screen.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeTruthy();

  history.back();
  await waitFor(() =>
    expect(locationNow()).toBe("/ui/jobs?namespace=development&q=API"),
  );
  await screen.findByRole("table", {
    name: "Jobs in namespace development",
  });
  expect(
    screen.getByRole<HTMLInputElement>("searchbox", { name: "Search jobs" })
      .value,
  ).toBe("API");
  expect(namespaceCombobox().value).toBe("development");
});

it("distinguishes loading, empty registry and empty namespace states", async () => {
  const user = userEvent.setup();
  const resolvers: Record<string, (response: Response) => void> = {};
  vi.stubGlobal(
    "fetch",
    vi.fn(
      (input: string | URL | Request) =>
        new Promise<Response>((resolve) => {
          resolvers[String(input)] = resolve;
        }),
    ),
  );
  renderApp("/ui/jobs?namespace=dev");
  expect(screen.getByRole("heading", { level: 1, name: "Jobs" })).toBe(
    document.activeElement,
  );
  expect(screen.getByText("Loading namespaces…")).toBeTruthy();
  expect(screen.getByText("Loading jobs…")).toBeTruthy();
  expect(
    screen.getByText("Loading namespaces…").closest('[aria-busy="true"]'),
  ).toBeNull();
  expect(
    screen.getByText("Loading jobs…").closest('[aria-busy="true"]'),
  ).toBeNull();
  expect(
    screen.queryByText(/development build supports navigation/),
  ).toBeNull();
  await act(async () => {
    resolvers["/v1/namespaces"]!(Response.json(["default", "dev"]));
    resolvers["/v1/jobs?namespace=dev"]!(Response.json([]));
  });
  expect(
    await screen.findByText("No jobs are registered in namespace “dev”."),
  ).toBeTruthy();
  expect(
    screen.getByText("Choose another namespace or register a job."),
  ).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "Register a job" }).getAttribute("href"),
  ).toBe("/ui/register");
  expect(await namespaceOptions(user)).toEqual(["default", "dev"]);

  cleanup();
  for (const router of routers.splice(0)) router.dispose();
  vi.stubGlobal(
    "fetch",
    registryFetch({ namespaces: [], jobs: { default: [] } }),
  );
  renderApp("/ui/jobs?namespace=default");
  expect(await screen.findByText("No jobs are registered yet.")).toBeTruthy();
  expect(
    screen
      .getByRole("link", { name: "Register the first job" })
      .getAttribute("href"),
  ).toBe("/ui/register");
  expect(await namespaceOptions(user)).toEqual(["default"]);
});

it("clears search without leaving the namespace and keeps focus in search", async () => {
  const user = userEvent.setup();
  vi.stubGlobal(
    "fetch",
    registryFetch({
      namespaces: ["dev"],
      jobs: {
        dev: [job("catalog-api", "dev", 2, 3), job("catalog-worker", "dev")],
      },
    }),
  );
  renderApp("/ui/jobs?namespace=dev");
  const search = await screen.findByRole<HTMLInputElement>("searchbox", {
    name: "Search jobs",
  });
  await screen.findByRole("table", { name: "Jobs in namespace dev" });
  await user.type(search, "worker");
  await waitFor(() =>
    expect(locationNow()).toBe("/ui/jobs?namespace=dev&q=worker"),
  );
  await user.tab();
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Clear search text" }),
  );
  await user.keyboard("{Enter}");
  await waitFor(() => expect(locationNow()).toBe("/ui/jobs?namespace=dev"));
  expect(document.activeElement).toBe(search);
  expect(
    within(screen.getByRole("table", { name: "Jobs in namespace dev" }))
      .getByText("catalog-api")
      .closest("a")!
      .getAttribute("href"),
  ).toBe("/ui/jobs/catalog-api?namespace=dev");

  await user.type(search, "missing");
  expect(
    await screen.findByText("No jobs in namespace “dev” match “missing”."),
  ).toBeTruthy();
  expect(locationNow()).toBe("/ui/jobs?namespace=dev&q=missing");
  await user.click(screen.getByRole("button", { name: "Clear search" }));
  await waitFor(() => expect(locationNow()).toBe("/ui/jobs?namespace=dev"));
  expect(document.activeElement).toBe(search);
  await screen.findByRole("table", { name: "Jobs in namespace dev" });
});

it("searches registered namespaces in the combobox and selects immediately", async () => {
  const user = userEvent.setup();
  vi.stubGlobal(
    "fetch",
    registryFetch({
      namespaces: ["default", "development", "production"],
      jobs: { default: [job("catalog-api", "default")] },
    }),
  );
  renderApp("/ui/jobs?namespace=default");
  await screen.findByRole("table", { name: "Jobs in namespace default" });
  const combo = namespaceCombobox();
  expect(screen.queryByRole("textbox", { name: "Enter namespace" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Open" })).toBeNull();
  await user.click(combo);
  expect(visibleNamespaceOptions()).toEqual([
    "default",
    "development",
    "production",
  ]);
  await user.clear(combo);
  await user.type(combo, "pro");
  expect(visibleNamespaceOptions()).toEqual(["production"]);
  expect(locationNow()).toBe("/ui/jobs?namespace=default");
  await user.keyboard("{ArrowDown}{Enter}");
  await waitFor(() =>
    expect(locationNow()).toBe("/ui/jobs?namespace=production"),
  );
  expect(namespaceCombobox().value).toBe("production");
  expect(
    await screen.findByText(
      "No jobs are registered in namespace “production”.",
    ),
  ).toBeTruthy();
});

it("supports exact manual namespace entry with validation", async () => {
  const user = userEvent.setup();
  vi.stubGlobal(
    "fetch",
    registryFetch({
      namespaces: ["default", "dev"],
      jobs: { default: [job("catalog-api", "default")] },
    }),
  );
  renderApp("/ui/jobs?namespace=default&q=cat");
  await screen.findByRole("table", { name: "Jobs in namespace default" });
  const combo = namespaceCombobox();
  await user.clear(combo);
  await user.type(combo, "bad name{Enter}");
  expect(
    await screen.findByText("Use 1–128 letters, digits or hyphens."),
  ).toBeTruthy();
  expect(locationNow()).toBe("/ui/jobs?namespace=default&q=cat");
  expect(document.activeElement).toBe(combo);

  await user.keyboard("{Escape}");
  expect(combo.value).toBe("default");
  expect(
    screen.queryByText("Use 1–128 letters, digits or hyphens."),
  ).toBeNull();

  await user.clear(combo);
  await user.type(combo, "bad name{Enter}");
  await screen.findByText("Use 1–128 letters, digits or hyphens.");
  await user.tab();
  expect(combo.value).toBe("default");
  expect(
    screen.queryByText("Use 1–128 letters, digits or hyphens."),
  ).toBeNull();
  combo.focus();

  await user.clear(combo);
  await user.keyboard("{Enter}");
  expect(
    await screen.findByText("Use 1–128 letters, digits or hyphens."),
  ).toBeTruthy();
  expect(locationNow()).toBe("/ui/jobs?namespace=default&q=cat");
  expect(document.activeElement).toBe(combo);
  await user.keyboard("{Escape}");
  expect(combo.value).toBe("default");
  expect(
    screen.queryByText("Use 1–128 letters, digits or hyphens."),
  ).toBeNull();

  await user.clear(combo);
  await user.type(combo, "team-one{Enter}");
  await waitFor(() =>
    expect(locationNow()).toBe("/ui/jobs?namespace=team-one&q=cat"),
  );
  expect(
    await screen.findByText("No jobs are registered in namespace “team-one”."),
  ).toBeTruthy();
  expect(
    screen.getByRole<HTMLInputElement>("searchbox", { name: "Search jobs" })
      .value,
  ).toBe("cat");
  expect(namespaceCombobox().value).toBe("team-one");
  expect(await namespaceOptions(user)).toEqual(["default", "dev"]);
});

it("announces filtered result summaries and no-match states", async () => {
  const user = userEvent.setup();
  vi.stubGlobal(
    "fetch",
    registryFetch({
      namespaces: ["dev"],
      jobs: {
        dev: [
          job("catalog-api", "dev"),
          job("catalog-worker", "dev"),
          job("shared", "dev"),
        ],
      },
    }),
  );
  renderApp("/ui/jobs?namespace=dev");
  const search = await screen.findByRole<HTMLInputElement>("searchbox", {
    name: "Search jobs",
  });
  await screen.findByRole("table", { name: "Jobs in namespace dev" });
  await waitFor(() =>
    expect(screen.getByRole("status").textContent).toBe(
      "3 jobs shown in namespace dev.",
    ),
  );
  await user.type(search, "API");
  await waitFor(() =>
    expect(screen.getByRole("status").textContent).toBe(
      "1 job shown in namespace dev.",
    ),
  );
  await user.clear(search);
  await user.type(search, "missing");
  await waitFor(() =>
    expect(screen.getByRole("status").textContent).toBe(
      "No jobs match the current search.",
    ),
  );
});

it("retries failed jobs without refetching ready namespaces", async () => {
  const user = userEvent.setup();
  let namespaceCalls = 0;
  let jobsCalls = 0;
  const fetch = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/v1/namespaces") {
      namespaceCalls += 1;
      return Response.json(["default", "dev"]);
    }
    jobsCalls += 1;
    if (jobsCalls === 1)
      return Response.json(
        { code: "internal_error", message: "Registry unavailable." },
        { status: 500 },
      );
    return Response.json([job("catalog-api", "dev", 2, 3)]);
  });
  vi.stubGlobal("fetch", fetch);
  renderApp("/ui/jobs?namespace=dev&q=cat");
  expect(
    await screen.findByText("Could not load jobs. Registry unavailable."),
  ).toBeTruthy();
  expect(
    screen.getByRole<HTMLInputElement>("searchbox", { name: "Search jobs" })
      .value,
  ).toBe("cat");
  expect(namespaceCombobox().value).toBe("dev");
  const discoveryRequests = namespaceCalls;
  await user.click(screen.getByRole("button", { name: "Retry jobs" }));
  const table = await screen.findByRole("table", {
    name: "Jobs in namespace dev",
  });
  expect(within(table).getByText("v2")).toBeTruthy();
  expect(document.activeElement).toBe(
    screen.getByRole("region", { name: "Jobs results" }),
  );
  expect(locationNow()).toBe("/ui/jobs?namespace=dev&q=cat");
  expect(jobsCalls).toBe(2);
  expect(namespaceCalls).toBe(discoveryRequests);
  expect(
    fetch.mock.calls
      .map(([input]) => String(input))
      .filter((url) => url.startsWith("/v1/jobs")),
  ).toEqual(["/v1/jobs?namespace=dev", "/v1/jobs?namespace=dev"]);
});

it("keeps manual entry and retries namespace discovery failures", async () => {
  const user = userEvent.setup();
  let namespaceCalls = 0;
  let jobsCalls = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/v1/namespaces") {
        namespaceCalls += 1;
        if (namespaceCalls === 1)
          return Response.json(
            { code: "internal_error", message: "Namespace read failed." },
            { status: 500 },
          );
        return Response.json(["default", "alpha", "dev"]);
      }
      jobsCalls += 1;
      return Response.json([job("catalog-api", "dev")]);
    }),
  );
  renderApp("/ui/jobs?namespace=dev");
  expect(
    await screen.findByText(
      /Could not load namespaces\. Namespace read failed\./,
    ),
  ).toBeTruthy();
  const table = await screen.findByRole("table", {
    name: "Jobs in namespace dev",
  });
  expect(within(table).getByText("catalog-api")).toBeTruthy();
  expect(namespaceCombobox().disabled).toBe(false);
  expect(namespaceCombobox().value).toBe("dev");

  await user.click(screen.getByRole("button", { name: "Retry namespaces" }));
  await waitFor(() =>
    expect(screen.queryByText(/Could not load namespaces\./)).toBeNull(),
  );
  expect(document.activeElement).toBe(
    screen.getByRole("group", { name: "Namespace selection" }),
  );
  expect(await namespaceOptions(user)).toEqual(["default", "alpha", "dev"]);
  expect(namespaceCalls).toBe(2);
  expect(jobsCalls).toBe(1);
  expect(
    within(screen.getByRole("region", { name: "Jobs results" })).getByText(
      "catalog-api",
    ),
  ).toBeTruthy();
});

it("keeps stale jobs visible while a route refresh is pending", async () => {
  let jobsCalls = 0;
  let resolveRefresh!: (response: Response) => void;
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string | URL | Request) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/v1/namespaces")
        return Promise.resolve(Response.json(["default"]));
      jobsCalls += 1;
      if (jobsCalls === 1)
        return Promise.resolve(
          Response.json([job("catalog-api", "default", 1, 1)]),
        );
      return new Promise<Response>((resolve) => {
        resolveRefresh = resolve;
      });
    }),
  );
  const { router } = renderApp("/ui/jobs?namespace=default");
  const table = await screen.findByRole("table", {
    name: "Jobs in namespace default",
  });
  expect(within(table).getByText("catalog-api")).toBeTruthy();

  let refresh!: Promise<void>;
  act(() => {
    refresh = router.revalidate();
  });
  await waitFor(() => expect(router.state.revalidation).toBe("loading"));
  expect(screen.getByText("Refreshing jobs…")).toBeTruthy();
  expect(
    within(
      screen.getByRole("table", { name: "Jobs in namespace default" }),
    ).getByText("catalog-api"),
  ).toBeTruthy();
  const results = screen.getByRole("region", { name: "Jobs results" });
  expect(results.getAttribute("aria-busy")).toBeNull();
  expect(results.querySelector('[aria-busy="true"]')).toBeTruthy();

  await act(async () => {
    resolveRefresh(Response.json([job("catalog-worker", "default", 2, 2)]));
    await refresh;
  });
  const updated = await screen.findByRole("table", {
    name: "Jobs in namespace default",
  });
  expect(within(updated).getByText("catalog-worker")).toBeTruthy();
  expect(screen.queryByText("Refreshing jobs…")).toBeNull();
});

it("shows pending feedback while opening a job and marks results busy", async () => {
  const user = userEvent.setup();
  let releaseJob!: (response: Response) => void;
  let jobStarted = false;
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string | URL | Request) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/v1/namespaces")
        return Promise.resolve(Response.json(["dev"]));
      if (url.pathname === "/v1/jobs")
        return Promise.resolve(
          Response.json([job("catalog-api", "dev", 1, 1)]),
        );
      if (url.pathname === "/v1/jobs/catalog-api") {
        jobStarted = true;
        return new Promise<Response>((resolve) => {
          releaseJob = resolve;
        });
      }
      if (url.pathname === "/v1/jobs/catalog-api/versions/1")
        return Promise.resolve(
          Response.json({
            job_id: "catalog-api",
            namespace: "dev",
            version: 1,
            label: null,
            registered_at: "2026-12-18T14:30:00Z",
            is_default: true,
            dependencies: [],
          }),
        );
      return Promise.resolve(new Response("not found", { status: 404 }));
    }),
  );
  renderApp("/ui/jobs?namespace=dev");
  expect(
    await screen.findByRole("table", { name: "Jobs in namespace dev" }),
  ).toBeTruthy();

  await user.click(screen.getByRole("link", { name: "catalog-api" }));
  await waitFor(() => expect(jobStarted).toBe(true));
  const status = await screen.findByText("Loading job overview…");
  expect(status.closest('[aria-busy="true"]')).toBeNull();
  const results = screen.getByRole("region", { name: "Jobs results" });
  expect(results.getAttribute("aria-busy")).toBeNull();
  expect(results.querySelector('[aria-busy="true"]')).toBeTruthy();
  expect(locationNow()).toBe("/ui/jobs?namespace=dev");
  expect(
    screen.getByRole("table", { name: "Jobs in namespace dev" }),
  ).toBeTruthy();

  await act(async () => {
    releaseJob(Response.json(job("catalog-api", "dev", 1, 1)));
  });
  await waitFor(() =>
    expect(locationNow()).toBe("/ui/jobs/catalog-api?namespace=dev"),
  );
  expect(
    await screen.findByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBe(document.activeElement);
  expect(screen.queryByText("Loading job overview…")).toBeNull();
  expect(screen.getByRole("region", { name: "Default version" })).toBeTruthy();
});

it("keeps stale jobs visible, retries refresh failures and discards stale data across namespaces", async () => {
  const user = userEvent.setup();
  let defaultJobs = [job("catalog-api", "default", 1, 1)];
  let failedNamespace = "";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/v1/namespaces")
        return Response.json(["default", "dev"]);
      if (url.pathname === "/v1/jobs") {
        const namespace = url.searchParams.get("namespace") ?? "";
        if (namespace === failedNamespace)
          return Response.json(
            {
              code: "internal_error",
              message: `Jobs in ${namespace} unavailable.`,
            },
            { status: 500 },
          );
        return Response.json(namespace === "default" ? defaultJobs : []);
      }
      return new Response("not found", { status: 404 });
    }),
  );
  const { router } = renderApp("/ui/jobs?namespace=default");
  const table = await screen.findByRole("table", {
    name: "Jobs in namespace default",
  });
  expect(within(table).getByText("catalog-api")).toBeTruthy();

  failedNamespace = "default";
  await act(async () => {
    await router.revalidate();
  });
  expect(
    await screen.findByText(
      "Could not refresh jobs. The previous list is still shown. Jobs in default unavailable.",
    ),
  ).toBeTruthy();
  expect(
    within(
      screen.getByRole("table", { name: "Jobs in namespace default" }),
    ).getByText("catalog-api"),
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: "Retry refresh" })).toBeTruthy();

  failedNamespace = "";
  defaultJobs = [job("catalog-worker", "default", 2, 2)];
  await user.click(screen.getByRole("button", { name: "Retry refresh" }));
  await waitFor(() =>
    expect(screen.queryByText(/The previous list is still shown/)).toBeNull(),
  );
  const updated = await screen.findByRole("table", {
    name: "Jobs in namespace default",
  });
  expect(within(updated).getByText("catalog-worker")).toBeTruthy();
  expect(within(updated).queryByText("catalog-api")).toBeNull();
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("region", { name: "Jobs results" }),
    ),
  );
  expect(locationNow()).toBe("/ui/jobs?namespace=default");

  failedNamespace = "default";
  await act(async () => {
    await router.revalidate();
  });
  await screen.findByText(/The previous list is still shown/);
  failedNamespace = "dev";
  await chooseNamespace(user, "dev");
  await waitFor(() => expect(locationNow()).toBe("/ui/jobs?namespace=dev"));
  expect(
    await screen.findByText("Could not load jobs. Jobs in dev unavailable."),
  ).toBeTruthy();
  expect(
    screen.queryByRole("table", { name: "Jobs in namespace default" }),
  ).toBeNull();
  expect(screen.queryByText("catalog-worker")).toBeNull();
  expect(screen.queryByText(/The previous list is still shown/)).toBeNull();
});

it("discards superseded navigations even when returning to the same URL", async () => {
  const pendingJobs: Array<{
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
      const namespace = url.searchParams.get("namespace") ?? "";
      if (!deferJobs)
        return Promise.resolve(Response.json([job("initial", namespace)]));
      return new Promise<Response>((resolve) => {
        pendingJobs.push({
          namespace,
          signal: options?.signal,
          resolve,
        });
      });
    }),
  );
  const { router } = renderApp("/ui/jobs?namespace=default");
  const initialTable = await screen.findByRole("table", {
    name: "Jobs in namespace default",
  });
  expect(within(initialTable).getByText("initial")).toBeTruthy();

  deferJobs = true;
  let firstDev!: Promise<void>;
  let other!: Promise<void>;
  let secondDev!: Promise<void>;
  act(() => {
    firstDev = router.navigate("/ui/jobs?namespace=dev");
  });
  await waitFor(() => expect(pendingJobs).toHaveLength(1));
  act(() => {
    other = router.navigate("/ui/jobs?namespace=other");
  });
  await waitFor(() => expect(pendingJobs).toHaveLength(2));
  act(() => {
    secondDev = router.navigate("/ui/jobs?namespace=dev");
  });
  await waitFor(() => expect(pendingJobs).toHaveLength(3));
  expect(pendingJobs.map((request) => request.namespace)).toEqual([
    "dev",
    "other",
    "dev",
  ]);
  expect(pendingJobs[0].signal?.aborted).toBe(true);
  expect(pendingJobs[1].signal?.aborted).toBe(true);
  expect(pendingJobs[2].signal?.aborted).toBe(false);
  expect(screen.getByText("Loading jobs…")).toBeTruthy();
  expect(
    screen.queryByRole("table", { name: "Jobs in namespace default" }),
  ).toBeNull();
  expect(screen.queryByText("Refreshing jobs…")).toBeNull();

  await act(async () => {
    pendingJobs[2].resolve(Response.json([job("current", "dev")]));
    await secondDev;
  });
  const table = await screen.findByRole("table", {
    name: "Jobs in namespace dev",
  });
  expect(within(table).getByText("current")).toBeTruthy();

  await act(async () => {
    pendingJobs[0].resolve(Response.json([job("stale", "dev")]));
    pendingJobs[1].resolve(Response.json([job("other", "other")]));
    await Promise.allSettled([firstDev, other]);
  });
  expect(screen.queryByText("stale")).toBeNull();
  expect(
    within(
      screen.getByRole("table", { name: "Jobs in namespace dev" }),
    ).getByText("current"),
  ).toBeTruthy();
});
