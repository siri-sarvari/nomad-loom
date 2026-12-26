import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  type APIRequestContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { test } from "./fixture";
import { cssRgb } from "./colors";
import { themeTokens } from "../src/theme/tokens";

function jobspec(id: string, namespace: string) {
  return `job "${id}" {
  namespace = "${namespace}"
  task "app" { driver = "docker" }
}
`;
}

async function registerVersion(
  request: APIRequestContext,
  origin: string,
  namespace: string,
  id: string,
  options: {
    label?: string;
    dependencies?: Array<{ job_id: string; version: number }>;
    jobspec?: string;
    variables?: Record<string, unknown>;
  } = {},
) {
  const data: {
    jobspec: string;
    label?: string;
    dependencies?: Array<{ job_id: string; version: number }>;
    variables?: Record<string, unknown>;
  } = {
    jobspec: options.jobspec ?? jobspec(id, namespace),
  };
  if (options.label !== undefined) data.label = options.label;
  if (options.dependencies !== undefined)
    data.dependencies = options.dependencies;
  if (options.variables !== undefined) data.variables = options.variables;
  const response = await request.post(origin + "/v1/jobs", { data });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { version: number }).version;
}

function variableJobspec(id: string, namespace: string) {
  return `variable "replicas" { type = number }
job "${id}" {
  namespace = "${namespace}"
  type = "service"
  group "app" {
    count = var.replicas
    task "app" { driver = "docker" }
  }
}
`;
}

async function versionMetadata(
  request: APIRequestContext,
  origin: string,
  namespace: string,
  id: string,
  version: number,
) {
  const response = await request.get(
    origin +
      `/v1/jobs/${encodeURIComponent(id)}/versions/${version}?namespace=${encodeURIComponent(namespace)}`,
  );
  expect(response.status()).toBe(200);
  return (await response.json()) as {
    label: string | null;
    is_default: boolean;
    dependencies: Array<{ job_id: string; version: number }>;
  };
}

async function sourceMetadata(
  request: APIRequestContext,
  origin: string,
  namespace: string,
  id: string,
  version: number,
) {
  const response = await request.get(
    origin +
      `/v1/jobs/${encodeURIComponent(id)}/versions/${version}/source?namespace=${encodeURIComponent(namespace)}`,
  );
  expect(response.status()).toBe(200);
  return (await response.json()) as {
    jobspec: string;
    variables: Record<string, unknown>;
  };
}

async function makeDefault(
  request: APIRequestContext,
  origin: string,
  namespace: string,
  id: string,
  version: number,
) {
  const job = await request.get(
    origin +
      `/v1/jobs/${encodeURIComponent(id)}?namespace=${encodeURIComponent(namespace)}`,
  );
  expect(job.ok()).toBe(true);
  const { modify_index } = (await job.json()) as { modify_index: number };
  const update = await request.put(
    origin +
      `/v1/jobs/${encodeURIComponent(id)}/default?namespace=${encodeURIComponent(namespace)}`,
    { data: { version, modify_index } },
  );
  expect(update.status()).toBe(204);
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations).toEqual([]);
}

async function waitForDialogSettled(dialog: Locator) {
  await expect
    .poll(() =>
      dialog.evaluate((element) => {
        for (
          let node: Element | null = element;
          node;
          node = node.parentElement
        ) {
          if (Number.parseFloat(getComputedStyle(node).opacity) < 1)
            return false;
        }
        return true;
      }),
    )
    .toBe(true);
}

async function expectJobSummaryNamespace(page: Page, namespace: string) {
  const summary = page.getByRole("region", { name: "Job summary" });
  await expect(summary).toBeVisible();
  await expect(
    summary.getByRole("rowheader", { name: "Namespace" }),
  ).toBeVisible();
  await expect(
    summary.getByRole("cell", { name: namespace, exact: true }),
  ).toBeVisible();
}

function recordMetadata(page: Page, origin: string) {
  const sent: Array<{ method: string; path: string }> = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === origin && url.pathname.startsWith("/v1/"))
      sent.push({
        method: request.method(),
        path: url.pathname + url.search,
      });
  });
  return sent;
}

test("@focused inspects the default version, selects history and restores it after refresh", async ({
  page,
  loom,
  request,
}) => {
  await registerVersion(request, loom.origin, "dev", "catalog-api", {
    label: "legacy",
  });
  await registerVersion(request, loom.origin, "dev", "catalog-api", {
    label: "stable",
  });
  await registerVersion(request, loom.origin, "dev", "catalog-api");
  await makeDefault(request, loom.origin, "dev", "catalog-api", 2);
  const sent = recordMetadata(page, loom.origin);

  await page.goto(loom.origin + "/ui/jobs/catalog-api?namespace=dev&q=cat");
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  await expectJobSummaryNamespace(page, "dev");
  const summaryTable = page
    .getByRole("region", { name: "Job summary" })
    .getByRole("table", { name: "Job summary" });
  await expect(summaryTable.getByRole("row")).toHaveCount(6);
  await expect(
    summaryTable.getByRole("cell", { name: "3", exact: true }),
  ).toBeVisible();
  await expect(
    summaryTable.getByRole("cell", {
      name: "legacy (v1), stable (v2)",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    summaryTable.getByRole("cell", { name: "None", exact: true }),
  ).toBeVisible();
  const summaryRowStyles = await summaryTable.evaluate((table) =>
    Array.from(table.querySelectorAll("tbody tr")).map((row) =>
      Array.from(row.querySelectorAll("th, td")).map((cell) => {
        const style = getComputedStyle(cell);
        return {
          width: style.borderBottomWidth,
          style: style.borderBottomStyle,
        };
      }),
    ),
  );
  for (const row of summaryRowStyles.slice(0, -1))
    for (const cell of row) {
      expect(cell.width).toBe("1px");
      expect(cell.style).toBe("solid");
    }
  for (const cell of summaryRowStyles.at(-1)!) {
    expect(cell.width).toBe("0px");
  }
  const cardRadii = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll(
        "main .MuiPaper-outlined, main .MuiAccordion-root",
      ),
    ).map((element) => {
      const style = getComputedStyle(element);
      return [
        style.borderTopLeftRadius,
        style.borderTopRightRadius,
        style.borderBottomRightRadius,
        style.borderBottomLeftRadius,
      ];
    }),
  );
  expect(cardRadii.length).toBeGreaterThanOrEqual(3);
  for (const radii of cardRadii) {
    expect(radii).toEqual(["8px", "8px", "8px", "8px"]);
  }
  const nav = page.getByRole("navigation", { name: "Job sections" });
  await expect(nav.getByRole("link", { name: "Overview" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(nav.getByRole("link", { name: "Versions (3)" })).toHaveAttribute(
    "href",
    "/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat",
  );
  const defaultVersion = page.getByRole("region", {
    name: "Default version",
  });
  await expect(
    defaultVersion.getByRole("heading", { name: "Default version" }),
  ).toBeVisible();
  await expect(defaultVersion.getByText("v2")).toBeVisible();
  await expect(defaultVersion.getByText("stable")).toBeVisible();
  await expect(defaultVersion.locator("time")).toHaveText(
    /\d{1,2} [A-Z][a-z]{2} \d{4}/,
  );
  await expect(
    defaultVersion.getByRole("link", { name: "View version" }),
  ).toHaveAttribute(
    "href",
    "/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat",
  );
  await expect(
    page.getByRole("img", { name: "Outgoing dependency" }),
  ).toBeVisible();
  await expect(
    page.getByRole("img", { name: "Incoming dependency" }),
  ).toBeVisible();
  await expectNoAxeViolations(page);

  await nav.getByRole("link", { name: "Versions (3)" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  await expect(nav.getByRole("link", { name: "Overview" })).toHaveAttribute(
    "href",
    "/ui/jobs/catalog-api?namespace=dev&q=cat",
  );
  await expect(nav.getByRole("link", { name: "Versions (3)" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const selected = page.getByRole("region", { name: "Version details" });
  await expect(
    selected.getByRole("heading", { name: /^Version v\d+/ }),
  ).toBeVisible();
  await expect(selected.getByText("stable")).toBeVisible();
  await expect(selected.getByText("Default", { exact: true })).toBeVisible();
  const history = page.getByRole("region", { name: "Version history" });
  const historyLinks = history.getByRole("link");
  await expect(historyLinks).toHaveCount(3);
  await expect(historyLinks.nth(0)).toContainText("v3");
  await expect(historyLinks.nth(0)).toContainText(
    /\d{1,2} [A-Z][a-z]{2} \d{4}/,
  );
  await expect(historyLinks.nth(0)).not.toContainText("Default");
  await expect(historyLinks.nth(1)).toContainText("v2");
  await expect(historyLinks.nth(1)).toContainText("stable");
  await expect(historyLinks.nth(1)).toContainText("Default");
  await expect(historyLinks.nth(1)).toHaveAttribute("aria-current", "page");
  await expect(historyLinks.nth(1)).toHaveAttribute(
    "href",
    "/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat",
  );
  await expect(historyLinks.nth(2)).toContainText("v1");
  await expect(historyLinks.nth(2)).toContainText("legacy");
  await expect(historyLinks.nth(2)).not.toContainText("Default");
  await expect(historyLinks.nth(2)).toHaveAttribute(
    "href",
    "/ui/jobs/catalog-api/versions/1?namespace=dev&q=cat",
  );
  await expectNoAxeViolations(page);

  await historyLinks.nth(2).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/1?namespace=dev&q=cat",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  await expect(selected.getByText("legacy")).toBeVisible();
  await expect(selected.getByText("Default", { exact: true })).toHaveCount(0);
  await expect(historyLinks.nth(2)).toHaveAttribute("aria-current", "page");
  await expect(historyLinks.nth(1)).toContainText("Default");

  await page.reload();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/1?namespace=dev&q=cat",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  await expect(selected.getByText("legacy")).toBeVisible();
  await expect(historyLinks.nth(1)).toContainText("Default");

  await page.goBack();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  await expect(selected.getByText("stable")).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/1?namespace=dev&q=cat",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  await expect(selected.getByText("legacy")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  await nav.getByRole("link", { name: "Overview" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api?namespace=dev&q=cat",
  );
  await expectJobSummaryNamespace(page, "dev");
  await expect(defaultVersion.getByText("v2")).toBeVisible();

  expect(sent.length).toBeGreaterThan(0);
  for (const metadata of sent) {
    expect(metadata.method).toBe("GET");
    expect(metadata.path).not.toContain("/source");
  }
  expect(sent.map((metadata) => metadata.path)).toEqual(
    expect.arrayContaining([
      "/v1/jobs/catalog-api?namespace=dev",
      "/v1/jobs/catalog-api/versions?namespace=dev",
      "/v1/jobs/catalog-api/versions/2?namespace=dev",
      "/v1/jobs/catalog-api/versions/1?namespace=dev",
    ]),
  );
});

test("@focused handles missing jobs and versions while preserving namespace and search", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(404, 2);

  await registerVersion(request, loom.origin, "dev", "catalog-api");
  await registerVersion(request, loom.origin, "dev", "catalog-api");
  await makeDefault(request, loom.origin, "dev", "catalog-api", 2);

  await page.goto(loom.origin + "/ui/jobs/missing?namespace=dev&q=cat");
  await expect(
    page.getByRole("heading", { level: 1, name: "missing" }),
  ).toBeFocused();
  await expect(
    page.getByText("Job not found in namespace “dev”."),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Return to Jobs" }),
  ).toHaveAttribute("href", "/ui/jobs?namespace=dev&q=cat");
  await expectNoAxeViolations(page);

  await page.getByRole("link", { name: "Return to Jobs" }).click();
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=dev&q=cat");
  await expect(
    page.getByRole("heading", { level: 1, name: "Jobs" }),
  ).toBeFocused();
  await expect(page.getByRole("combobox", { name: "Namespace" })).toHaveValue(
    "dev",
  );
  await expect(
    page.getByRole("searchbox", { name: "Search jobs" }),
  ).toHaveValue("cat");

  await page.goto(
    loom.origin + "/ui/jobs/catalog-api/versions/99?namespace=dev&q=cat",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  const selected = page.getByRole("region", { name: "Version details" });
  await expect(
    selected.getByText("Version v99 was not found in namespace “dev”."),
  ).toBeVisible();
  await expect(
    selected.getByRole("link", { name: "Job overview" }),
  ).toHaveAttribute("href", "/ui/jobs/catalog-api?namespace=dev&q=cat");
  await expect(
    page.getByRole("region", { name: "Version history" }).getByRole("link"),
  ).toHaveCount(2);
  await expectNoAxeViolations(page);

  await selected.getByRole("link", { name: "Job overview" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api?namespace=dev&q=cat",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  await expect(
    page.getByRole("link", { name: "Versions (2)" }),
  ).toHaveAttribute(
    "href",
    "/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat",
  );
  await expect(
    page
      .getByRole("region", { name: "Default version" })
      .getByText("v2", { exact: true }),
  ).toBeVisible();
});

test("@focused distinguishes escaped job IDs from version paths", async ({
  page,
  loom,
  request,
}) => {
  await registerVersion(request, loom.origin, "dev", "a/versions");
  await registerVersion(request, loom.origin, "dev", "a%2Fversions");
  await registerVersion(request, loom.origin, "dev", "a");
  await registerVersion(request, loom.origin, "dev", "a");
  await makeDefault(request, loom.origin, "dev", "a", 2);
  const sent = recordMetadata(page, loom.origin);

  await page.goto(loom.origin + "/ui/jobs/a%2Fversions?namespace=dev");
  await expect(
    page.getByRole("heading", { level: 1, name: "a/versions" }),
  ).toBeFocused();
  await expectJobSummaryNamespace(page, "dev");
  await expect(
    page
      .getByRole("region", { name: "Default version" })
      .getByText("v1", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Versions (1)" }),
  ).toHaveAttribute("href", "/ui/jobs/a%2Fversions/versions/1?namespace=dev");

  await page.getByRole("link", { name: "Versions (1)" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/a%2Fversions/versions/1?namespace=dev",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "a/versions" }),
  ).toBeFocused();
  await expect(
    page.getByRole("region", { name: "Version history" }).getByRole("link"),
  ).toHaveCount(1);

  await page.goto(loom.origin + "/ui/jobs/a%252Fversions?namespace=dev");
  await expect(
    page.getByRole("heading", { level: 1, name: "a%2Fversions" }),
  ).toBeFocused();
  await expectJobSummaryNamespace(page, "dev");
  await expect(
    page
      .getByRole("region", { name: "Default version" })
      .getByText("v1", { exact: true }),
  ).toBeVisible();

  await page.goto(loom.origin + "/ui/jobs/a/versions/2?namespace=dev");
  await expect(
    page.getByRole("heading", { level: 1, name: "a" }),
  ).toBeFocused();
  await expect(page.getByText("Namespace: dev", { exact: true })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("region", { name: "Version history" }).getByRole("link"),
  ).toHaveCount(2);

  const paths = sent.map((metadata) => metadata.path);
  expect(paths).toEqual(
    expect.arrayContaining([
      "/v1/jobs/a%2Fversions?namespace=dev",
      "/v1/jobs/a%2Fversions/versions?namespace=dev",
      "/v1/jobs/a%2Fversions/versions/1?namespace=dev",
      "/v1/jobs/a%252Fversions?namespace=dev",
      "/v1/jobs/a%252Fversions/versions?namespace=dev",
      "/v1/jobs/a%252Fversions/versions/1?namespace=dev",
      "/v1/jobs/a?namespace=dev",
      "/v1/jobs/a/versions?namespace=dev",
      "/v1/jobs/a/versions/2?namespace=dev",
    ]),
  );
  expect(paths).not.toContain("/v1/jobs/a/versions/1?namespace=dev");
  for (const metadata of sent) {
    expect(metadata.method).toBe("GET");
    expect(metadata.path).not.toContain("/source");
  }
});

test("@focused retries only the failed history read", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(500);

  await registerVersion(request, loom.origin, "dev", "catalog-api");
  await registerVersion(request, loom.origin, "dev", "catalog-api");
  await makeDefault(request, loom.origin, "dev", "catalog-api", 2);
  const sent = recordMetadata(page, loom.origin);
  let historyRequests = 0;
  await page.route(
    /\/v1\/jobs\/catalog-api\/versions\?namespace=dev$/,
    async (route) => {
      historyRequests += 1;
      if (historyRequests === 1)
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            code: "internal_error",
            message: "History unavailable.",
          }),
        });
      else await route.continue();
    },
  );

  await page.goto(
    loom.origin + "/ui/jobs/catalog-api/versions/2?namespace=dev",
  );
  await expect(
    page.getByText("Could not load version history. History unavailable."),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Version details" })
      .getByRole("heading", { name: /^Version v\d+/ }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Version details" })
      .getByText("Default", { exact: true }),
  ).toBeVisible();
  await expectNoAxeViolations(page);

  const count = (path: string) =>
    sent.filter((metadata) => metadata.path === path).length;
  expect(count("/v1/jobs/catalog-api?namespace=dev")).toBe(1);
  expect(count("/v1/jobs/catalog-api/versions/2?namespace=dev")).toBe(1);
  expect(historyRequests).toBe(1);

  await page.getByRole("button", { name: "Retry history" }).click();
  await expect(
    page.getByText("Could not load version history. History unavailable."),
  ).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "Version history" }).getByRole("link"),
  ).toHaveCount(2);
  await expect(
    page.getByRole("region", { name: "Version history" }),
  ).toBeFocused();
  expect(count("/v1/jobs/catalog-api?namespace=dev")).toBe(1);
  expect(count("/v1/jobs/catalog-api/versions/2?namespace=dev")).toBe(1);
  expect(historyRequests).toBe(2);
});

test("@focused keeps narrow version history expandable without overflow", async ({
  page,
  loom,
  request,
}) => {
  await registerVersion(request, loom.origin, "dev", "catalog-api", {
    label: "legacy",
  });
  await registerVersion(request, loom.origin, "dev", "catalog-api", {
    label: "stable",
  });
  await makeDefault(request, loom.origin, "dev", "catalog-api", 2);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    loom.origin + "/ui/jobs/catalog-api/versions/2?namespace=dev",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  const toggle = page.getByRole("button", { name: "History" });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(
    page.getByRole("region", { name: "Version details" }),
  ).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const historyLink = page
    .getByRole("region", { name: "Version history" })
    .getByRole("link", { name: /v1/ });
  await expect(historyLink).toBeVisible();
  await expectNoAxeViolations(page);
  await historyLink.click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/1?namespace=dev",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  await expect(
    page.getByRole("region", { name: "Version details" }).getByText("legacy"),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth + 1,
    ),
  ).toBe(false);
});

test("@focused announces pending version navigation", async ({
  page,
  loom,
  request,
}) => {
  await registerVersion(request, loom.origin, "dev", "catalog-api");
  await registerVersion(request, loom.origin, "dev", "catalog-api");
  await makeDefault(request, loom.origin, "dev", "catalog-api", 2);
  await page.goto(
    loom.origin + "/ui/jobs/catalog-api/versions/2?namespace=dev",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const requestStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  await page.route(
    /\/v1\/jobs\/catalog-api\/versions\/1\?namespace=dev$/,
    async (route) => {
      started();
      await gate;
      await route.continue();
    },
  );
  await page
    .getByRole("region", { name: "Version history" })
    .getByRole("link", { name: /v1/ })
    .click();
  await requestStarted;
  await expect(page.getByText("Loading version v1…")).toBeVisible();
  await expect(
    page.locator('[aria-busy="true"]').getByText("Loading version v1…"),
  ).toHaveCount(0);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(1);
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/2?namespace=dev",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeVisible();
  release();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/1?namespace=dev",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  await expect(page.getByText("Loading version v1…")).toHaveCount(0);
});

test("@focused shows exact prerequisites and dependents including historical pins", async ({
  page,
  loom,
  request,
}) => {
  await registerVersion(request, loom.origin, "dev", "database");
  await registerVersion(request, loom.origin, "dev", "database");
  await registerVersion(request, loom.origin, "dev", "catalog-api");
  await registerVersion(request, loom.origin, "dev", "catalog-api", {
    dependencies: [{ job_id: "database", version: 1 }],
  });
  await registerVersion(request, loom.origin, "dev", "catalog-api");
  await makeDefault(request, loom.origin, "dev", "catalog-api", 3);
  await registerVersion(request, loom.origin, "dev", "worker");
  await registerVersion(request, loom.origin, "dev", "worker");
  await registerVersion(request, loom.origin, "dev", "worker", {
    dependencies: [{ job_id: "database", version: 1 }],
  });
  await registerVersion(request, loom.origin, "dev", "reports", {
    dependencies: [{ job_id: "database", version: 2 }],
  });
  await registerVersion(request, loom.origin, "dev", "reports");
  await makeDefault(request, loom.origin, "dev", "reports", 2);
  const sent = recordMetadata(page, loom.origin);

  await page.goto(loom.origin + "/ui/jobs/database?namespace=dev&q=cat");
  await expect(
    page.getByRole("heading", { level: 1, name: "database" }),
  ).toBeFocused();
  const defaultVersion = page.getByRole("region", { name: "Default version" });
  const defaultRequiredBy = defaultVersion.getByRole("region", {
    name: "Required by",
  });
  await expect(
    defaultRequiredBy.getByRole("link", { name: "catalog-api v2" }),
  ).toHaveAttribute(
    "href",
    "/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat",
  );
  await expect(
    defaultRequiredBy.getByRole("link", { name: "worker v3" }),
  ).toHaveAttribute("href", "/ui/jobs/worker/versions/3?namespace=dev&q=cat");
  await expect(
    defaultRequiredBy.getByRole("link", { name: "reports v1" }),
  ).toHaveCount(0);
  await expect(
    defaultVersion
      .getByRole("region", { name: "Depends on" })
      .getByText("None"),
  ).toBeVisible();
  expect(
    sent.filter(
      (metadata) =>
        metadata.path === "/v1/jobs/database/dependents?namespace=dev",
    ),
  ).toHaveLength(1);
  await expectNoAxeViolations(page);

  const toggle = page.getByRole("button", {
    name: "Required by other jobs (all versions) (3)",
  });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const table = page.getByRole("table", { name: "Incoming references" });
  await expect(table.getByRole("row")).toHaveCount(4);
  await expect(
    table.getByRole("link", { name: "catalog-api v2", exact: true }),
  ).toHaveAttribute(
    "href",
    "/ui/jobs/catalog-api/versions/2?namespace=dev&q=cat",
  );
  await expect(
    table.getByRole("link", { name: "database v1", exact: true }),
  ).toHaveCount(2);
  await expect(
    table.getByRole("link", { name: "database v2", exact: true }),
  ).toHaveAttribute("href", "/ui/jobs/database/versions/2?namespace=dev&q=cat");
  await expect(
    table.getByRole("link", { name: "reports v1", exact: true }),
  ).toHaveAttribute("href", "/ui/jobs/reports/versions/1?namespace=dev&q=cat");
  await expect(
    table.getByRole("link", { name: "worker v3", exact: true }),
  ).toHaveAttribute("href", "/ui/jobs/worker/versions/3?namespace=dev&q=cat");
  await expectNoAxeViolations(page);

  await table.getByRole("link", { name: "database v2", exact: true }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/database/versions/2?namespace=dev&q=cat",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "database" }),
  ).toBeFocused();
  const selected = page.getByRole("region", { name: "Version details" });
  const selectedDepends = selected.getByRole("region", { name: "Depends on" });
  await expect(selectedDepends.getByText("Depends on (0)")).toBeVisible();
  await expect(selectedDepends.getByText("None")).toBeVisible();
  const selectedRequiredBy = selected.getByRole("region", {
    name: "Required by",
  });
  await expect(selectedRequiredBy.getByText("Required by (1)")).toBeVisible();
  const reportsLink = selectedRequiredBy.getByRole("link", {
    name: "reports v1",
  });
  await expect(reportsLink).toHaveAttribute(
    "href",
    "/ui/jobs/reports/versions/1?namespace=dev&q=cat",
  );
  await expectNoAxeViolations(page);
  await reportsLink.click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/reports/versions/1?namespace=dev&q=cat",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "reports" }),
  ).toBeFocused();
  const reportsSelected = page.getByRole("region", {
    name: "Version details",
  });
  await expect(
    reportsSelected
      .getByRole("region", { name: "Depends on" })
      .getByRole("link", { name: "database v2" }),
  ).toHaveAttribute("href", "/ui/jobs/database/versions/2?namespace=dev&q=cat");
  await expect(
    reportsSelected
      .getByRole("region", { name: "Required by" })
      .getByText("Required by (0)"),
  ).toBeVisible();
  for (const metadata of sent) {
    expect(metadata.method).toBe("GET");
    expect(metadata.path).not.toContain("/source");
  }
  expect(
    sent.filter(
      (metadata) =>
        metadata.path === "/v1/jobs/database/dependents?namespace=dev",
    ),
  ).toHaveLength(1);
});

test("@focused retries only a failed dependent-reference read", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(500);

  await registerVersion(request, loom.origin, "dev", "database");
  await registerVersion(request, loom.origin, "dev", "catalog-api", {
    dependencies: [{ job_id: "database", version: 1 }],
  });
  let dependentRequests = 0;
  await page.route(
    /\/v1\/jobs\/database\/dependents\?namespace=dev$/,
    async (route) => {
      dependentRequests += 1;
      if (dependentRequests === 1)
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            code: "internal_error",
            message: "References unavailable.",
          }),
        });
      else await route.continue();
    },
  );
  await page.goto(loom.origin + "/ui/jobs/database?namespace=dev");
  await expect(
    page.getByRole("heading", { level: 1, name: "database" }),
  ).toBeFocused();
  await expect(
    page.getByText(
      "Could not load incoming references. References unavailable.",
    ),
  ).toHaveCount(2);
  const toggle = page.getByRole("button", {
    name: "Required by other jobs (all versions)",
  });
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expectNoAxeViolations(page);

  const requiredBy = page
    .getByRole("region", { name: "Default version" })
    .getByRole("region", { name: "Required by" });
  await requiredBy.getByRole("button", { name: "Retry required by" }).click();
  await expect(
    requiredBy.getByRole("link", { name: "catalog-api v1" }),
  ).toBeVisible();
  await expect(requiredBy).toBeFocused();
  const updatedToggle = page.getByRole("button", {
    name: "Required by other jobs (all versions) (1)",
  });
  await expect(updatedToggle).toHaveAttribute("aria-expanded", "false");
  await updatedToggle.click();
  await expect(updatedToggle).toHaveAttribute("aria-expanded", "true");
  const table = page.getByRole("table", { name: "Incoming references" });
  await expect(
    table.getByRole("link", { name: "catalog-api v1", exact: true }),
  ).toBeVisible();
  await expect(
    table.getByRole("link", { name: "database v1", exact: true }),
  ).toBeVisible();
  expect(dependentRequests).toBe(2);
  await expectNoAxeViolations(page);
});

test("@focused stacks relationship sections without overflow on narrow screens", async ({
  page,
  loom,
  request,
}) => {
  await registerVersion(request, loom.origin, "dev", "foundation");
  await registerVersion(request, loom.origin, "dev", "database", {
    dependencies: [{ job_id: "foundation", version: 1 }],
  });
  await registerVersion(request, loom.origin, "dev", "catalog-worker", {
    dependencies: [{ job_id: "database", version: 1 }],
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(loom.origin + "/ui/jobs/database?namespace=dev");
  await expect(
    page.getByRole("heading", { level: 1, name: "database" }),
  ).toBeFocused();
  const depends = page
    .getByRole("region", { name: "Default version" })
    .getByRole("region", { name: "Depends on" });
  const requiredBy = page
    .getByRole("region", { name: "Default version" })
    .getByRole("region", { name: "Required by" });
  await expect(
    depends.getByRole("link", { name: "foundation v1" }),
  ).toBeVisible();
  await expect(
    requiredBy.getByRole("link", { name: "catalog-worker v1" }),
  ).toBeVisible();
  const dependsBox = await depends.boundingBox();
  const requiredBox = await requiredBy.boundingBox();
  expect(dependsBox).not.toBeNull();
  expect(requiredBox).not.toBeNull();
  expect(requiredBox!.y).toBeGreaterThan(dependsBox!.y);
  const toggle = page.getByRole("button", {
    name: "Required by other jobs (all versions) (1)",
  });
  await toggle.click();
  await expect(
    page
      .getByRole("table", { name: "Incoming references" })
      .getByRole("link", { name: "catalog-worker v1", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth + 1,
    ),
  ).toBe(false);
  await expectNoAxeViolations(page);

  await page.goto(loom.origin + "/ui/jobs/database/versions/1?namespace=dev");
  await expect(
    page.getByRole("heading", { level: 1, name: "database" }),
  ).toBeFocused();
  await expect(page.getByRole("button", { name: "History" })).toBeVisible();
  const selected = page.getByRole("region", { name: "Version details" });
  const selectedDepends = selected.getByRole("region", {
    name: "Depends on",
  });
  const selectedRequiredBy = selected.getByRole("region", {
    name: "Required by",
  });
  await expect(
    selectedDepends.getByRole("link", { name: "foundation v1" }),
  ).toBeVisible();
  await expect(
    selectedRequiredBy.getByRole("link", { name: "catalog-worker v1" }),
  ).toBeVisible();
  const selectedDependsBox = await selectedDepends.boundingBox();
  const selectedRequiredBox = await selectedRequiredBy.boundingBox();
  expect(selectedRequiredBox!.y).toBeGreaterThan(selectedDependsBox!.y);
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth + 1,
    ),
  ).toBe(false);
  await expectNoAxeViolations(page);
});

test("@focused changes defaults and labels while preserving registered inputs and dependencies", async ({
  page,
  loom,
  request,
}) => {
  const catalogJobspec = variableJobspec("catalog-api", "dev");
  const catalogVariables = { replicas: 2 };
  await registerVersion(request, loom.origin, "dev", "database");
  await registerVersion(request, loom.origin, "dev", "catalog-api", {
    jobspec: catalogJobspec,
    variables: catalogVariables,
    label: "stable",
    dependencies: [{ job_id: "database", version: 1 }],
  });
  await registerVersion(request, loom.origin, "dev", "catalog-api", {
    jobspec: catalogJobspec,
    variables: { replicas: 3 },
  });
  const originalSource = await sourceMetadata(
    request,
    loom.origin,
    "dev",
    "catalog-api",
    1,
  );
  const originalDependencies = (
    await versionMetadata(request, loom.origin, "dev", "catalog-api", 1)
  ).dependencies;
  expect(originalDependencies).toEqual([{ job_id: "database", version: 1 }]);
  const sent = recordMetadata(page, loom.origin);

  await page.goto(
    loom.origin + "/ui/jobs/catalog-api/versions/1?namespace=dev",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  const selected = page.getByRole("region", { name: "Version details" });
  await expect(
    selected.getByRole("button", { name: "Make default" }),
  ).toHaveCount(0);
  await selected.getByRole("button", { name: "Edit label" }).click();
  const labelInput = page.getByRole("textbox", { name: "Version label" });
  await expect(labelInput).toHaveValue("stable");
  await labelInput.fill("current");
  await labelInput.press("Enter");
  await expect(
    page.getByText(
      /Set the label for catalog-api v1 in namespace dev to “current”\./,
    ),
  ).toBeVisible();
  const history = page.getByRole("region", { name: "Version history" });
  await expect(history.getByRole("link", { name: /v1/ })).toContainText(
    "current",
  );
  await expectNoAxeViolations(page);

  await history.getByRole("link", { name: /v2/ }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/2?namespace=dev",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  await selected.getByRole("button", { name: "Make default" }).click();
  const dialog = page.getByRole("dialog", { name: "Make v2 the default?" });
  await expect(
    dialog.getByText("Namespace: dev", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByText("Job ID: catalog-api")).toBeVisible();
  await expect(dialog.getByText("Current default: v1")).toBeVisible();
  await expect(dialog.getByText("Proposed default: v2")).toBeVisible();
  await expect(
    dialog.getByText(
      /Future starts that omit a version will use v2\. Existing dependency pins and running workloads stay unchanged\./,
    ),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Make default" }).click();
  await expect(
    page.getByText(
      /Made catalog-api v2 the default in namespace dev\. Future starts that omit a version will use v2\./,
    ),
  ).toBeVisible();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/2?namespace=dev",
  );
  await expect(history.getByRole("link", { name: /v2/ })).toContainText(
    "Default",
  );
  await expect(history.getByRole("link", { name: /v1/ })).not.toContainText(
    "Default",
  );
  await expect(selected.getByText("Default", { exact: true })).toBeVisible();
  await expect(
    selected.getByRole("button", { name: "Make default" }),
  ).toHaveCount(0);
  await expectNoAxeViolations(page);

  await selected.getByRole("button", { name: "Add label" }).click();
  const newLabel = page.getByRole("textbox", { name: "Version label" });
  await newLabel.fill("candidate");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(
    page.getByText(
      /Set the label for catalog-api v2 in namespace dev to “candidate”\./,
    ),
  ).toBeVisible();
  await selected.getByRole("button", { name: "Edit label" }).click();
  await selected.getByRole("button", { name: "Remove label" }).click();
  await expect(
    page.getByText(/Removed the label from catalog-api v2 in namespace dev\./),
  ).toBeVisible();
  await expect(
    selected.getByRole("button", { name: "Add label" }),
  ).toBeVisible();

  await page
    .getByRole("navigation", { name: "Job sections" })
    .getByRole("link", { name: "Overview" })
    .click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api?namespace=dev",
  );
  await expect(
    page
      .getByRole("region", { name: "Default version" })
      .getByText("v2", { exact: true }),
  ).toBeVisible();
  const updates = sent.filter((request) => request.method !== "GET");
  expect(updates).toEqual(
    expect.arrayContaining([
      {
        method: "PUT",
        path: "/v1/jobs/catalog-api/default?namespace=dev",
      },
      {
        method: "PUT",
        path: "/v1/jobs/catalog-api/versions/1/label?namespace=dev",
      },
      {
        method: "PUT",
        path: "/v1/jobs/catalog-api/versions/2/label?namespace=dev",
      },
    ]),
  );
  for (const entry of sent) {
    expect(entry.method).toMatch(/^(GET|PUT)$/);
    expect(entry.path).not.toContain("/source");
  }

  expect(
    await sourceMetadata(request, loom.origin, "dev", "catalog-api", 1),
  ).toEqual(originalSource);
  expect(
    (await versionMetadata(request, loom.origin, "dev", "catalog-api", 1))
      .dependencies,
  ).toEqual(originalDependencies);
  expect(
    (await versionMetadata(request, loom.origin, "dev", "catalog-api", 2))
      .dependencies,
  ).toEqual([]);
  const current = await request.get(
    loom.origin + "/v1/jobs/catalog-api?namespace=dev",
  );
  expect(await current.json()).toMatchObject({
    default_version: 2,
    version_count: 2,
    modify_index: 6,
  });
});

test("@focused preserves the newer default when a stale label edit conflicts across tabs", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(409);

  const catalogJobspec = variableJobspec("catalog-api", "dev");
  const catalogVariables = { replicas: 2 };
  await registerVersion(request, loom.origin, "dev", "database");
  await registerVersion(request, loom.origin, "dev", "catalog-api", {
    jobspec: catalogJobspec,
    variables: catalogVariables,
    label: "baseline",
    dependencies: [{ job_id: "database", version: 1 }],
  });
  await registerVersion(request, loom.origin, "dev", "catalog-api", {
    jobspec: catalogJobspec,
    variables: { replicas: 3 },
  });
  const second = await page.context().newPage();
  const sent = recordMetadata(second, loom.origin);
  try {
    await page.goto(
      loom.origin + "/ui/jobs/catalog-api/versions/2?namespace=dev",
    );
    await expect(
      page.getByRole("heading", { level: 1, name: "catalog-api" }),
    ).toBeFocused();
    await second.goto(
      loom.origin + "/ui/jobs/catalog-api/versions/1?namespace=dev",
    );
    await expect(
      second.getByRole("heading", { level: 1, name: "catalog-api" }),
    ).toBeFocused();
    const staleSelected = second.getByRole("region", {
      name: "Version details",
    });
    await expect(staleSelected.getByText("baseline")).toBeVisible();
    await expect(
      staleSelected.getByRole("button", { name: "Edit label" }),
    ).toBeVisible();

    await page
      .getByRole("region", { name: "Version details" })
      .getByRole("button", { name: "Make default" })
      .click();
    const dialog = page.getByRole("dialog", { name: "Make v2 the default?" });
    await dialog.getByRole("button", { name: "Make default" }).click();
    await expect(
      page.getByText(/Made catalog-api v2 the default in namespace dev\./),
    ).toBeVisible();
    const currentPageHistory = page.getByRole("region", {
      name: "Version history",
    });
    await expect(
      currentPageHistory.getByRole("link", { name: /v2/ }),
    ).toContainText("Default");

    await staleSelected.getByRole("button", { name: "Edit label" }).click();
    const draft = second.getByRole("textbox", { name: "Version label" });
    await draft.fill("updated-label");
    await staleSelected.getByRole("button", { name: "Save" }).click();
    await expect(
      second.getByText("The job changed before your label was saved."),
    ).toBeVisible();
    await expect(
      second.getByText(/The current label for catalog-api v1 is “baseline”/),
    ).toBeVisible();
    await expect(draft).toHaveValue("updated-label");
    const staleHistory = second.getByRole("region", {
      name: "Version history",
    });
    await expect(staleHistory.getByRole("link", { name: /v2/ })).toContainText(
      "Default",
    );
    await expect(
      staleHistory.getByRole("link", { name: /v1/ }),
    ).not.toContainText("Default");
    await expect(
      staleSelected.getByText("Default", { exact: true }),
    ).toHaveCount(0);
    const save = staleSelected.getByRole("button", { name: "Save" });
    await expect(save).toBeEnabled();
    const afterConflict = await request.get(
      loom.origin + "/v1/jobs/catalog-api?namespace=dev",
    );
    expect(await afterConflict.json()).toMatchObject({
      default_version: 2,
      modify_index: 3,
    });
    await expectNoAxeViolations(second);

    await save.click();
    await expect(
      second.getByText(
        /Set the label for catalog-api v1 in namespace dev to “updated-label”\./,
      ),
    ).toBeVisible();
    await expect(draft).toHaveCount(0);
    await expect(
      staleSelected.getByText("updated-label", { exact: true }),
    ).toBeVisible();
    await expect(staleHistory.getByRole("link", { name: /v2/ })).toContainText(
      "Default",
    );
    const finalJob = await request.get(
      loom.origin + "/v1/jobs/catalog-api?namespace=dev",
    );
    expect(await finalJob.json()).toMatchObject({
      default_version: 2,
      version_count: 2,
      modify_index: 4,
    });
    expect(
      await sourceMetadata(request, loom.origin, "dev", "catalog-api", 1),
    ).toEqual({ jobspec: catalogJobspec, variables: catalogVariables });
    expect(
      (await versionMetadata(request, loom.origin, "dev", "catalog-api", 1))
        .dependencies,
    ).toEqual([{ job_id: "database", version: 1 }]);
    for (const entry of sent) {
      expect(entry.method).toMatch(/^(GET|PUT)$/);
      expect(entry.path).not.toContain("/source");
    }
    expect(
      sent.filter((entry) => entry.method === "PUT").map((entry) => entry.path),
    ).toEqual([
      "/v1/jobs/catalog-api/versions/1/label?namespace=dev",
      "/v1/jobs/catalog-api/versions/1/label?namespace=dev",
    ]);
  } finally {
    await second.close();
  }
});

async function openUnregister(page: Page) {
  await page.getByRole("button", { name: "Actions" }).click();
  await page
    .getByRole("menu")
    .getByRole("menuitem", { name: "Unregister job" })
    .click();
  return page.getByRole("dialog", { name: "Unregister job?" });
}

test("@focused blocks leaving a version while unregister is pending and returns to Jobs", async ({
  page,
  loom,
  request,
}) => {
  await registerVersion(request, loom.origin, "dev", "catalog-api");
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const requestStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  await page.route(
    /\/v1\/jobs\/catalog-api\?namespace=dev&modify_index=\d+$/,
    async (route) => {
      if (route.request().method() !== "DELETE") {
        await route.continue();
        return;
      }
      started();
      await gate;
      await route.continue();
    },
  );
  await page.goto(loom.origin + "/ui/jobs/catalog-api?namespace=dev&q=cat");
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  await page.getByRole("link", { name: "Versions (1)" }).click();
  const versionLocation =
    loom.origin + "/ui/jobs/catalog-api/versions/1?namespace=dev&q=cat";
  await expect(page).toHaveURL(versionLocation);
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  const selected = page.locator(
    '[role="region"][aria-label="Version details"]',
  );
  const dialog = await openUnregister(page);
  await expect(dialog.getByText("Registered versions: 1")).toBeVisible();
  await dialog.getByRole("button", { name: "Unregister job" }).click();
  await requestStarted;
  await expect(
    selected.locator("button", { hasText: "Add label" }),
  ).toBeDisabled();

  await page.evaluate(() => window.history.back());
  await expect(
    page.getByRole("dialog", { name: "Removal in progress" }),
  ).toBeVisible();
  await expect(page).toHaveURL(versionLocation);
  await expect(
    page.getByRole("dialog", { name: "Unregister job?" }),
  ).toHaveCount(0);

  release();
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=dev&q=cat");
  await expect(
    page.getByRole("heading", { level: 1, name: "Jobs" }),
  ).toBeFocused();
  await expect(
    page.getByText(
      /catalog-api was removed from namespace dev\. Every registered version and its original inputs were deleted\. Workloads were not stopped\./,
    ),
  ).toBeVisible();
});

test("@focused cancels unregistration from either job tab", async ({
  page,
  loom,
  request,
}) => {
  await registerVersion(request, loom.origin, "dev", "catalog-api");
  await registerVersion(request, loom.origin, "dev", "catalog-api");
  await registerVersion(request, loom.origin, "dev", "catalog-api");
  const sent = recordMetadata(page, loom.origin);

  await page.goto(loom.origin + "/ui/jobs/catalog-api?namespace=dev&q=cat");
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  let dialog = await openUnregister(page);
  await expect(
    dialog.getByText("Namespace: dev", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByText("Job ID: catalog-api")).toBeVisible();
  await expect(dialog.getByText("Registered versions: 3")).toBeVisible();
  await expect(
    dialog.getByText(
      /permanently deletes all 3 registered versions and their original inputs\. This cannot be undone\./,
    ),
  ).toBeVisible();
  await expect(
    dialog.getByText(/cannot verify whether a Nomad job is running/i),
  ).toBeVisible();
  await expect(dialog.getByText(/does not stop workloads/i)).toBeVisible();
  const cancel = dialog.getByRole("button", { name: "Cancel" });
  await expect(cancel).toBeFocused();
  const confirm = dialog.getByRole("button", { name: "Unregister job" });
  await expect(confirm).toBeEnabled();
  await expect(confirm).toHaveCSS(
    "background-color",
    cssRgb(themeTokens.light.primary.main),
  );
  await waitForDialogSettled(dialog);
  await expectNoAxeViolations(page);
  await cancel.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Actions" })).toBeFocused();
  expect(sent.filter((entry) => entry.method === "DELETE")).toEqual([]);
  const stillRegistered = await request.get(
    loom.origin + "/v1/jobs/catalog-api?namespace=dev",
  );
  expect(stillRegistered.status()).toBe(200);

  await page.getByRole("link", { name: "Versions (3)" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/1?namespace=dev&q=cat",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  dialog = await openUnregister(page);
  await expect(dialog.getByText("Registered versions: 3")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Actions" })).toBeFocused();
  expect(sent.filter((entry) => entry.method === "DELETE")).toEqual([]);
});

test("@focused blocks removal for references from non-default consumer versions", async ({
  page,
  loom,
  request,
}) => {
  await registerVersion(request, loom.origin, "dev", "database");
  await registerVersion(request, loom.origin, "dev", "database");
  await makeDefault(request, loom.origin, "dev", "database", 2);
  await registerVersion(request, loom.origin, "dev", "catalog-worker", {
    dependencies: [{ job_id: "database", version: 1 }],
  });
  await registerVersion(request, loom.origin, "dev", "catalog-worker");
  await makeDefault(request, loom.origin, "dev", "catalog-worker", 2);
  await page.setViewportSize({ width: 390, height: 844 });
  const sent = recordMetadata(page, loom.origin);

  await page.goto(loom.origin + "/ui/jobs/database?namespace=dev&q=db");
  await expect(
    page.getByRole("heading", { level: 1, name: "database" }),
  ).toBeFocused();
  const dialog = await openUnregister(page);
  await expect(
    dialog.getByText(
      /cannot be unregistered because other registered versions still reference it\./i,
    ),
  ).toBeVisible();
  await expect(
    dialog.getByText(
      /including references from non-default consumer versions/i,
    ),
  ).toBeVisible();
  const table = dialog.getByRole("table", { name: "Incoming references" });
  await expect(
    table.getByRole("link", { name: "catalog-worker v1", exact: true }),
  ).toHaveAttribute(
    "href",
    "/ui/jobs/catalog-worker/versions/1?namespace=dev&q=db",
  );
  await expect(
    table.getByRole("link", { name: "database v1", exact: true }),
  ).toHaveAttribute("href", "/ui/jobs/database/versions/1?namespace=dev&q=db");
  await expect(
    dialog.getByRole("button", { name: "Unregister job" }),
  ).toBeDisabled();
  await expect(
    dialog.getByRole("table", { name: "Incoming references" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth + 1,
    ),
  ).toBe(false);
  await waitForDialogSettled(dialog);
  await expectNoAxeViolations(page);
  expect(sent.filter((entry) => entry.method === "DELETE")).toEqual([]);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Actions" })).toBeFocused();
});

test("@focused closes unregistration when following a blocker to another job version", async ({
  page,
  loom,
  request,
}) => {
  await registerVersion(request, loom.origin, "dev", "database");
  await registerVersion(request, loom.origin, "dev", "catalog-worker", {
    dependencies: [{ job_id: "database", version: 1 }],
  });
  const sent = recordMetadata(page, loom.origin);

  await page.goto(
    loom.origin + "/ui/jobs/database/versions/1?namespace=dev&q=db",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "database" }),
  ).toBeFocused();
  const dialog = await openUnregister(page);
  const table = dialog.getByRole("table", { name: "Incoming references" });
  await table.getByRole("link", { name: "catalog-worker v1" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-worker/versions/1?namespace=dev&q=db",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-worker" }),
  ).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(sent.filter((entry) => entry.method === "DELETE")).toEqual([]);
  const database = await request.get(
    loom.origin + "/v1/jobs/database?namespace=dev",
  );
  expect(database.status()).toBe(200);
});

test("@focused refreshes stale removal, keeps the empty namespace and advances counters after re-registration", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(409);

  await registerVersion(request, loom.origin, "staging", "catalog-api");
  await registerVersion(request, loom.origin, "staging", "catalog-api");
  await registerVersion(request, loom.origin, "other", "worker");
  const beforeRemoval = await request.get(
    loom.origin + "/v1/jobs/catalog-api?namespace=staging",
  );
  const { modify_index: reviewedIndex } = (await beforeRemoval.json()) as {
    modify_index: number;
  };
  const sent = recordMetadata(page, loom.origin);

  await page.goto(loom.origin + "/ui/jobs/catalog-api?namespace=staging&q=cat");
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  const dialog = await openUnregister(page);
  await expect(dialog.getByText("Registered versions: 2")).toBeVisible();
  const concurrent = await registerVersion(
    request,
    loom.origin,
    "staging",
    "catalog-api",
  );
  expect(concurrent).toBe(3);

  await dialog.getByRole("button", { name: "Unregister job" }).click();
  await expect(
    dialog.getByText(
      /The job changed before it could be removed\. The latest namespace, job ID, version count and incoming references are shown\. Review them and confirm again to unregister the job\./,
    ),
  ).toBeVisible();
  await expect(dialog.getByText("Registered versions: 3")).toBeVisible();
  const deletes = () =>
    sent
      .filter((entry) => entry.method === "DELETE")
      .map((entry) => entry.path);
  expect(deletes()).toEqual([
    `/v1/jobs/catalog-api?namespace=staging&modify_index=${reviewedIndex}`,
  ]);
  const confirm = dialog.getByRole("button", { name: "Unregister job" });
  await expect(confirm).toBeEnabled();
  await confirm.click();

  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs?namespace=staging&q=cat",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "Jobs" }),
  ).toBeFocused();
  await expect(
    page.getByText(
      /catalog-api was removed from namespace staging\. Every registered version and its original inputs were deleted\. Workloads were not stopped\./,
    ),
  ).toBeVisible();
  await expect(
    page.getByText("No jobs are registered in namespace “staging”."),
  ).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Namespace" })).toHaveValue(
    "staging",
  );
  await expect(
    page.getByRole("searchbox", { name: "Search jobs" }),
  ).toHaveValue("cat");
  await page.getByRole("combobox", { name: "Namespace" }).click();
  await expect(page.getByRole("listbox").getByRole("option")).toHaveText([
    "default",
    "other",
  ]);
  await page.keyboard.press("Escape");
  await expectNoAxeViolations(page);
  expect(deletes()).toEqual([
    `/v1/jobs/catalog-api?namespace=staging&modify_index=${reviewedIndex}`,
    `/v1/jobs/catalog-api?namespace=staging&modify_index=${reviewedIndex + 1}`,
  ]);
  const gone = await request.get(
    loom.origin + "/v1/jobs/catalog-api?namespace=staging",
  );
  expect(gone.status()).toBe(404);
  const namespaces = await request.get(loom.origin + "/v1/namespaces");
  expect(await namespaces.json()).not.toContain("staging");

  const reregistered = await registerVersion(
    request,
    loom.origin,
    "staging",
    "catalog-api",
  );
  expect(reregistered).toBe(4);
  const versions = await request.get(
    loom.origin + "/v1/jobs/catalog-api/versions?namespace=staging",
  );
  expect(await versions.json()).toEqual([
    expect.objectContaining({ version: 4 }),
  ]);
});
