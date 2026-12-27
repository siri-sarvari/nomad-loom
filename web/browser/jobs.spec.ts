import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  type APIRequestContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { test } from "./fixture";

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
) {
  const response = await request.post(origin + "/v1/jobs", {
    data: { jobspec: jobspec(id, namespace) },
  });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { version: number }).version;
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations).toEqual([]);
}

async function lineCount(target: Locator) {
  return target.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return new Set(
      Array.from(range.getClientRects(), (rect) => Math.round(rect.top)),
    ).size;
  });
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

test("@focused browses, searches and navigates identical job IDs across namespaces", async ({
  page,
  loom,
  request,
}) => {
  await registerVersion(request, loom.origin, "default", "catalog-api");
  await registerVersion(request, loom.origin, "default", "catalog-api");
  await makeDefault(request, loom.origin, "default", "catalog-api", 2);
  await registerVersion(request, loom.origin, "default", "shared");
  await registerVersion(request, loom.origin, "dev", "catalog-api");
  await registerVersion(request, loom.origin, "dev", "shared");
  await registerVersion(request, loom.origin, "dev", "shared");
  await makeDefault(request, loom.origin, "dev", "shared", 2);
  await registerVersion(request, loom.origin, "production", "worker");

  await page.goto(loom.origin + "/ui/jobs?namespace=default");
  const defaultTable = page.getByRole("table", {
    name: "Jobs in namespace default",
  });
  await expect(defaultTable).toBeVisible();
  const defaultCatalog = defaultTable.getByRole("row", { name: /catalog-api/ });
  await expect(defaultCatalog.getByRole("cell").nth(1)).toHaveText("v2");
  await expect(defaultCatalog.getByRole("cell").nth(2)).toHaveText("2");
  const defaultShared = defaultTable.getByRole("row", { name: /shared/ });
  await expect(defaultShared.getByRole("cell").nth(1)).toHaveText("v1");
  await expect(defaultShared.getByRole("cell").nth(2)).toHaveText("1");

  const namespace = page.getByRole("combobox", { name: "Namespace" });
  await expect(namespace).toHaveValue("default");
  await namespace.click();
  await expect(page.getByRole("listbox").getByRole("option")).toHaveText([
    "default",
    "dev",
    "production",
  ]);
  await namespace.fill("dev");
  await expect(page.getByRole("listbox").getByRole("option")).toHaveText([
    "dev",
  ]);
  await page
    .getByRole("listbox")
    .getByRole("option", { name: "dev", exact: true })
    .click();
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=dev");
  const devTable = page.getByRole("table", {
    name: "Jobs in namespace dev",
  });
  const devShared = devTable.getByRole("row", { name: /shared/ });
  await expect(devShared.getByRole("cell").nth(1)).toHaveText("v2");
  await expect(devShared.getByRole("cell").nth(2)).toHaveText("2");
  const devCatalog = devTable.getByRole("row", { name: /catalog-api/ });
  await expect(devCatalog.getByRole("cell").nth(1)).toHaveText("v1");
  await expect(devCatalog.getByRole("cell").nth(2)).toHaveText("1");
  await expectNoAxeViolations(page);

  const search = page.getByRole("searchbox", { name: "Search jobs" });
  await search.fill("shared");
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=dev&q=shared");
  await expect(devTable.getByRole("link", { name: "shared" })).toBeVisible();
  await expect(devTable.getByRole("link", { name: "catalog-api" })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("button", { name: "Clear", exact: true }),
  ).toHaveCount(0);
  const clearSearch = page.getByRole("button", {
    name: "Clear search text",
  });
  await expect(clearSearch).toBeVisible();
  await expect(clearSearch).toHaveCSS("cursor", "pointer");
  const clearBackground = await clearSearch.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  await clearSearch.hover();
  await expect
    .poll(() =>
      clearSearch.evaluate(
        (element) => getComputedStyle(element).backgroundColor,
      ),
    )
    .not.toBe(clearBackground);

  await search.fill("missing");
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs?namespace=dev&q=missing",
  );
  await expect(
    page.getByText("No jobs in namespace “dev” match “missing”."),
  ).toBeVisible();
  await expectNoAxeViolations(page);
  await page.getByRole("button", { name: "Clear search", exact: true }).click();
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=dev");
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();

  await search.fill("shared");
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=dev&q=shared");
  const devLink = devTable.getByRole("link", { name: "shared" });
  await expect(devLink).toHaveAttribute(
    "href",
    "/ui/jobs/shared?namespace=dev&q=shared",
  );
  await devLink.click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/shared?namespace=dev&q=shared",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "shared" }),
  ).toBeFocused();
  await expect(
    page
      .getByRole("region", { name: "Job summary" })
      .getByRole("cell", { name: "dev", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Overview" })).toHaveAttribute(
    "aria-current",
    "page",
  );

  await page.goBack();
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=dev&q=shared");
  await expect(
    page.getByRole("heading", { level: 1, name: "Jobs" }),
  ).toBeFocused();
  await expect(devTable).toBeVisible();
  await expect(search).toHaveValue("shared");
  await expect(namespace).toHaveValue("dev");

  await page.reload();
  await expect(devTable).toBeVisible();
  await expect(search).toHaveValue("shared");
  await expect(namespace).toHaveValue("dev");

  await namespace.click();
  await namespace.fill("default");
  await page
    .getByRole("listbox")
    .getByRole("option", { name: "default", exact: true })
    .click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs?namespace=default&q=shared",
  );
  await expect(defaultTable).toBeVisible();
  const defaultFilteredShared = defaultTable.getByRole("row", {
    name: /shared/,
  });
  await expect(defaultFilteredShared.getByRole("cell").nth(1)).toHaveText("v1");
  await expect(defaultFilteredShared.getByRole("cell").nth(2)).toHaveText("1");
  await expect(
    defaultTable.getByRole("link", { name: "catalog-api" }),
  ).toHaveCount(0);
  const defaultLink = defaultTable.getByRole("link", { name: "shared" });
  await expect(defaultLink).toHaveAttribute(
    "href",
    "/ui/jobs/shared?namespace=default&q=shared",
  );
  await defaultLink.click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/shared?namespace=default&q=shared",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "shared" }),
  ).toBeFocused();
  await expect(
    page
      .getByRole("region", { name: "Job summary" })
      .getByRole("cell", { name: "default", exact: true }),
  ).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs?namespace=default&q=shared",
  );
  const manual = page.getByRole("combobox", { name: "Namespace" });
  await manual.click();
  await manual.fill("bad name");
  await manual.press("Enter");
  await expect(
    page.getByText("Use 1–128 letters, digits or hyphens."),
  ).toBeVisible();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs?namespace=default&q=shared",
  );
  await manual.press("Escape");
  await expect(manual).toHaveValue("default");
  await expect(
    page.getByText("Use 1–128 letters, digits or hyphens."),
  ).toHaveCount(0);
  await manual.fill("bad name");
  await manual.press("Enter");
  await expect(
    page.getByText("Use 1–128 letters, digits or hyphens."),
  ).toBeVisible();
  await search.click();
  await expect(manual).toHaveValue("default");
  await expect(
    page.getByText("Use 1–128 letters, digits or hyphens."),
  ).toHaveCount(0);
  await manual.click();
  await manual.fill("");
  await manual.press("Enter");
  await expect(
    page.getByText("Use 1–128 letters, digits or hyphens."),
  ).toBeVisible();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs?namespace=default&q=shared",
  );
  await manual.press("Escape");
  await expect(manual).toHaveValue("default");
  await expect(
    page.getByText("Use 1–128 letters, digits or hyphens."),
  ).toHaveCount(0);
  await manual.click();
  await manual.fill("team");
  await manual.press("Enter");
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs?namespace=team&q=shared",
  );
  await expect(
    page.getByText("No jobs are registered in namespace “team”."),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Register a job" }),
  ).toHaveAttribute("href", "/ui/register");
  await expectNoAxeViolations(page);
});

test("@focused keeps rapid keyboard search text, URL and results exact", async ({
  page,
  loom,
  request,
}, testInfo) => {
  await registerVersion(request, loom.origin, "default", "catalog-api");
  await registerVersion(request, loom.origin, "default", "catalog-worker");
  await page.goto(loom.origin + "/ui/jobs?namespace=default");
  const table = page.getByRole("table", {
    name: "Jobs in namespace default",
  });
  await expect(table).toBeVisible();

  if (testInfo.project.name === "chromium") {
    const session = await page.context().newCDPSession(page);
    await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  }
  const search = page.getByRole("searchbox", { name: "Search jobs" });
  await search.click();
  await search.pressSequentially("CATALOG", { delay: 10 });
  await expect(search).toHaveValue("CATALOG");
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs?namespace=default&q=CATALOG",
  );
  await expect(table.getByRole("link", { name: "catalog-api" })).toBeVisible();
  await expect(
    table.getByRole("link", { name: "catalog-worker" }),
  ).toBeVisible();
  await search.focus();
  await page.keyboard.press("Tab");
  const clear = page.getByRole("button", { name: "Clear search text" });
  await expect(clear).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=default");
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
});

test("@focused keeps narrow tables and alert actions readable", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(500, 2);

  await registerVersion(request, loom.origin, "default", "catalog-api");
  await registerVersion(
    request,
    loom.origin,
    "default",
    "long-job-id-that-wraps-on-narrow-screens-0123456789",
  );
  await registerVersion(request, loom.origin, "dev", "catalog-api");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(loom.origin + "/ui/jobs?namespace=default");
  const table = page.getByRole("table", {
    name: "Jobs in namespace default",
  });
  await expect(table).toBeVisible();
  const headers = [
    page.getByRole("columnheader", { name: "Job ID" }),
    page.getByRole("columnheader", { name: "Default version" }),
    page.getByRole("columnheader", { name: "Version count" }),
  ];
  expect(await lineCount(headers[0])).toBe(1);
  expect(await lineCount(headers[1])).toBeLessThanOrEqual(2);
  expect(await lineCount(headers[2])).toBeLessThanOrEqual(2);
  const leftPositions = async () =>
    Promise.all(
      headers.map(async (header) =>
        Math.round((await header.boundingBox())!.x),
      ),
    );
  const defaultColumns = await leftPositions();

  const namespace = page.getByRole("combobox", { name: "Namespace" });
  await namespace.click();
  await namespace.fill("dev");
  await page
    .getByRole("listbox")
    .getByRole("option", { name: "dev", exact: true })
    .click();
  await expect(
    page.getByRole("table", { name: "Jobs in namespace dev" }),
  ).toBeVisible();
  expect(await leftPositions()).toEqual(defaultColumns);

  for (const width of [320, 390, 599, 600, 616, 617, 720, 900]) {
    await page.setViewportSize({ width, height: 844 });
    const layout = await page.evaluate(() => {
      const paper = document.querySelector("main .MuiPaper-root");
      if (!(paper instanceof HTMLElement)) throw new Error("missing Paper");
      const style = getComputedStyle(paper);
      const bounds = paper.getBoundingClientRect();
      const left = bounds.left + Number.parseFloat(style.paddingLeft);
      const right = bounds.right - Number.parseFloat(style.paddingRight);
      const outside = Array.from(
        paper.querySelectorAll("button, input, select, a"),
      )
        .map((element) => element.getBoundingClientRect())
        .filter(
          (rect) =>
            rect.width > 0 && (rect.left < left - 1 || rect.right > right + 1),
        ).length;
      return {
        outside,
        pageOverflow:
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth + 1,
      };
    });
    expect(layout, `viewport ${width}px`).toEqual({
      outside: 0,
      pageOverflow: false,
    });
  }
  await page.setViewportSize({ width: 390, height: 844 });

  const failure = {
    status: 500,
    contentType: "application/json",
    body: JSON.stringify({
      code: "internal_error",
      message: "Registry unavailable.",
    }),
  };
  await page.route("**/v1/namespaces", (route) => route.fulfill(failure));
  await page.route("**/v1/jobs?*", (route) => route.fulfill(failure));
  await page.goto(loom.origin + "/ui/jobs?namespace=dev&q=cat");
  const retryNamespaces = page.getByRole("button", {
    name: "Retry namespaces",
  });
  const retryJobs = page.getByRole("button", { name: "Retry jobs" });
  await expect(retryNamespaces).toBeVisible();
  await expect(retryJobs).toBeVisible();
  expect(await lineCount(retryNamespaces)).toBe(1);
  expect(await lineCount(retryJobs)).toBe(1);

  for (const width of [390, 900, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    const layout = await page.evaluate(() => {
      const paper = document.querySelector("main .MuiPaper-root");
      if (!(paper instanceof HTMLElement)) throw new Error("missing Paper");
      const style = getComputedStyle(paper);
      const bounds = paper.getBoundingClientRect();
      const left = bounds.left + Number.parseFloat(style.paddingLeft);
      const right = bounds.right - Number.parseFloat(style.paddingRight);
      const alerts = Array.from(paper.querySelectorAll('[role="alert"]')).map(
        (element) => element.getBoundingClientRect(),
      );
      const controls = Array.from(
        paper.querySelectorAll("button, input, select, a"),
      ).map((element) => element.getBoundingClientRect());
      const comboboxInput = document.querySelector('input[role="combobox"]');
      const comboboxField = comboboxInput?.closest(".MuiAutocomplete-root");
      const searchInput = document.querySelector('input[role="searchbox"]');
      const searchField = searchInput?.closest(".MuiTextField-root");
      if (!comboboxField || !searchField)
        throw new Error("missing toolbar fields");
      const comboboxBox = comboboxField.getBoundingClientRect();
      const searchBox = searchField.getBoundingClientRect();
      return {
        outside: controls.filter(
          (box) =>
            box.width > 0 && (box.left < left - 1 || box.right > right + 1),
        ).length,
        alertsInside: alerts.every(
          (box) => box.left >= left - 1 && box.right <= right + 1,
        ),
        pageOverflow:
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth + 1,
        combobox: {
          left: comboboxBox.left,
          right: comboboxBox.right,
          top: comboboxBox.top,
          width: comboboxBox.width,
        },
        search: {
          left: searchBox.left,
          right: searchBox.right,
          top: searchBox.top,
          width: searchBox.width,
        },
      };
    });
    expect(layout, `failure viewport ${width}px`).toMatchObject({
      outside: 0,
      alertsInside: true,
      pageOverflow: false,
    });
    if (width >= 900) {
      expect(
        Math.abs(layout.combobox.top - layout.search.top),
      ).toBeLessThanOrEqual(2);
      expect(layout.combobox.right).toBeLessThan(layout.search.left);
      expect(layout.search.width).toBeGreaterThanOrEqual(435);
    }
  }
});

test("@focused shows the pending Jobs shell while metadata loads", async ({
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
  await page.route("**/v1/jobs?*", async (route) => {
    started();
    await gate;
    await route.continue();
  });

  const navigation = page.goto(loom.origin + "/ui/jobs?namespace=dev");
  await requestStarted;
  await expect(
    page.getByRole("heading", { level: 1, name: "Jobs" }),
  ).toBeFocused();
  await expect(
    page.getByRole("combobox", { name: /Appearance/ }),
  ).toBeVisible();
  await expect(page.getByText("Loading namespaces…")).toBeVisible();
  await expect(page.getByText("Loading jobs…")).toBeVisible();
  await expect(
    page.locator('[aria-busy="true"]').getByText("Loading namespaces…"),
  ).toHaveCount(0);
  await expect(
    page.locator('[aria-busy="true"]').getByText("Loading jobs…"),
  ).toHaveCount(0);
  await expect(
    page.getByText(/development build supports navigation/),
  ).toHaveCount(0);
  await expectNoAxeViolations(page);

  release();
  await navigation;
  await expect(
    page.getByRole("table", { name: "Jobs in namespace dev" }),
  ).toBeVisible();
  await expect(page.getByText("Loading jobs…")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { level: 1, name: "Jobs" }),
  ).toBeFocused();
});

test("@focused shows the pending Jobs shell while the next namespace loads", async ({
  page,
  loom,
  request,
}) => {
  await registerVersion(request, loom.origin, "default", "catalog-api");
  await registerVersion(request, loom.origin, "dev", "worker");
  await page.goto(loom.origin + "/ui/jobs?namespace=default");
  const defaultTable = page.getByRole("table", {
    name: "Jobs in namespace default",
  });
  await expect(defaultTable).toBeVisible();

  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const requestStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  await page.route("**/v1/jobs?namespace=dev", async (route) => {
    started();
    await gate;
    await route.continue();
  });
  const namespace = page.getByRole("combobox", { name: "Namespace" });
  await namespace.click();
  await namespace.fill("dev");
  await page
    .getByRole("listbox")
    .getByRole("option", { name: "dev", exact: true })
    .click();
  await requestStarted;
  await expect(page.getByText("Loading jobs…")).toBeVisible();
  await expect(
    page.locator('[aria-busy="true"]').getByText("Loading jobs…"),
  ).toHaveCount(0);
  await expect(defaultTable).toHaveCount(0);
  await expect(page.getByText("Refreshing jobs…")).toHaveCount(0);

  release();
  const devTable = page.getByRole("table", { name: "Jobs in namespace dev" });
  await expect(devTable).toBeVisible();
  await expect(devTable.getByText("worker")).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 1, name: "Jobs" }),
  ).toBeFocused();
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=dev");
});

test("@focused shows pending job overview feedback while metadata loads", async ({
  page,
  loom,
  request,
}) => {
  await registerVersion(request, loom.origin, "dev", "catalog-api");
  await page.goto(loom.origin + "/ui/jobs?namespace=dev");
  const table = page.getByRole("table", {
    name: "Jobs in namespace dev",
  });
  await expect(table).toBeVisible();

  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const requestStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  await page.route(/\/v1\/jobs\/catalog-api\?namespace=dev$/, async (route) => {
    started();
    await gate;
    await route.continue();
  });
  await table.getByRole("link", { name: "catalog-api" }).click();
  await requestStarted;
  await expect(page.getByText("Loading job overview…")).toBeVisible();
  const results = page.getByRole("region", { name: "Jobs results" });
  expect(await results.getAttribute("aria-busy")).toBeNull();
  await expect(results.locator('[aria-busy="true"]')).toHaveCount(1);
  await expect(
    page.locator('[aria-busy="true"]').getByText("Loading job overview…"),
  ).toHaveCount(0);
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=dev");
  await expect(table).toBeVisible();

  release();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api?namespace=dev",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  await expect(page.getByText("Loading job overview…")).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "Default version" }).getByText("v1"),
  ).toBeVisible();
});

test("@focused retries only the failed namespace read", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(500);

  await registerVersion(request, loom.origin, "dev", "catalog-api");
  let jobsRequests = 0;
  let namespaceRequests = 0;
  await page.route("**/v1/jobs?*", async (route) => {
    jobsRequests += 1;
    await route.continue();
  });
  await page.route("**/v1/namespaces", async (route) => {
    namespaceRequests += 1;
    if (namespaceRequests === 1)
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          code: "internal_error",
          message: "Namespace read failed.",
        }),
      });
    else await route.continue();
  });
  await page.goto(loom.origin + "/ui/jobs?namespace=dev");
  const table = page.getByRole("table", { name: "Jobs in namespace dev" });
  await expect(table).toBeVisible();
  await expect(
    page.getByText(/Could not load namespaces\. Namespace read failed\./),
  ).toBeVisible();
  expect(jobsRequests).toBe(1);

  await page.getByRole("button", { name: "Retry namespaces" }).click();
  await expect(page.getByText(/Could not load namespaces\./)).toHaveCount(0);
  await expect(table).toBeVisible();
  await expect(
    page.getByRole("group", { name: "Namespace selection" }),
  ).toBeFocused();
  expect(namespaceRequests).toBe(2);
  expect(jobsRequests).toBe(1);
  await page.getByRole("combobox", { name: "Namespace" }).click();
  await expect(page.getByRole("listbox").getByRole("option")).toHaveText([
    "default",
    "dev",
  ]);
});

test("@focused preserves escaped job IDs from Jobs list links", async ({
  page,
  loom,
  request,
}) => {
  const ids = ["a%2Fb", "catalog%2Eapi", "catalog.api", "雪?#"];
  for (const id of ids) await registerVersion(request, loom.origin, "dev", id);
  await page.goto(loom.origin + "/ui/jobs?namespace=dev");
  const table = page.getByRole("table", { name: "Jobs in namespace dev" });
  await expect(table).toBeVisible();

  for (const id of ids) {
    const encoded = encodeURIComponent(id);
    const link = table.getByRole("link", { name: id, exact: true });
    await expect(link).toHaveAttribute(
      "href",
      `/ui/jobs/${encoded}?namespace=dev`,
    );
    const jobResponse = page.waitForResponse(
      (received) =>
        received.url() === loom.origin + `/v1/jobs/${encoded}?namespace=dev`,
    );
    const versionResponse = page.waitForResponse(
      (received) =>
        received.url() ===
        loom.origin + `/v1/jobs/${encoded}/versions/1?namespace=dev`,
    );
    await link.click();
    await (await jobResponse).finished();
    await (await versionResponse).finished();
    await expect(page).toHaveURL(
      loom.origin + `/ui/jobs/${encoded}?namespace=dev`,
    );
    await expect(
      page.getByRole("heading", { level: 1, name: id }),
    ).toBeFocused();
    await page.goBack();
    await expect(table).toBeVisible();
  }
});

test("@focused retries only the failed jobs read", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(500);

  await registerVersion(request, loom.origin, "dev", "catalog-api");
  let namespaceRequests = 0;
  let jobsRequests = 0;
  await page.route("**/v1/namespaces", async (route) => {
    namespaceRequests += 1;
    await route.continue();
  });
  await page.route("**/v1/jobs?*", async (route) => {
    jobsRequests += 1;
    if (jobsRequests === 1)
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          code: "internal_error",
          message: "Registry unavailable.",
        }),
      });
    else await route.continue();
  });
  await page.goto(loom.origin + "/ui/jobs?namespace=dev&q=cat");
  await expect(
    page.getByText("Could not load jobs. Registry unavailable."),
  ).toBeVisible();
  await expect(
    page.getByRole("searchbox", { name: "Search jobs" }),
  ).toHaveValue("cat");
  expect(jobsRequests).toBe(1);

  await page.getByRole("button", { name: "Retry jobs" }).click();
  const table = page.getByRole("table", { name: "Jobs in namespace dev" });
  await expect(table).toBeVisible();
  await expect(table.getByRole("link", { name: "catalog-api" })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Jobs results" }),
  ).toBeFocused();
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=dev&q=cat");
  expect(jobsRequests).toBe(2);
  expect(namespaceRequests).toBe(1);
});

test("failed jobs and namespace alerts have no automated accessibility violations", async ({
  page,
  consoleGuard,
  loom,
}) => {
  consoleGuard.allowHttpError(500, 2);

  await page.route("**/v1/namespaces", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({
        code: "internal_error",
        message: "Registry unavailable.",
      }),
    }),
  );
  await page.route("**/v1/jobs?*", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({
        code: "internal_error",
        message: "Registry unavailable.",
      }),
    }),
  );
  await page.goto(loom.origin + "/ui/jobs?namespace=dev&q=cat");
  await expect(
    page.getByText("Could not load jobs. Registry unavailable."),
  ).toBeVisible();
  await expect(page.getByText(/Could not load namespaces\./)).toBeVisible();
  await expectNoAxeViolations(page);
});
