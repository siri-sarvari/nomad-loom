import { expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { test } from "./fixture";

async function fillCode(page: Page, editor: Locator, text: string) {
  await editor.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("Backspace");
  await page.keyboard.insertText(text);
}

async function fillPaste(page: Page, jobspec: string) {
  await page.getByRole("tab", { name: "Paste HCL" }).click();
  const editor = page.getByRole("textbox", { name: "HCL jobspec" });
  await fillCode(page, editor, jobspec);
  return editor;
}

async function openVariables(page: Page) {
  const toggle = page.getByRole("button", {
    name: /Variables \(optional JSON object\)/,
  });
  if ((await toggle.getAttribute("aria-expanded")) !== "true")
    await toggle.click();
  return page.getByRole("textbox", { name: "Variables JSON" });
}

async function upload(page: Page, name: string, content: string) {
  await page.getByLabel("Upload jobspec file").setInputFiles({
    name,
    mimeType: "text/plain",
    buffer: Buffer.from(content, "utf8"),
  });
  await expect(
    page.getByRole("textbox", { name: "Uploaded jobspec preview" }),
  ).toContainText(name.replace(/\.hcl$/, ""));
}

async function evaluateToReview(page: Page) {
  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  await expect(
    page.getByRole("region", { name: "Review and register" }),
  ).toBeVisible();
}

async function dependencyRow(page: Page, index: number) {
  return page.getByRole("group", { name: `Dependency ${index}` });
}

async function selectDependencyJob(row: Locator, jobId: string) {
  const input = row.getByRole("combobox", { name: "Job" });
  await input.click();
  await row.page().getByRole("option", { name: jobId, exact: true }).click();
}

async function downloadBytes(page: Page, buttonName: string) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: buttonName }).click(),
  ]);
  const path = await download.path();
  expect(path).toBeTruthy();
  return {
    filename: download.suggestedFilename(),
    bytes: readFileSync(path!),
  };
}

async function openUnregister(page: Page) {
  await page.getByRole("button", { name: "Actions" }).click();
  await page
    .getByRole("menu")
    .getByRole("menuitem", { name: "Unregister job" })
    .click();
  return page.getByRole("dialog", { name: "Unregister job?" });
}

async function selectNamespace(page: Page, namespace: string) {
  const selector = page.getByRole("combobox", { name: "Namespace" });
  await selector.click();
  await page
    .getByRole("listbox")
    .getByRole("option", { name: namespace, exact: true })
    .click();
}

test("@focused completes the registry workflow across a Loom restart", async ({
  page,
  consoleGuard,
  loom,
}) => {
  consoleGuard.allowHttpError(404, 3);
  consoleGuard.allowHttpError(400);

  const namespace = "development";
  const databaseJobspec = [
    "# original database definition",
    'variable "replicas" { type = number }',
    'job "database" {',
    `  namespace = "${namespace}"`,
    '  type = "service"',
    '  group "service" {',
    "    count = var.replicas",
    '    task "server" { driver = "docker" }',
    "  }",
    "}",
    "",
  ].join("\r\n");
  const databaseV2Jobspec = [
    "# second revision",
    'variable "replicas" { type = number }',
    'job "database" {',
    `  namespace = "${namespace}"`,
    '  type = "service"',
    '  group "service" {',
    "    count = var.replicas",
    '    task "server" { driver = "docker" }',
    "  }",
    "}",
    "",
  ].join("\n");
  const catalogJobspec = [
    'variable "replicas" { type = number }',
    'job "catalog-api" {',
    `  namespace = "${namespace}"`,
    '  type = "service"',
    '  group "service" {',
    "    count = var.replicas",
    '    task "server" { driver = "docker" }',
    "  }",
    "}",
    "",
  ].join("\n");
  const databaseVariables = '{"replicas":1}';
  const catalogVariables = '{"replicas":3}';

  // Start from a fresh installation with an empty isolated store.
  await page.goto(loom.origin + "/ui/jobs?namespace=default");
  await expect(
    page.getByRole("heading", { level: 1, name: "Jobs" }),
  ).toBeFocused();
  await expect(page.getByText("No jobs are registered yet.")).toBeVisible();
  await page.getByRole("link", { name: "Register the first job" }).click();
  await expect(page).toHaveURL(loom.origin + "/ui/register");

  // Register Database v1 from an uploaded CRLF jobspec and variables.
  await upload(page, "database.hcl", databaseJobspec);
  await fillCode(page, await openVariables(page), databaseVariables);
  await evaluateToReview(page);
  await expect(page.getByRole("heading", { name: "New job" })).toBeVisible();
  await expect(page.getByText(`${namespace} / database`)).toBeVisible();
  await expect(page.getByText("Region global")).toBeVisible();
  await page.getByLabel("Version label").fill("original");
  await page.getByRole("button", { name: "Register version" }).click();
  await expect(page).toHaveURL(
    loom.origin + `/ui/jobs/database/versions/1?namespace=${namespace}`,
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "database" }),
  ).toBeFocused();
  await expect(
    page.getByRole("status").filter({
      hasText: `Registered database v1 in namespace ${namespace}. No workloads were started. Default version is v1.`,
    }),
  ).toBeVisible();

  // Register Catalog API v1 pinned to Database v1.
  await page.getByRole("link", { name: "Register job" }).click();
  await expect(page).toHaveURL(loom.origin + "/ui/register");
  await fillPaste(page, catalogJobspec);
  await fillCode(page, await openVariables(page), catalogVariables);
  await evaluateToReview(page);
  await expect(page.getByRole("heading", { name: "New job" })).toBeVisible();
  await expect(page.getByText(`${namespace} / catalog-api`)).toBeVisible();
  await page.getByRole("button", { name: "Add dependency" }).click();
  const dependency = await dependencyRow(page, 1);
  await selectDependencyJob(dependency, "database");
  await expect(dependency.getByText("v1 (Default)")).toBeVisible();
  await page.getByRole("button", { name: "Register version" }).click();
  await expect(page).toHaveURL(
    loom.origin + `/ui/jobs/catalog-api/versions/1?namespace=${namespace}`,
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  await expect(
    page.getByRole("status").filter({
      hasText: `Registered catalog-api v1 in namespace ${namespace}. No workloads were started. Default version is v1.`,
    }),
  ).toBeVisible();

  // Register Database v2 without promoting it, then promote and edit it.
  await page.getByRole("link", { name: "Register job" }).click();
  await fillPaste(page, databaseV2Jobspec);
  await fillCode(page, await openVariables(page), '{"replicas":2}');
  await evaluateToReview(page);
  await expect(
    page.getByRole("heading", { name: "Existing job" }),
  ).toBeVisible();
  await expect(
    page.getByText("1 registered version. Current default is v1."),
  ).toBeVisible();
  const defaultCheckbox = page.getByRole("checkbox", {
    name: "Make this version the default",
  });
  await expect(defaultCheckbox).not.toBeChecked();
  await expect(defaultCheckbox).toBeEnabled();
  await page.getByLabel("Version label").fill("candidate");
  await page.getByRole("button", { name: "Register version" }).click();
  await expect(page).toHaveURL(
    loom.origin + `/ui/jobs/database/versions/2?namespace=${namespace}`,
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "database" }),
  ).toBeFocused();
  await expect(
    page.getByRole("status").filter({
      hasText: `Registered database v2 in namespace ${namespace}. No workloads were started. Default version is v1.`,
    }),
  ).toBeVisible();

  const selected = page.getByRole("region", { name: "Version details" });
  const history = page.getByRole("region", { name: "Version history" });
  await expect(history.getByRole("link", { name: /v1/ })).toContainText(
    "Default",
  );
  await selected.getByRole("button", { name: "Make default" }).click();
  const makeDefaultDialog = page.getByRole("dialog", {
    name: "Make v2 the default?",
  });
  await expect(
    makeDefaultDialog.getByText(`Namespace: ${namespace}`),
  ).toBeVisible();
  await expect(makeDefaultDialog.getByText("Job ID: database")).toBeVisible();
  await expect(
    makeDefaultDialog.getByText("Current default: v1"),
  ).toBeVisible();
  await expect(
    makeDefaultDialog.getByText("Proposed default: v2"),
  ).toBeVisible();
  await expect(
    makeDefaultDialog.getByText(
      /Future starts that omit a version will use v2\. Existing dependency pins and running workloads stay unchanged\./,
    ),
  ).toBeVisible();
  await makeDefaultDialog.getByRole("button", { name: "Make default" }).click();
  await expect(
    page.getByText(
      `Made database v2 the default in namespace ${namespace}. Future starts that omit a version will use v2.`,
    ),
  ).toBeVisible();
  await expect(history.getByRole("link", { name: /v2/ })).toContainText(
    "Default",
  );
  await expect(history.getByRole("link", { name: /v1/ })).not.toContainText(
    "Default",
  );
  await expect(
    selected.getByRole("button", { name: "Make default" }),
  ).toHaveCount(0);

  await selected.getByRole("button", { name: "Edit label" }).click();
  const labelInput = page.getByRole("textbox", { name: "Version label" });
  await expect(labelInput).toHaveValue("candidate");
  await labelInput.fill("stable");
  await labelInput.press("Enter");
  await expect(
    page.getByText(
      `Set the label for database v2 in namespace ${namespace} to “stable”.`,
    ),
  ).toBeVisible();
  await expect(history.getByRole("link", { name: /v2/ })).toContainText(
    "stable",
  );

  // Search across namespace selections and carry the query into inspection.
  await page.goto(loom.origin + `/ui/jobs?namespace=${namespace}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Jobs" }),
  ).toBeFocused();
  const table = page.getByRole("table", {
    name: `Jobs in namespace ${namespace}`,
  });
  await expect(
    table
      .getByRole("row", { name: /catalog-api/ })
      .getByRole("cell")
      .nth(1),
  ).toHaveText("v1");
  await expect(
    table
      .getByRole("row", { name: /database/ })
      .getByRole("cell")
      .nth(1),
  ).toHaveText("v2");
  const search = page.getByRole("searchbox", { name: "Search jobs" });
  await search.fill("data");
  await expect(page).toHaveURL(
    loom.origin + `/ui/jobs?namespace=${namespace}&q=data`,
  );
  await expect(table.getByRole("link", { name: "database" })).toBeVisible();
  await expect(table.getByRole("link", { name: "catalog-api" })).toHaveCount(0);

  await selectNamespace(page, "default");
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs?namespace=default&q=data",
  );
  await expect(search).toHaveValue("data");
  await expect(
    page.getByText("No jobs are registered in namespace “default”."),
  ).toBeVisible();

  await selectNamespace(page, namespace);
  await expect(page).toHaveURL(
    loom.origin + `/ui/jobs?namespace=${namespace}&q=data`,
  );
  await expect(search).toHaveValue("data");
  await expect(table.getByRole("link", { name: "database" })).toBeVisible();

  await search.fill("cat");
  await expect(page).toHaveURL(
    loom.origin + `/ui/jobs?namespace=${namespace}&q=cat`,
  );
  await expect(table.getByRole("link", { name: "catalog-api" })).toBeVisible();
  await expect(table.getByRole("link", { name: "database" })).toHaveCount(0);
  await table.getByRole("link", { name: "catalog-api" }).click();
  await expect(page).toHaveURL(
    loom.origin + `/ui/jobs/catalog-api?namespace=${namespace}&q=cat`,
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();

  // Inspect both sides of the unchanged Database v1 pin after the default moved.
  const defaultVersion = page.getByRole("region", { name: "Default version" });
  await expect(defaultVersion.getByText("v1", { exact: true })).toBeVisible();
  const defaultDepends = defaultVersion.getByRole("region", {
    name: "Depends on",
  });
  const dependencyLink = defaultDepends.getByRole("link", {
    name: "database v1",
  });
  await expect(dependencyLink).toHaveAttribute(
    "href",
    `/ui/jobs/database/versions/1?namespace=${namespace}&q=cat`,
  );
  await expect(
    defaultVersion
      .getByRole("region", { name: "Required by" })
      .getByText("None"),
  ).toBeVisible();
  await dependencyLink.click();
  await expect(page).toHaveURL(
    loom.origin + `/ui/jobs/database/versions/1?namespace=${namespace}&q=cat`,
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "database" }),
  ).toBeFocused();
  await expect(history.getByRole("link", { name: /v1/ })).toContainText(
    "original",
  );
  await expect(history.getByRole("link", { name: /v2/ })).toContainText(
    "stable",
  );
  await expect(history.getByRole("link", { name: /v2/ })).toContainText(
    "Default",
  );
  const selectedDepends = selected.getByRole("region", { name: "Depends on" });
  await expect(selectedDepends.getByText("Depends on (0)")).toBeVisible();
  await expect(selectedDepends.getByText("None")).toBeVisible();
  const selectedRequiredBy = selected.getByRole("region", {
    name: "Required by",
  });
  await expect(selectedRequiredBy.getByText("Required by (1)")).toBeVisible();
  await expect(
    selectedRequiredBy.getByRole("link", { name: "catalog-api v1" }),
  ).toHaveAttribute(
    "href",
    `/ui/jobs/catalog-api/versions/1?namespace=${namespace}&q=cat`,
  );

  await history.getByRole("link", { name: /v2/ }).click();
  await expect(page).toHaveURL(
    loom.origin + `/ui/jobs/database/versions/2?namespace=${namespace}&q=cat`,
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "database" }),
  ).toBeFocused();
  await expect(selected.getByText("stable", { exact: true })).toBeVisible();
  await expect(selected.getByText("Default", { exact: true })).toBeVisible();
  await expect(
    selected.getByRole("region", { name: "Depends on" }).getByText("None"),
  ).toBeVisible();
  await expect(
    selected.getByRole("region", { name: "Required by" }).getByText("None"),
  ).toBeVisible();

  await page
    .getByRole("navigation", { name: "Job sections" })
    .getByRole("link", { name: "Overview" })
    .click();
  await expect(page).toHaveURL(
    loom.origin + `/ui/jobs/database?namespace=${namespace}&q=cat`,
  );
  await expect(defaultVersion.getByText("v2", { exact: true })).toBeVisible();
  await expect(defaultVersion.getByText("stable")).toBeVisible();
  await expect(
    defaultVersion
      .getByRole("region", { name: "Required by" })
      .getByText("None"),
  ).toBeVisible();
  const incomingToggle = page.getByRole("button", {
    name: "Required by other jobs (all versions) (1)",
  });
  await incomingToggle.click();
  const incomingTable = page.getByRole("table", {
    name: "Incoming references",
  });
  await expect(
    incomingTable.getByRole("link", { name: "catalog-api v1", exact: true }),
  ).toHaveAttribute(
    "href",
    `/ui/jobs/catalog-api/versions/1?namespace=${namespace}&q=cat`,
  );
  await expect(
    incomingTable.getByRole("link", { name: "database v1", exact: true }),
  ).toHaveAttribute(
    "href",
    `/ui/jobs/database/versions/1?namespace=${namespace}&q=cat`,
  );

  await incomingTable
    .getByRole("link", { name: "database v1", exact: true })
    .click();
  await expect(page).toHaveURL(
    loom.origin + `/ui/jobs/database/versions/1?namespace=${namespace}&q=cat`,
  );

  // Export the historical version's original source and variables.
  const sourceSection = page.getByRole("region", {
    name: "Source",
    exact: true,
  });
  await expect(sourceSection).toBeVisible();
  await expect(
    sourceSection.getByText(
      "Original inputs may contain unmasked sensitive values.",
    ),
  ).toHaveCount(0);
  await sourceSection.getByRole("button", { name: "View source" }).click();
  const sourceRegion = page.getByRole("region", {
    name: `Source for ${namespace} / database v1`,
  });
  await expect(sourceRegion).toBeVisible();
  const jobspecEditor = sourceRegion.getByRole("textbox", {
    name: "Original jobspec HCL",
  });
  await expect(jobspecEditor).toHaveAttribute("contenteditable", "false");
  await expect(jobspecEditor).toContainText("# original database definition");
  const jobspecDownload = await downloadBytes(page, "Download jobspec");
  expect(jobspecDownload.filename).toBe(`${namespace}_database_v1.nomad`);
  expect(
    jobspecDownload.bytes.equals(Buffer.from(databaseJobspec, "utf8")),
  ).toBe(true);
  await sourceRegion.getByRole("tab", { name: "Variables" }).click();
  const variablesViewer = sourceRegion.getByRole("textbox", {
    name: "Variable values JSON",
  });
  await expect(variablesViewer).toHaveAttribute("contenteditable", "false");
  await expect(variablesViewer).toContainText(databaseVariables);
  const variablesDownload = await downloadBytes(page, "Download variables");
  expect(variablesDownload.filename).toBe(
    `${namespace}_database_v1.variables.json`,
  );
  expect(variablesDownload.bytes.toString("utf8")).toBe(databaseVariables);
  await sourceSection.getByRole("button", { name: "Hide source" }).click();
  await expect(sourceRegion).toHaveCount(0);

  // Reject an invalid registration without creating a job or version.
  await page.getByRole("link", { name: "Register job" }).click();
  await expect(page).toHaveURL(loom.origin + "/ui/register");
  const invalidJobspec = 'job "broken" {\n  task "app" { driver = "docker" }\n';
  const invalidEditor = await fillPaste(page, invalidJobspec);
  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  const alert = page.getByRole("alert").first();
  await expect(alert).toBeFocused();
  await expect(alert).toContainText(/invalid|HCL|line/i);
  await expect(
    page.getByRole("region", { name: "Review and register" }),
  ).toHaveCount(0);
  await expect(invalidEditor).toContainText('job "broken" {');
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Jobs" })
    .click();
  const discardDialog = page.getByRole("dialog", {
    name: "Discard registration draft?",
  });
  await expect(discardDialog).toBeVisible();
  await discardDialog.getByRole("button", { name: "Discard draft" }).click();
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=default");
  await page.goto(loom.origin + `/ui/jobs?namespace=${namespace}`);
  const jobsTable = page.getByRole("table", {
    name: `Jobs in namespace ${namespace}`,
  });
  await expect(jobsTable.getByRole("row")).toHaveCount(3);
  await expect(jobsTable.getByRole("link", { name: "broken" })).toHaveCount(0);
  await expect(
    jobsTable
      .getByRole("row", { name: /database/ })
      .getByRole("cell")
      .nth(2),
  ).toHaveText("2");

  // Removal is blocked by the historical reference to Database v1.
  await jobsTable.getByRole("link", { name: "database" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "database" }),
  ).toBeFocused();
  let unregisterDialog = await openUnregister(page);
  await expect(
    unregisterDialog.getByText(
      /database cannot be unregistered because other registered versions still reference it\./i,
    ),
  ).toBeVisible();
  await expect(
    unregisterDialog.getByText(
      /including references from non-default consumer versions/i,
    ),
  ).toBeVisible();
  const blockerTable = unregisterDialog.getByRole("table", {
    name: "Incoming references",
  });
  await expect(
    blockerTable.getByRole("link", { name: "catalog-api v1", exact: true }),
  ).toHaveAttribute(
    "href",
    `/ui/jobs/catalog-api/versions/1?namespace=${namespace}`,
  );
  await expect(
    blockerTable.getByRole("link", { name: "database v1", exact: true }),
  ).toHaveAttribute(
    "href",
    `/ui/jobs/database/versions/1?namespace=${namespace}`,
  );
  await expect(
    unregisterDialog.getByRole("button", { name: "Unregister job" }),
  ).toBeDisabled();
  await unregisterDialog.getByRole("button", { name: "Cancel" }).click();
  await expect(unregisterDialog).toHaveCount(0);

  // Restart Loom with the same storage and verify the persisted registry.
  await loom.restart();
  await page.goto(loom.origin + `/ui/jobs?namespace=${namespace}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Jobs" }),
  ).toBeFocused();
  const persistedTable = page.getByRole("table", {
    name: `Jobs in namespace ${namespace}`,
  });
  const persistedCatalog = persistedTable.getByRole("row", {
    name: /catalog-api/,
  });
  await expect(persistedCatalog.getByRole("cell").nth(1)).toHaveText("v1");
  await expect(persistedCatalog.getByRole("cell").nth(2)).toHaveText("1");
  const persistedDatabase = persistedTable.getByRole("row", {
    name: /database/,
  });
  await expect(persistedDatabase.getByRole("cell").nth(1)).toHaveText("v2");
  await expect(persistedDatabase.getByRole("cell").nth(2)).toHaveText("2");
  await persistedDatabase.getByRole("link", { name: "database" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "database" }),
  ).toBeFocused();
  const persistedDefault = page.getByRole("region", {
    name: "Default version",
  });
  await expect(persistedDefault.getByText("v2", { exact: true })).toBeVisible();
  await expect(persistedDefault.getByText("stable")).toBeVisible();
  await expect(
    persistedDefault
      .getByRole("region", { name: "Depends on" })
      .getByText("None"),
  ).toBeVisible();
  await expect(
    persistedDefault
      .getByRole("region", { name: "Required by" })
      .getByText("None"),
  ).toBeVisible();
  const persistedIncoming = page.getByRole("button", {
    name: "Required by other jobs (all versions) (1)",
  });
  await persistedIncoming.click();
  const persistedIncomingTable = page.getByRole("table", {
    name: "Incoming references",
  });
  await expect(
    persistedIncomingTable.getByRole("link", {
      name: "catalog-api v1",
      exact: true,
    }),
  ).toHaveAttribute(
    "href",
    `/ui/jobs/catalog-api/versions/1?namespace=${namespace}`,
  );
  await expect(
    persistedIncomingTable.getByRole("link", {
      name: "database v1",
      exact: true,
    }),
  ).toHaveAttribute(
    "href",
    `/ui/jobs/database/versions/1?namespace=${namespace}`,
  );

  await page.getByRole("link", { name: "Versions (2)" }).click();
  await expect(page).toHaveURL(
    loom.origin + `/ui/jobs/database/versions/2?namespace=${namespace}`,
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "database" }),
  ).toBeFocused();
  const persistedHistory = page.getByRole("region", {
    name: "Version history",
  });
  await expect(
    persistedHistory.getByRole("link", { name: /v2/ }),
  ).toContainText("stable");
  await expect(
    persistedHistory.getByRole("link", { name: /v2/ }),
  ).toContainText("Default");
  await expect(
    persistedHistory.getByRole("link", { name: /v1/ }),
  ).toContainText("original");
  await expect(
    persistedHistory.getByRole("link", { name: /v1/ }),
  ).not.toContainText("Default");
  const persistedSelected = page.getByRole("region", {
    name: "Version details",
  });
  await expect(
    persistedSelected.getByText("stable", { exact: true }),
  ).toBeVisible();
  await persistedHistory.getByRole("link", { name: /v1/ }).click();
  await expect(page).toHaveURL(
    loom.origin + `/ui/jobs/database/versions/1?namespace=${namespace}`,
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "database" }),
  ).toBeFocused();
  await expect(
    persistedSelected
      .getByRole("region", { name: "Required by" })
      .getByRole("link", { name: "catalog-api v1" }),
  ).toHaveAttribute(
    "href",
    `/ui/jobs/catalog-api/versions/1?namespace=${namespace}`,
  );

  await page.getByRole("button", { name: "View source" }).click();
  const persistedSource = page.getByRole("region", {
    name: `Source for ${namespace} / database v1`,
  });
  await expect(persistedSource).toBeVisible();
  const persistedJobspec = await downloadBytes(page, "Download jobspec");
  expect(persistedJobspec.filename).toBe(`${namespace}_database_v1.nomad`);
  expect(
    persistedJobspec.bytes.equals(Buffer.from(databaseJobspec, "utf8")),
  ).toBe(true);
  await persistedSource.getByRole("tab", { name: "Variables" }).click();
  const persistedVariables = await downloadBytes(page, "Download variables");
  expect(persistedVariables.filename).toBe(
    `${namespace}_database_v1.variables.json`,
  );
  expect(persistedVariables.bytes.toString("utf8")).toBe(databaseVariables);
  await page.getByRole("button", { name: "Hide source" }).click();
  await expect(persistedSource).toHaveCount(0);

  await persistedSelected
    .getByRole("region", { name: "Required by" })
    .getByRole("link", { name: "catalog-api v1" })
    .click();
  await expect(page).toHaveURL(
    loom.origin + `/ui/jobs/catalog-api/versions/1?namespace=${namespace}`,
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  const catalogSelected = page.getByRole("region", {
    name: "Version details",
  });
  await expect(
    catalogSelected
      .getByRole("region", { name: "Depends on" })
      .getByRole("link", { name: "database v1" }),
  ).toHaveAttribute(
    "href",
    `/ui/jobs/database/versions/1?namespace=${namespace}`,
  );
  await expect(
    catalogSelected
      .getByRole("region", { name: "Required by" })
      .getByText("Required by (0)"),
  ).toBeVisible();

  // Remove the consumer and then the now-unreferenced prerequisite.
  unregisterDialog = await openUnregister(page);
  await expect(
    unregisterDialog.getByText(`Namespace: ${namespace}`),
  ).toBeVisible();
  await expect(unregisterDialog.getByText("Job ID: catalog-api")).toBeVisible();
  await expect(
    unregisterDialog.getByText("Registered versions: 1"),
  ).toBeVisible();
  await expect(
    unregisterDialog.getByText(
      /permanently deletes its only registered version and its original inputs\. This cannot be undone\./,
    ),
  ).toBeVisible();
  await expect(
    unregisterDialog.getByText(/cannot verify whether a Nomad job is running/i),
  ).toBeVisible();
  await expect(
    unregisterDialog.getByText(/does not stop workloads/i),
  ).toBeVisible();
  const consumerConfirm = unregisterDialog.getByRole("button", {
    name: "Unregister job",
  });
  await expect(consumerConfirm).toBeEnabled();
  await expect(
    unregisterDialog.getByRole("button", { name: "Cancel" }),
  ).toBeFocused();
  await consumerConfirm.click();
  await expect(page).toHaveURL(loom.origin + `/ui/jobs?namespace=${namespace}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Jobs" }),
  ).toBeFocused();
  await expect(
    page.getByText(
      `catalog-api was removed from namespace ${namespace}. Every registered version and its original inputs were deleted. Workloads were not stopped.`,
    ),
  ).toBeVisible();
  const remainingTable = page.getByRole("table", {
    name: `Jobs in namespace ${namespace}`,
  });
  await expect(
    remainingTable.getByRole("link", { name: "catalog-api" }),
  ).toHaveCount(0);
  await expect(
    remainingTable.getByRole("link", { name: "database" }),
  ).toBeVisible();

  await remainingTable.getByRole("link", { name: "database" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "database" }),
  ).toBeFocused();
  unregisterDialog = await openUnregister(page);
  await expect(
    unregisterDialog.getByText("Registered versions: 2"),
  ).toBeVisible();
  await expect(
    unregisterDialog.getByText(
      /permanently deletes all 2 registered versions and their original inputs\. This cannot be undone\./,
    ),
  ).toBeVisible();
  const prerequisiteConfirm = unregisterDialog.getByRole("button", {
    name: "Unregister job",
  });
  await expect(prerequisiteConfirm).toBeEnabled();
  await prerequisiteConfirm.click();
  await expect(page).toHaveURL(loom.origin + `/ui/jobs?namespace=${namespace}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Jobs" }),
  ).toBeFocused();
  await expect(
    page.getByText(
      `database was removed from namespace ${namespace}. Every registered version and its original inputs were deleted. Workloads were not stopped.`,
    ),
  ).toBeVisible();
  await expect(page.getByText("No jobs are registered yet.")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Namespace" })).toHaveValue(
    namespace,
  );
  await page.getByRole("combobox", { name: "Namespace" }).click();
  await expect(page.getByRole("listbox").getByRole("option")).toHaveText([
    "default",
  ]);
  await page.keyboard.press("Escape");

  // Re-registration keeps advancing the durable version counter.
  await page.getByRole("link", { name: "Register the first job" }).click();
  await expect(page).toHaveURL(loom.origin + "/ui/register");
  await upload(page, "database.hcl", databaseJobspec);
  await fillCode(page, await openVariables(page), databaseVariables);
  await evaluateToReview(page);
  await expect(page.getByRole("heading", { name: "New job" })).toBeVisible();
  await page.getByRole("button", { name: "Register version" }).click();
  await expect(page).toHaveURL(
    loom.origin + `/ui/jobs/database/versions/3?namespace=${namespace}`,
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "database" }),
  ).toBeFocused();
  await expect(
    page.getByRole("status").filter({
      hasText: `Registered database v3 in namespace ${namespace}. No workloads were started. Default version is v3.`,
    }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Versions (1)" })).toBeVisible();
});
