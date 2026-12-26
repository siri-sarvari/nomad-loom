import { expect, type APIRequestContext } from "@playwright/test";
import { test } from "./fixture";
import {
  captureAnchorTop,
  expectAnchorStable,
  expectInViewport,
} from "./stability";

function jobspec(id: string, namespace = "dev") {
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
  } = {},
) {
  const data: {
    jobspec: string;
    label?: string;
    dependencies?: Array<{ job_id: string; version: number }>;
  } = { jobspec: jobspec(id, namespace) };
  if (options.label !== undefined) data.label = options.label;
  if (options.dependencies !== undefined)
    data.dependencies = options.dependencies;
  const response = await request.post(origin + "/v1/jobs", { data });
  expect(response.status()).toBe(201);
}

test("@focused keeps the source viewer anchor stable through open, load, tabs and hide", async ({
  page,
  loom,
  request,
}) => {
  await registerVersion(request, loom.origin, "dev", "stable-source");
  await page.route(
    "**/v1/jobs/stable-source/versions/1/source?namespace=dev",
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      await route.continue();
    },
  );
  await page.goto(
    loom.origin + "/ui/jobs/stable-source/versions/1?namespace=dev",
  );
  const sourceSection = page.getByRole("region", {
    name: "Source",
    exact: true,
  });
  const anchor = sourceSection.getByRole("heading", { name: "Source" });
  await expect(anchor).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  const top = await captureAnchorTop(page, anchor);

  const viewSource = sourceSection.getByRole("button", { name: "View source" });
  await viewSource.click();
  await expect(sourceSection.getByText("Loading source…")).toBeVisible();
  await expectAnchorStable(page, anchor, top);

  const jobspecEditor = sourceSection.getByRole("textbox", {
    name: "Original jobspec HCL",
  });
  await expect(jobspecEditor).toBeVisible();
  await expectAnchorStable(page, anchor, top);

  await sourceSection.getByRole("tab", { name: "Variables" }).click();
  await expect(
    sourceSection.getByRole("textbox", { name: "Variable values JSON" }),
  ).toBeVisible();
  await expectAnchorStable(page, anchor, top);

  await sourceSection.getByRole("button", { name: "Hide source" }).click();
  await expect(sourceSection.getByRole("tabpanel")).toHaveCount(0);
  await expectAnchorStable(page, anchor, top);
});

test("@focused keeps anchors stable across overview disclosures, label editing, jobs filtering and registration accordion", async ({
  page,
  loom,
  request,
}) => {
  await registerVersion(request, loom.origin, "dev", "catalog-api", {
    label: "baseline",
  });
  await registerVersion(request, loom.origin, "dev", "catalog-api", {
    label: "stable",
  });
  await registerVersion(request, loom.origin, "dev", "worker", {
    dependencies: [{ job_id: "catalog-api", version: 2 }],
  });

  await page.goto(loom.origin + "/ui/jobs/catalog-api?namespace=dev");
  const requiredBy = page.getByRole("button", {
    name: "Required by other jobs (all versions) (1)",
  });
  await requiredBy.scrollIntoViewIfNeeded();
  const requiredByTop = await captureAnchorTop(page, requiredBy);
  await requiredBy.click();
  await expect(
    page.getByRole("table", { name: "Incoming references" }),
  ).toBeVisible();
  await expectAnchorStable(page, requiredBy, requiredByTop);
  await requiredBy.click();
  await expect(
    page.getByRole("table", { name: "Incoming references" }),
  ).toHaveCount(0);
  await expectAnchorStable(page, requiredBy, requiredByTop);

  await page.goto(
    loom.origin + "/ui/jobs/catalog-api/versions/2?namespace=dev",
  );
  const versionHeading = page.getByRole("heading", {
    level: 2,
    name: "Version v2 · stable",
  });
  const versionTop = await captureAnchorTop(page, versionHeading);
  await page.getByRole("button", { name: "Edit label" }).click();
  await expect(page.getByLabel("Version label")).toBeVisible();
  await expectAnchorStable(page, versionHeading, versionTop);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "Edit label" })).toBeVisible();
  await expectAnchorStable(page, versionHeading, versionTop);

  await page.goto(loom.origin + "/ui/jobs?namespace=dev");
  const search = page.getByRole("searchbox", { name: "Search jobs" });
  const searchTop = await captureAnchorTop(page, search);
  await search.fill("worker");
  await expect(
    page.getByRole("table", { name: "Jobs in namespace dev" }).getByRole("row"),
  ).toHaveCount(2);
  await expectAnchorStable(page, search, searchTop);

  await page.goto(loom.origin + "/ui/register");
  const variablesSummary = page.getByRole("button", {
    name: /Variables \(optional JSON object\)/,
  });
  const variablesTop = await captureAnchorTop(page, variablesSummary);
  await variablesSummary.click();
  await expect(
    page.getByRole("textbox", { name: "Variables JSON" }),
  ).toBeVisible();
  await expectAnchorStable(page, variablesSummary, variablesTop);
  await variablesSummary.click();
  await expect(
    page.getByRole("textbox", { name: "Variables JSON" }),
  ).toHaveCount(0);
  await expectAnchorStable(page, variablesSummary, variablesTop);
});

test("@focused keeps the job summary and narrow history anchors stable through retry and collapse", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(500, 1);
  await registerVersion(request, loom.origin, "dev", "catalog-api", {
    label: "baseline",
  });
  await registerVersion(request, loom.origin, "dev", "catalog-api", {
    label: "stable",
  });
  let failVersions = true;
  await page.route("**/v1/jobs/catalog-api/versions?namespace=dev", (route) => {
    if (!failVersions) return route.continue();
    failVersions = false;
    return route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({
        code: "internal_error",
        message: "Summary unavailable.",
      }),
    });
  });

  await page.goto(loom.origin + "/ui/jobs/catalog-api?namespace=dev");
  const summaryHeading = page.getByRole("heading", { name: "Job summary" });
  const retry = page.getByRole("button", { name: "Retry summary" });
  await expect(retry).toBeVisible();
  await summaryHeading.scrollIntoViewIfNeeded();
  const summaryTop = await captureAnchorTop(page, summaryHeading);
  await retry.click();
  await expect(
    page.getByRole("region", { name: "Job summary" }).getByText("stable (v2)"),
  ).toBeVisible();
  await expectAnchorStable(page, summaryHeading, summaryTop);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    loom.origin + "/ui/jobs/catalog-api/versions/2?namespace=dev",
  );
  const history = page.getByRole("button", { name: "History" });
  const historyTop = await captureAnchorTop(page, history);
  await history.click();
  await expect(
    page.getByRole("region", { name: "Version history" }).getByRole("link"),
  ).toHaveCount(2);
  await expectAnchorStable(page, history, historyTop);
  await history.click();
  await expect(
    page.getByRole("region", { name: "Version history" }),
  ).toHaveCount(0);
  await expectAnchorStable(page, history, historyTop);
});

test("@focused keeps registration dependency controls stable when adding and removing rows", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(404);
  await registerVersion(request, loom.origin, "dev", "postgres");
  await page.goto(loom.origin + "/ui/register");
  await page.getByRole("tab", { name: "Paste HCL" }).click();
  const editor = page.getByRole("textbox", { name: "HCL jobspec" });
  await editor.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(jobspec("api-gateway"));
  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  await expect(
    page.getByRole("region", { name: "Review and register" }),
  ).toBeVisible();
  const addDependency = page.getByRole("button", { name: "Add dependency" });
  await expect(addDependency).toBeEnabled();
  const addTop = await captureAnchorTop(page, addDependency);
  await addDependency.click();
  const row = page.getByRole("group", { name: "Dependency 1" });
  await expect(row).toBeVisible();
  await expectAnchorStable(page, addDependency, addTop);
  await row.getByRole("button", { name: "Remove" }).click();
  await expect(row).toHaveCount(0);
  await expectAnchorStable(page, addDependency, addTop);
});

test("@focused keeps the visible overview anchor stable when an offscreen source viewer rerenders", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(500, 1);
  await registerVersion(request, loom.origin, "dev", "catalog-api", {
    label: "baseline",
  });
  await registerVersion(request, loom.origin, "dev", "catalog-api", {
    label: "stable",
  });
  let failVersions = true;
  await page.route("**/v1/jobs/catalog-api/versions?namespace=dev", (route) => {
    if (!failVersions) return route.continue();
    failVersions = false;
    return route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({
        code: "internal_error",
        message: "Summary unavailable.",
      }),
    });
  });

  await page.setViewportSize({ width: 1280, height: 560 });
  await page.goto(loom.origin + "/ui/jobs/catalog-api?namespace=dev");
  const summaryHeading = page.getByRole("heading", { name: "Job summary" });
  const retry = page.getByRole("button", { name: "Retry summary" });
  await expect(retry).toBeVisible();
  await summaryHeading.evaluate((element) => {
    window.scrollBy(0, element.getBoundingClientRect().top - 80);
  });
  const scrollBefore = await page.evaluate(() => window.scrollY);
  expect(scrollBefore).toBeGreaterThan(0);
  const summaryTop = await captureAnchorTop(page, summaryHeading);
  const sourceHeading = page.getByRole("heading", {
    name: "Source",
    exact: true,
  });
  expect(
    await sourceHeading.evaluate(
      (element) => element.getBoundingClientRect().top,
    ),
  ).toBeGreaterThan(560);

  await retry.click();
  await expect(
    page.getByRole("region", { name: "Job summary" }).getByText("stable (v2)"),
  ).toBeVisible();
  await expectAnchorStable(page, summaryHeading, summaryTop);
});

test("@focused keeps visible jobs stable when a removal notice above them disappears", async ({
  page,
  loom,
  request,
}) => {
  await registerVersion(request, loom.origin, "dev", "catalog-api");
  for (let index = 1; index <= 6; index += 1) {
    await registerVersion(request, loom.origin, "dev", `job-0${index}`);
  }
  await page.setViewportSize({ width: 1280, height: 400 });
  await page.goto(loom.origin + "/ui/jobs/catalog-api?namespace=dev");
  await page.getByRole("button", { name: "Actions" }).click();
  await page
    .getByRole("menu")
    .getByRole("menuitem", { name: "Unregister job" })
    .click();
  const dialog = page.getByRole("dialog", { name: "Unregister job?" });
  await dialog.getByRole("button", { name: "Unregister job" }).click();
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=dev");

  const notice = page.getByRole("status").filter({
    hasText: /catalog-api was removed from namespace dev/,
  });
  await expect(notice).toBeVisible();
  const anchorRow = page
    .getByRole("table", { name: "Jobs in namespace dev" })
    .getByRole("row", { name: /job-01/ });
  await anchorRow.evaluate((element) => {
    window.scrollBy(0, element.getBoundingClientRect().top - 120);
  });
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  expect(
    await notice.evaluate((element) => element.getBoundingClientRect().bottom),
  ).toBeLessThanOrEqual(0);
  const rowTop = await captureAnchorTop(page, anchorRow);
  await page.mouse.move(0, 0);
  await expect(notice).toHaveCount(0, { timeout: 8_000 });
  await expectAnchorStable(page, anchorRow, rowTop);
});

test("@focused reveals offscreen validation and step focus without displacing controls", async ({
  page,
  consoleGuard,
  loom,
}) => {
  consoleGuard.allowHttpError(404);
  await page.setViewportSize({ width: 390, height: 500 });
  await page.goto(loom.origin + "/ui/register");
  const evaluate = page.getByRole("button", {
    name: "Evaluate and continue",
  });
  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await evaluate.click();
  const alert = page.getByRole("alert").filter({
    hasText: "Choose an HCL jobspec file or paste a jobspec before evaluating.",
  });
  await expect(alert).toBeFocused();
  await expectInViewport(page, alert);

  await page.getByRole("tab", { name: "Paste HCL" }).click();
  const editor = page.getByRole("textbox", { name: "HCL jobspec" });
  await editor.click();
  await page.keyboard.insertText(jobspec("catalog-api"));
  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  await evaluate.click();
  const review = page.getByRole("region", { name: "Review and register" });
  await expect(review).toBeVisible();
  await expect(review).toBeFocused();
  const top = await review.evaluate(
    (element) => element.getBoundingClientRect().top,
  );
  expect(top).toBeGreaterThanOrEqual(-1);
  expect(top).toBeLessThan(500);
});

test("@focused keeps dialog actions stable while eligibility loads", async ({
  page,
  loom,
  request,
}) => {
  await registerVersion(request, loom.origin, "dev", "catalog-api");
  await page.goto(loom.origin + "/ui/jobs/catalog-api?namespace=dev");
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeVisible();
  let releaseJob!: () => void;
  const jobGate = new Promise<void>((resolve) => {
    releaseJob = resolve;
  });
  let releaseDependents!: () => void;
  const dependentsGate = new Promise<void>((resolve) => {
    releaseDependents = resolve;
  });
  await page.route("**/v1/jobs/catalog-api?namespace=dev", async (route) => {
    await jobGate;
    await route.continue();
  });
  await page.route(
    "**/v1/jobs/catalog-api/dependents?namespace=dev",
    async (route) => {
      await dependentsGate;
      await route.continue();
    },
  );
  await page.getByRole("button", { name: "Actions" }).click();
  await page
    .getByRole("menu")
    .getByRole("menuitem", { name: "Unregister job" })
    .click();
  const dialog = page.getByRole("dialog", { name: "Unregister job?" });
  await expect(dialog.getByText(/Checking whether/)).toBeVisible();
  const cancel = dialog.getByRole("button", { name: "Cancel" });
  const actionsTop = await captureAnchorTop(page, cancel);
  releaseJob();
  releaseDependents();
  await expect(dialog.getByText("Registered versions: 1")).toBeVisible();
  await expectAnchorStable(page, cancel, actionsTop);
});

test("@focused reveals a retry result region when its top is scrolled offscreen", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(500, 1);
  await registerVersion(request, loom.origin, "dev", "catalog-api", {
    label: "baseline",
  });
  await registerVersion(request, loom.origin, "dev", "catalog-api", {
    label: "stable",
  });
  let failVersions = true;
  await page.route("**/v1/jobs/catalog-api/versions?namespace=dev", (route) => {
    if (!failVersions) return route.continue();
    failVersions = false;
    return route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({
        code: "internal_error",
        message: "Summary unavailable.",
      }),
    });
  });

  await page.setViewportSize({ width: 390, height: 500 });
  await page.goto(loom.origin + "/ui/jobs/catalog-api?namespace=dev");
  const heading = page.getByRole("heading", { name: "Job summary" });
  const retry = page.getByRole("button", { name: "Retry summary" });
  await expect(retry).toBeVisible();
  await retry.evaluate((element) => {
    window.scrollBy(0, element.getBoundingClientRect().top - 10);
  });
  expect(
    await heading.evaluate((element) => element.getBoundingClientRect().top),
  ).toBeLessThan(0);
  await retry.click();
  const summary = page.getByRole("region", { name: "Job summary" });
  await expect(summary.getByText("stable (v2)")).toBeVisible();
  await expect(summary).toBeFocused();
  const summaryTop = await summary.evaluate(
    (element) => element.getBoundingClientRect().top,
  );
  expect(summaryTop).toBeGreaterThanOrEqual(-1);
  expect(summaryTop).toBeLessThan(500);
  await expectInViewport(page, heading);
});
