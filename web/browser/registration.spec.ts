import AxeBuilder from "@axe-core/playwright";
import { parse, stringify } from "lossless-json";
import {
  expect,
  type APIRequestContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { test } from "./fixture";

function jobBody(id: string, namespace: string, declarations = "") {
  return `${declarations}job "${id}" {
  namespace = "${namespace}"
  task "app" { driver = "docker" }
}
`;
}

function normalJobspec(id: string, namespace: string) {
  return jobBody(id, namespace);
}

async function jobMetadata(
  request: APIRequestContext,
  origin: string,
  namespace: string,
  id: string,
) {
  const response = await request.get(
    origin +
      `/v1/jobs/${encodeURIComponent(id)}?namespace=${encodeURIComponent(namespace)}`,
  );
  expect(response.status()).toBe(200);
  return (await response.json()) as {
    job_id: string;
    namespace: string;
    default_version: number;
    version_count: number;
    modify_index: number;
  };
}

async function registerVersion(
  request: APIRequestContext,
  origin: string,
  namespace: string,
  id: string,
  options: {
    jobspec?: string;
    dependencies?: Array<{ job_id: string; version: number }>;
    label?: string;
    setDefault?: boolean;
  } = {},
) {
  const data: Record<string, unknown> = {
    jobspec: options.jobspec ?? normalJobspec(id, namespace),
  };
  if (options.dependencies) data.dependencies = options.dependencies;
  if (options.label !== undefined) data.label = options.label;
  if (options.setDefault) {
    const job = await jobMetadata(request, origin, namespace, id);
    data.set_default = true;
    data.modify_index = job.modify_index;
  }
  const response = await request.post(origin + "/v1/jobs", { data });
  expect(response.status()).toBe(201);
  return (await response.json()) as {
    job_id: string;
    namespace: string;
    version: number;
  };
}

async function makeDefault(
  request: APIRequestContext,
  origin: string,
  namespace: string,
  id: string,
  version: number,
) {
  const job = await jobMetadata(request, origin, namespace, id);
  const response = await request.put(
    origin +
      `/v1/jobs/${encodeURIComponent(id)}/default?namespace=${encodeURIComponent(namespace)}`,
    { data: { version, modify_index: job.modify_index } },
  );
  expect(response.status()).toBe(204);
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations).toEqual([]);
}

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

async function deferFileReads(page: Page, names: string[]) {
  await page.evaluate((deferredNames) => {
    const original = File.prototype.arrayBuffer;
    const pending = new Map<string, () => void>();
    (
      window as unknown as { __deferredFileReads?: Map<string, () => void> }
    ).__deferredFileReads = pending;
    File.prototype.arrayBuffer = function (this: File) {
      if (!deferredNames.includes(this.name)) return original.call(this);
      return new Promise<ArrayBuffer>((resolve, reject) => {
        pending.set(this.name, () => {
          original.call(this).then(resolve, reject);
        });
      });
    };
  }, names);
}

async function finishFileRead(page: Page, name: string) {
  await page.evaluate((fileName) => {
    const pending = (
      window as unknown as { __deferredFileReads?: Map<string, () => void> }
    ).__deferredFileReads;
    const finish = pending?.get(fileName);
    if (!finish) throw new Error(`No deferred read for ${fileName}`);
    pending?.delete(fileName);
    finish();
  }, name);
}

function editorLines(editor: Locator) {
  return editor.locator(".cm-line").allTextContents();
}

function expectedLines(text: string) {
  return text.split("\n");
}

async function openVariables(page: Page) {
  const toggle = page.getByRole("button", {
    name: /Variables \(optional JSON object\)/,
  });
  if ((await toggle.getAttribute("aria-expanded")) !== "true")
    await toggle.click();
  return page.getByRole("textbox", { name: "Variables JSON" });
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

async function addDependency(page: Page) {
  await page.getByRole("button", { name: "Add dependency" }).click();
}

async function selectDependencyJob(row: Locator, jobId: string) {
  const input = row.getByRole("combobox", { name: "Job" });
  await input.click();
  await row.page().getByRole("option", { name: jobId, exact: true }).click();
}

test("@focused registers an uploaded jobspec and navigates to the new version", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(404);

  const declarations =
    'variable "replicas" { type = number }\nvariable "ratio" { type = number }\n';
  const uploadedJobspec =
    "\uFEFF" + jobBody("catalog-api", "dev", declarations) + "";
  const jobspecWithCrlf = uploadedJobspec.replace(/\n/g, "\r\n");
  const variables =
    '{"replicas":9007199254740993123,"ratio":0.10000000000000001}';

  await page.goto(loom.origin + "/ui/register");
  await expect(
    page.getByRole("heading", { level: 1, name: "Register job" }),
  ).toBeFocused();
  await expect(page.getByRole("tab", { name: "Upload file" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.getByLabel("Upload jobspec file").setInputFiles({
    name: "catalog-api.hcl",
    mimeType: "text/plain",
    buffer: Buffer.from(jobspecWithCrlf, "utf8"),
  });
  await expect(page.getByLabel("Upload jobspec file")).toHaveAttribute(
    "tabindex",
    "-1",
  );
  await expect(page.getByText("catalog-api.hcl")).toBeVisible();
  const preview = page.getByRole("textbox", {
    name: "Uploaded jobspec preview",
  });
  await expect(preview).toContainText("catalog-api");
  await expect(preview).not.toHaveAttribute("contenteditable", "true");
  await expect(
    preview
      .locator("xpath=ancestor::div[contains(@class,'cm-editor')]")
      .locator(".cm-lineNumbers"),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Replace" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove" })).toBeVisible();

  const variablesEditor = await openVariables(page);
  await fillCode(page, variablesEditor, variables);
  await expect(variablesEditor.locator(".cm-line")).toHaveText([variables]);
  await expect(
    page.getByText(/Numeric values are preserved exactly/),
  ).toBeVisible();
  await expectNoAxeViolations(page);

  await evaluateToReview(page);
  await expect(page.getByRole("heading", { name: "New job" })).toBeVisible();
  await expect(page.getByText("dev / catalog-api")).toBeVisible();
  await expect(page.getByText("Region global")).toBeVisible();
  const defaultCheckbox = page.getByRole("checkbox", {
    name: "Make this version the default",
  });
  await expect(defaultCheckbox).toBeChecked();
  await expect(defaultCheckbox).toBeDisabled();
  const defaultInfo = page.getByRole("button", {
    name: "About the default version",
  });
  await defaultInfo.hover();
  await expect(page.getByRole("tooltip")).toContainText(
    "The first version of a job automatically becomes the default.",
  );
  await page.keyboard.press("Escape");
  await defaultInfo.focus();
  await expect(page.getByRole("tooltip")).toContainText(
    "The first version of a job automatically becomes the default.",
  );
  await expect(defaultInfo).toHaveAccessibleDescription(
    "The first version of a job automatically becomes the default.",
  );
  await page.keyboard.press("Escape");
  await expect(
    page.getByText("Registration does not start workloads."),
  ).toBeVisible();
  await page.getByLabel("Version label").fill("stable");

  await page.getByRole("button", { name: "Register version" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/1?namespace=dev",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  const successNotice = page.getByRole("status").filter({
    hasText:
      "Registered catalog-api v1 in namespace dev. No workloads were started. Default version is v1.",
  });
  await expect(successNotice).toBeVisible();
  await expectNoAxeViolations(page);
  await successNotice.getByRole("button", { name: /close/i }).click();
  await expect(successNotice).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  await expect(successNotice).toHaveCount(0);

  const sourceResponse = await request.get(
    loom.origin + "/v1/jobs/catalog-api/versions/1/source?namespace=dev",
  );
  expect(sourceResponse.status()).toBe(200);
  const source = parse(await sourceResponse.text()) as {
    jobspec: string;
    variables: unknown;
  };
  expect(source.jobspec).toBe(jobspecWithCrlf);
  expect(stringify(source.variables)).toBe(variables);
  const versionResponse = await request.get(
    loom.origin + "/v1/jobs/catalog-api/versions/1?namespace=dev",
  );
  const version = (await versionResponse.json()) as {
    label: string;
    is_default: boolean;
    dependencies: unknown[];
  };
  expect(version).toMatchObject({
    label: "stable",
    is_default: true,
    dependencies: [],
  });
});

test("@focused reports an unconfirmed default when post-registration metadata fails", async ({
  page,
  consoleGuard,
  loom,
}) => {
  consoleGuard.allowHttpError(404);
  consoleGuard.allowHttpError(500);

  let registered = false;
  let metadataFailures = 0;
  await page.route(/\/v1\/jobs\/catalog-api\?namespace=dev$/, async (route) => {
    if (registered && metadataFailures === 0) {
      metadataFailures += 1;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          code: "internal_error",
          message: "Metadata unavailable.",
        }),
      });
      return;
    }
    await route.continue();
  });
  await page.route("**/v1/jobs", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    registered = response.status() === 201;
    await route.fulfill({ response });
  });
  await page.goto(loom.origin + "/ui/register");
  await fillPaste(page, normalJobspec("catalog-api", "dev"));
  await evaluateToReview(page);
  await page.getByRole("button", { name: "Register version" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/1?namespace=dev",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  await expect(
    page.getByText(
      "Registered catalog-api v1 in namespace dev. No workloads were started. Could not confirm the current default; check version history.",
    ),
  ).toBeVisible();
  expect(metadataFailures).toBe(1);
});

test("@focused recovers when a replacement upload is rejected during evaluation", async ({
  page,
  consoleGuard,
  loom,
}) => {
  consoleGuard.allowHttpError(404);

  let attempts = 0;
  let startEvaluate!: () => void;
  const evaluateStarted = new Promise<void>((resolve) => {
    startEvaluate = resolve;
  });
  let releaseEvaluate!: () => void;
  const evaluateGate = new Promise<void>((resolve) => {
    releaseEvaluate = resolve;
  });
  await page.route("**/v1/jobs/evaluate", async (route) => {
    attempts += 1;
    if (attempts === 1) {
      startEvaluate();
      await evaluateGate;
      try {
        await route.continue();
      } catch {
        // The pending evaluation is aborted when the replacement is selected.
      }
      return;
    }
    await route.continue();
  });
  await page.goto(loom.origin + "/ui/register");
  await page.getByLabel("Upload jobspec file").setInputFiles({
    name: "catalog-api.hcl",
    mimeType: "text/plain",
    buffer: Buffer.from(normalJobspec("catalog-api", "dev"), "utf8"),
  });
  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  await evaluateStarted;
  expect(attempts).toBe(1);

  await page.getByLabel("Upload jobspec file").setInputFiles({
    name: "invalid.hcl",
    mimeType: "text/plain",
    buffer: Buffer.from([0xff, 0xfe]),
  });
  await expect(
    page.getByText(/That file is not valid UTF-8 text/),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Uploaded jobspec preview" }),
  ).toContainText("catalog-api");
  await expect(
    page.getByRole("button", { name: "Evaluate and continue" }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeEnabled();
  await expect(page.getByText("Reading the selected file…")).toHaveCount(0);
  releaseEvaluate();
  await expect(
    page.getByRole("region", { name: "Job definition" }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Review and register" }),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  await expect(
    page.getByRole("region", { name: "Review and register" }),
  ).toBeVisible();
  await expect(page.getByText("dev / catalog-api")).toBeVisible();
  expect(attempts).toBe(2);
});

test("@focused waits for the latest replacement upload before evaluating", async ({
  page,
  consoleGuard,
  loom,
}) => {
  consoleGuard.allowHttpError(404, 2);

  let evaluations = 0;
  page.on("request", (sent) => {
    if (new URL(sent.url()).pathname === "/v1/jobs/evaluate") evaluations += 1;
  });
  await page.goto(loom.origin + "/ui/register");
  await page.getByLabel("Upload jobspec file").setInputFiles({
    name: "first.hcl",
    mimeType: "text/plain",
    buffer: Buffer.from(normalJobspec("first-job", "dev"), "utf8"),
  });
  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  await expect(page.getByText("dev / first-job")).toBeVisible();
  await page.getByRole("button", { name: "Back to edit" }).click();
  await expect(
    page.getByRole("region", { name: "Job definition" }),
  ).toBeVisible();
  expect(evaluations).toBe(1);

  await deferFileReads(page, ["slow.hcl", "newer.hcl"]);
  await page.getByLabel("Upload jobspec file").setInputFiles({
    name: "slow.hcl",
    mimeType: "text/plain",
    buffer: Buffer.from(normalJobspec("slow-job", "dev"), "utf8"),
  });
  await expect(page.getByText("Reading the selected file…")).toBeVisible();
  await page.getByLabel("Upload jobspec file").setInputFiles({
    name: "newer.hcl",
    mimeType: "text/plain",
    buffer: Buffer.from(normalJobspec("newer-job", "dev"), "utf8"),
  });
  const definitionForm = page
    .getByRole("region", { name: "Job definition" })
    .locator("form");
  await definitionForm.evaluate((element) => {
    (element as HTMLFormElement).requestSubmit();
  });
  await page.waitForTimeout(50);
  await expect(
    page.getByRole("region", { name: "Review and register" }),
  ).toHaveCount(0);
  expect(evaluations).toBe(1);
  await expect(
    page.getByRole("button", { name: "Evaluate and continue" }),
  ).toBeDisabled();

  await finishFileRead(page, "newer.hcl");
  await expect(
    page.getByRole("textbox", { name: "Uploaded jobspec preview" }),
  ).toContainText("newer-job");
  await expect(page.getByText("Reading the selected file…")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Evaluate and continue" }),
  ).toBeEnabled();
  await finishFileRead(page, "slow.hcl");
  await page.waitForTimeout(100);
  await expect(
    page.getByRole("textbox", { name: "Uploaded jobspec preview" }),
  ).toContainText("newer-job");
  await expect(page.getByText("Reading the selected file…")).toHaveCount(0);

  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  await expect(page.getByText("dev / newer-job")).toBeVisible();
  expect(evaluations).toBe(2);
});

test("@focused retries job lookup and allows a standalone registration when dependency choices fail", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(500, 2);
  consoleGuard.allowHttpError(404);

  let jobLookups = 0;
  let candidateLookups = 0;
  await page.route(/\/v1\/jobs\/catalog-api\?namespace=dev$/, async (route) => {
    jobLookups += 1;
    if (jobLookups === 1) {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          code: "internal_error",
          message: "Job lookup failed.",
        }),
      });
    } else await route.continue();
  });
  await page.route(/\/v1\/jobs\?namespace=dev$/, async (route) => {
    candidateLookups += 1;
    if (candidateLookups === 1) {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          code: "internal_error",
          message: "Choices failed.",
        }),
      });
    } else await route.continue();
  });

  await page.goto(loom.origin + "/ui/register");
  await fillPaste(page, normalJobspec("catalog-api", "dev"));
  await evaluateToReview(page);
  await expect(
    page.getByRole("heading", { name: "Job lookup unavailable" }),
  ).toBeVisible();
  const jobAlert = page.getByRole("alert").filter({
    hasText: /Could not load job details\. Job lookup failed\./,
  });
  await expect(jobAlert).toBeFocused();
  const defaultCheckbox = page.getByRole("checkbox", {
    name: "Make this version the default",
  });
  await expect(defaultCheckbox).not.toBeChecked();
  await expect(defaultCheckbox).toBeDisabled();
  await page.getByRole("button", { name: "About the default version" }).hover();
  await expect(page.getByRole("tooltip")).toContainText(
    "The default choice is unavailable until job details load.",
  );
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Register version" }),
  ).toBeDisabled();
  const choicesAlert = page.getByRole("alert").filter({
    hasText: /Could not load prerequisite jobs\. Choices failed\./,
  });
  await expect(choicesAlert).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add dependency" }),
  ).toBeDisabled();
  await expectNoAxeViolations(page);

  await page.getByRole("button", { name: "Retry job details" }).click();
  await expect(page.getByRole("heading", { name: "New job" })).toBeVisible();
  await expect(defaultCheckbox).toBeChecked();
  await expect(defaultCheckbox).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Register version" }),
  ).toBeEnabled();
  await expect(choicesAlert).toBeVisible();
  expect(jobLookups).toBe(2);

  await page.getByRole("button", { name: "Register version" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/1?namespace=dev",
  );
  const job = await jobMetadata(request, loom.origin, "dev", "catalog-api");
  expect(job).toMatchObject({ default_version: 1, version_count: 1 });
});

test("@focused reuses an unchanged evaluation and clears pins only when the target changes", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(404, 2);

  await registerVersion(request, loom.origin, "dev", "postgres");
  const jobspec =
    'variable "environment" { type = string }\n' +
    'job "catalog-api" {\n' +
    "  namespace = var.environment\n" +
    '  type = "service"\n' +
    '  task "app" { driver = "docker" }\n' +
    "}\n";
  let evaluations = 0;
  page.on("request", (sent) => {
    if (new URL(sent.url()).pathname === "/v1/jobs/evaluate") evaluations += 1;
  });

  await page.goto(loom.origin + "/ui/register");
  await fillPaste(page, jobspec);
  const variables = await openVariables(page);
  await fillCode(page, variables, '{"environment":"dev"}');
  await evaluateToReview(page);
  await expect(page.getByRole("heading", { name: "New job" })).toBeVisible();
  await expect(page.getByText("dev / catalog-api")).toBeVisible();
  await page.getByLabel("Version label").fill("keep");
  await addDependency(page);
  const row = await dependencyRow(page, 1);
  await selectDependencyJob(row, "postgres");
  await expect(row.getByText("v1 (Default)")).toBeVisible();
  expect(evaluations).toBe(1);

  await page.getByRole("button", { name: "Back to edit" }).click();
  await expect(
    page.getByRole("region", { name: "Job definition" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  await expect(
    page.getByRole("region", { name: "Review and register" }),
  ).toBeVisible();
  expect(evaluations).toBe(1);
  await expect(page.getByLabel("Version label")).toHaveValue("keep");
  await expect(
    (await dependencyRow(page, 1)).getByText("v1 (Default)"),
  ).toBeVisible();

  await page.getByRole("button", { name: "Back to edit" }).click();
  await fillCode(page, variables, '{"environment":"production"}');
  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  await expect(page.getByText("production / catalog-api")).toBeVisible();
  await expect(
    page.getByText(
      "Prerequisites were cleared because the evaluated namespace, job ID or region changed.",
    ),
  ).toBeVisible();
  await expect(page.getByLabel("Version label")).toHaveValue("keep");
  await expect(page.getByRole("group", { name: "Dependency 1" })).toHaveCount(
    0,
  );
  await expect(page.getByText(/No other jobs are registered/)).toBeVisible();
  expect(evaluations).toBe(2);
});

test("@focused registers a dependent subsequent version with exact pins", async ({
  page,
  loom,
  request,
}) => {
  await registerVersion(request, loom.origin, "dev", "postgres");
  await registerVersion(request, loom.origin, "dev", "postgres");
  await makeDefault(request, loom.origin, "dev", "postgres", 2);
  await registerVersion(request, loom.origin, "dev", "catalog-api");

  const uploadedJobspec = normalJobspec("uploaded-job", "dev");
  const pastedJobspec = normalJobspec("catalog-api", "dev");
  await page.goto(loom.origin + "/ui/register");
  await fillPaste(page, pastedJobspec);
  await page.getByRole("tab", { name: "Upload file" }).click();
  await page.getByLabel("Upload jobspec file").setInputFiles({
    name: "uploaded-job.hcl",
    mimeType: "text/plain",
    buffer: Buffer.from(uploadedJobspec, "utf8"),
  });
  await expect(
    page.getByRole("textbox", { name: "Uploaded jobspec preview" }),
  ).toContainText("uploaded-job");
  await page.getByRole("tab", { name: "Paste HCL" }).click();
  expect(
    await editorLines(page.getByRole("textbox", { name: "HCL jobspec" })),
  ).toEqual(expectedLines(pastedJobspec));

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
  await page.getByRole("button", { name: "About the default version" }).hover();
  await expect(page.getByRole("tooltip")).toContainText(
    "Later registrations preserve the current default unless you choose to make this version the default.",
  );
  await page.keyboard.press("Escape");

  await addDependency(page);
  const first = await dependencyRow(page, 1);
  await page.getByRole("button", { name: "Register version" }).click();
  await expect(first).toBeFocused();
  await expect(
    first.getByText(
      "Choose a job and an exact version, or remove this dependency.",
    ),
  ).toBeVisible();
  await selectDependencyJob(first, "postgres");
  await expect(first.getByText("v2 (Default)")).toBeVisible();
  await addDependency(page);
  const second = await dependencyRow(page, 2);
  await second.getByRole("combobox", { name: "Job" }).click();
  const postgresOption = page.getByRole("option", { name: /postgres/ });
  await expect(postgresOption).toContainText("Already added");
  await expect(postgresOption).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  await second.getByRole("button", { name: "Remove" }).click();

  await page.getByLabel("Version label").fill("stable");
  await page.getByRole("button", { name: "Register version" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/2?namespace=dev",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  const successNotice = page.getByRole("status").filter({
    hasText:
      "Registered catalog-api v2 in namespace dev. No workloads were started. Default version is v1.",
  });
  await expect(successNotice).toBeVisible();
  await page
    .getByRole("region", { name: "Version history" })
    .getByRole("link", { name: /v1/ })
    .click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/1?namespace=dev",
  );
  await expect(successNotice).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/2?namespace=dev",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  await expect(successNotice).toHaveCount(0);
  await expectNoAxeViolations(page);

  const job = await jobMetadata(request, loom.origin, "dev", "catalog-api");
  expect(job.default_version).toBe(1);
  expect(job.version_count).toBe(2);
  const detailResponse = await request.get(
    loom.origin + "/v1/jobs/catalog-api/versions/2?namespace=dev",
  );
  expect(await detailResponse.json()).toMatchObject({
    label: "stable",
    is_default: false,
    dependencies: [{ job_id: "postgres", version: 2 }],
  });
  const jobsResponse = await request.get(
    loom.origin + "/v1/jobs?namespace=dev",
  );
  const ids = ((await jobsResponse.json()) as Array<{ job_id: string }>).map(
    (item) => item.job_id,
  );
  expect(ids).not.toContain("uploaded-job");
});

test("@focused selects the fresh default when candidate metadata is stale", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(404);
  await registerVersion(request, loom.origin, "dev", "postgres");
  await registerVersion(request, loom.origin, "dev", "postgres");
  await makeDefault(request, loom.origin, "dev", "postgres", 2);

  await page.route(/\/v1\/jobs\?namespace=dev$/, async (route) => {
    const response = await route.fetch();
    const jobs = (await response.json()) as Array<Record<string, unknown>>;
    await route.fulfill({
      status: response.status(),
      contentType: "application/json",
      body: JSON.stringify(
        jobs.map((job) =>
          job.job_id === "postgres" ? { ...job, default_version: 1 } : job,
        ),
      ),
    });
  });

  await page.goto(loom.origin + "/ui/register");
  await fillPaste(page, normalJobspec("newapp", "dev"));
  await evaluateToReview(page);
  await addDependency(page);
  const row = await dependencyRow(page, 1);
  await selectDependencyJob(row, "postgres");

  await expect(row.getByRole("combobox", { name: "Version" })).toContainText(
    "v2 (Default)",
  );
  await page.getByRole("button", { name: "Register version" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/newapp/versions/1?namespace=dev",
  );
  const detailResponse = await request.get(
    loom.origin + "/v1/jobs/newapp/versions/1?namespace=dev",
  );
  expect(await detailResponse.json()).toMatchObject({
    dependencies: [{ job_id: "postgres", version: 2 }],
  });
});

test("@focused reloads auto-selected dependency metadata after re-evaluating the same target", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(404, 2);
  await registerVersion(request, loom.origin, "dev", "postgres");

  await page.goto(loom.origin + "/ui/register");
  await fillPaste(page, normalJobspec("newapp", "dev"));
  await evaluateToReview(page);
  await addDependency(page);
  const row = await dependencyRow(page, 1);
  await selectDependencyJob(row, "postgres");
  await expect(row.getByText("v1 (Default)")).toBeVisible();

  await registerVersion(request, loom.origin, "dev", "postgres");
  await makeDefault(request, loom.origin, "dev", "postgres", 2);

  await page.getByRole("button", { name: "Back to edit" }).click();
  await expect(
    page.getByRole("region", { name: "Job definition" }),
  ).toBeVisible();
  await fillCode(
    page,
    page.getByRole("textbox", { name: "HCL jobspec" }),
    normalJobspec("newapp", "dev") + "\n",
  );
  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  await expect(
    page.getByRole("region", { name: "Review and register" }),
  ).toBeVisible();
  await expect(row.getByText("v2 (Default)")).toBeVisible();
  await page.getByRole("button", { name: "Register version" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/newapp/versions/1?namespace=dev",
  );
  const detailResponse = await request.get(
    loom.origin + "/v1/jobs/newapp/versions/1?namespace=dev",
  );
  expect(await detailResponse.json()).toMatchObject({
    dependencies: [{ job_id: "postgres", version: 2 }],
  });
});

test("@focused refreshes a stale modification index and requires fresh promotion review", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(409);

  await registerVersion(request, loom.origin, "dev", "catalog-api");
  await page.goto(loom.origin + "/ui/register");
  await fillPaste(page, normalJobspec("catalog-api", "dev"));
  await evaluateToReview(page);
  const defaultCheckbox = page.getByRole("checkbox", {
    name: "Make this version the default",
  });
  await expect(defaultCheckbox).not.toBeChecked();
  await expect(defaultCheckbox).toBeEnabled();
  await defaultCheckbox.check();

  await registerVersion(request, loom.origin, "dev", "catalog-api", {
    setDefault: true,
    label: "concurrent",
  });
  await page.getByRole("button", { name: "Register version" }).click();
  const stale = page.getByRole("alert").filter({
    hasText: /default changed from v1 to v2/,
  });
  await expect(stale).toBeVisible();
  await expect(stale).toContainText(
    "Promotion was cleared; review the details and choose again.",
  );
  await expect(stale).toBeFocused();
  await expect(defaultCheckbox).not.toBeChecked();
  await expect(defaultCheckbox).toBeEnabled();
  await expect(page.getByText(/Current default is v2\./)).toBeVisible();

  await defaultCheckbox.check();
  await page.getByRole("button", { name: "Register version" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/3?namespace=dev",
  );
  await expect(page.getByText(/Default version is v3\./)).toBeVisible();
  const job = await jobMetadata(request, loom.origin, "dev", "catalog-api");
  expect(job).toMatchObject({ default_version: 3, version_count: 3 });
});

test("@focused explains dependency conflicts and lets the developer change pins", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(404);
  consoleGuard.allowHttpError(409);

  await registerVersion(request, loom.origin, "dev", "postgres");
  await registerVersion(request, loom.origin, "dev", "postgres");
  await makeDefault(request, loom.origin, "dev", "postgres", 2);
  await registerVersion(request, loom.origin, "dev", "api", {
    dependencies: [{ job_id: "postgres", version: 1 }],
  });

  await page.goto(loom.origin + "/ui/register");
  await fillPaste(page, normalJobspec("worker", "dev"));
  await evaluateToReview(page);
  await addDependency(page);
  const apiRow = await dependencyRow(page, 1);
  await selectDependencyJob(apiRow, "api");
  await expect(apiRow.getByText("v1 (Default)")).toBeVisible();
  await addDependency(page);
  const postgresRow = await dependencyRow(page, 2);
  await selectDependencyJob(postgresRow, "postgres");
  await expect(postgresRow.getByText("v2 (Default)")).toBeVisible();

  await page.getByRole("button", { name: "Register version" }).click();
  const conflict = page
    .getByRole("alert")
    .filter({ hasText: /graph requires versions 1 and 2 of job "postgres"/ });
  await expect(conflict).toBeVisible();
  await expect(conflict).toBeFocused();
  await expect(conflict.getByRole("link")).toHaveCount(0);
  await expect(apiRow).toBeVisible();
  await expect(postgresRow.getByText("v2 (Default)")).toBeVisible();

  await postgresRow.getByRole("combobox", { name: "Version" }).click();
  await page.getByRole("option", { name: "v1" }).click();
  await expect(conflict).toHaveCount(0);
  await page.getByRole("button", { name: "Register version" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/worker/versions/1?namespace=dev",
  );
  const detailResponse = await request.get(
    loom.origin + "/v1/jobs/worker/versions/1?namespace=dev",
  );
  expect(await detailResponse.json()).toMatchObject({
    dependencies: [
      { job_id: "api", version: 1 },
      { job_id: "postgres", version: 1 },
    ],
  });
});

test("@focused refreshes and exposes a missing prerequisite until it is removed", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(404);
  consoleGuard.allowHttpError(409);

  await registerVersion(request, loom.origin, "dev", "postgres");
  await page.goto(loom.origin + "/ui/register");
  await fillPaste(page, normalJobspec("newapp", "dev"));
  await evaluateToReview(page);
  await addDependency(page);
  const row = await dependencyRow(page, 1);
  await selectDependencyJob(row, "postgres");
  await expect(row.getByText("v1 (Default)")).toBeVisible();

  const postgres = await jobMetadata(request, loom.origin, "dev", "postgres");
  const removed = await request.delete(
    loom.origin +
      `/v1/jobs/postgres?namespace=dev&modify_index=${postgres.modify_index}`,
  );
  expect(removed.status()).toBe(204);

  await page.getByRole("button", { name: "Register version" }).click();
  const notice = page.getByRole("alert").filter({
    hasText: /A required job version is missing\./,
  });
  await expect(notice).toBeVisible();
  await expect(
    row.getByText(
      "Prerequisite job “postgres” is no longer registered. Choose another job or remove this dependency.",
    ),
  ).toBeVisible();
  await expect(row.getByRole("combobox", { name: "Job" })).toHaveValue(
    "postgres",
  );
  await expect(row.getByText(/v1 \(Unavailable\)/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Register version" }),
  ).toBeEnabled();

  await row.getByRole("button", { name: "Remove" }).click();
  await page.getByRole("button", { name: "Register version" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/newapp/versions/1?namespace=dev",
  );
  const detailResponse = await request.get(
    loom.origin + "/v1/jobs/newapp/versions/1?namespace=dev",
  );
  expect(await detailResponse.json()).toMatchObject({ dependencies: [] });
});

test("@focused ignores stale prerequisite versions after switching jobs", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(404);

  await registerVersion(request, loom.origin, "dev", "postgres");
  await registerVersion(request, loom.origin, "dev", "postgres");
  await registerVersion(request, loom.origin, "dev", "worker");
  let startVersionResponse!: () => void;
  const versionResponseStarted = new Promise<void>((resolve) => {
    startVersionResponse = resolve;
  });
  let releaseVersionResponse!: () => void;
  const versionResponseGate = new Promise<void>((resolve) => {
    releaseVersionResponse = resolve;
  });
  let versionRequests = 0;
  await page.route(
    /\/v1\/jobs\/postgres\/versions\?namespace=dev$/,
    async (route) => {
      versionRequests += 1;
      const response = await route.fetch();
      startVersionResponse();
      await versionResponseGate;
      try {
        await route.fulfill({ response });
      } catch {
        // The browser aborts the stale row request when the job changes.
      }
      return;
    },
  );

  await page.goto(loom.origin + "/ui/register");
  await fillPaste(page, normalJobspec("newapp", "dev"));
  await evaluateToReview(page);
  await addDependency(page);
  const row = await dependencyRow(page, 1);
  await selectDependencyJob(row, "postgres");
  await versionResponseStarted;

  await selectDependencyJob(row, "worker");
  await expect(row.getByRole("combobox", { name: "Job" })).toHaveValue(
    "worker",
  );
  await expect(row.getByText("v1 (Default)")).toBeVisible();

  releaseVersionResponse();
  await page.waitForTimeout(200);
  await expect(row.getByRole("combobox", { name: "Job" })).toHaveValue(
    "worker",
  );
  await expect(row.getByText(/v2/)).toHaveCount(0);
  await expect(row.getByText("v1 (Default)")).toBeVisible();
  expect(versionRequests).toBe(1);
});

test("@focused blocks submission while prerequisite refresh has failed", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(404);
  consoleGuard.allowHttpError(409);
  consoleGuard.allowHttpError(500);

  await registerVersion(request, loom.origin, "dev", "postgres");
  await page.goto(loom.origin + "/ui/register");
  await fillPaste(page, normalJobspec("newapp", "dev"));
  await evaluateToReview(page);
  await addDependency(page);
  const row = await dependencyRow(page, 1);
  await selectDependencyJob(row, "postgres");
  await expect(row.getByText("v1 (Default)")).toBeVisible();

  const postgres = await jobMetadata(request, loom.origin, "dev", "postgres");
  const removed = await request.delete(
    loom.origin +
      `/v1/jobs/postgres?namespace=dev&modify_index=${postgres.modify_index}`,
  );
  expect(removed.status()).toBe(204);

  let registerRequests = 0;
  page.on("request", (sent) => {
    const url = new URL(sent.url());
    if (sent.method() === "POST" && url.pathname === "/v1/jobs")
      registerRequests += 1;
  });
  let refreshRequests = 0;
  await page.route(/\/v1\/jobs\?namespace=dev$/, async (route) => {
    refreshRequests += 1;
    if (refreshRequests === 1) {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          code: "internal_error",
          message: "Prerequisite lookup failed.",
        }),
      });
      return;
    }
    await route.continue();
  });

  await page.getByRole("button", { name: "Register version" }).click();
  const notice = page.getByRole("alert").filter({
    hasText: /A required job version is missing\./,
  });
  await expect(notice).toBeVisible();
  const refreshAlert = page.getByRole("alert").filter({
    hasText:
      /Could not refresh prerequisite choices\. Prerequisite lookup failed\./,
  });
  await expect(refreshAlert).toBeVisible();
  await expect(notice).toBeFocused();
  await expect(row.getByText(/no longer registered/)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Register version" }),
  ).toBeDisabled();
  expect(registerRequests).toBe(1);

  const reviewForm = page
    .getByRole("region", { name: "Review and register" })
    .locator("form");
  await reviewForm.evaluate((element) => {
    (element as HTMLFormElement).requestSubmit();
  });
  await page.waitForTimeout(150);
  expect(registerRequests).toBe(1);

  await page.getByRole("button", { name: "Retry prerequisites" }).click();
  await expect(refreshAlert).toHaveCount(0);
  await expect(
    row.getByText(
      "Prerequisite job “postgres” is no longer registered. Choose another job or remove this dependency.",
    ),
  ).toBeVisible();
  await expect(row.getByText(/v1 \(Unavailable\)/)).toBeVisible();
  expect(refreshRequests).toBe(2);
  await expect(
    page.getByRole("button", { name: "Register version" }),
  ).toBeEnabled();

  await page.getByRole("button", { name: "Register version" }).click();
  await expect(row).toBeFocused();
  expect(registerRequests).toBe(1);
});

test("@focused preserves failed prerequisite refresh when a row version retry is aborted", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(404);
  consoleGuard.allowHttpError(409);
  consoleGuard.allowHttpError(500, 2);

  await registerVersion(request, loom.origin, "dev", "postgres");
  await registerVersion(request, loom.origin, "dev", "worker");
  await page.goto(loom.origin + "/ui/register");
  await fillPaste(page, normalJobspec("newapp", "dev"));
  await evaluateToReview(page);
  await addDependency(page);
  const row = await dependencyRow(page, 1);
  await selectDependencyJob(row, "postgres");
  await expect(row.getByText("v1 (Default)")).toBeVisible();

  const postgres = await jobMetadata(request, loom.origin, "dev", "postgres");
  const removed = await request.delete(
    loom.origin +
      `/v1/jobs/postgres?namespace=dev&modify_index=${postgres.modify_index}`,
  );
  expect(removed.status()).toBe(204);

  let refreshRequests = 0;
  await page.route(/\/v1\/jobs\?namespace=dev$/, async (route) => {
    refreshRequests += 1;
    if (refreshRequests <= 2) {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          code: "internal_error",
          message: "Prerequisite lookup failed.",
        }),
      });
      return;
    }
    await route.continue();
  });

  let startWorkerVersionRequest!: () => void;
  const workerVersionRequestStarted = new Promise<void>((resolve) => {
    startWorkerVersionRequest = resolve;
  });
  let releaseWorkerVersionRequest!: () => void;
  const workerVersionRequestGate = new Promise<void>((resolve) => {
    releaseWorkerVersionRequest = resolve;
  });
  let workerVersionRequests = 0;
  await page.route(
    /\/v1\/jobs\/worker\/versions\?namespace=dev$/,
    async (route) => {
      workerVersionRequests += 1;
      if (workerVersionRequests === 1) {
        const response = await route.fetch();
        startWorkerVersionRequest();
        await workerVersionRequestGate;
        try {
          await route.fulfill({ response });
        } catch {
          // The browser aborts the stale row request when refresh starts.
        }
        return;
      }
      await route.continue();
    },
  );

  await page.getByRole("button", { name: "Register version" }).click();
  const refreshAlert = page.getByRole("alert").filter({
    hasText:
      /Could not refresh prerequisite choices\. Prerequisite lookup failed\./,
  });
  await expect(refreshAlert).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Register version" }),
  ).toBeDisabled();

  await selectDependencyJob(row, "worker");
  await workerVersionRequestStarted;
  await expect(row.getByText("Loading versions for “worker”…")).toBeVisible();
  await expect(refreshAlert).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Register version" }),
  ).toBeDisabled();

  await page.getByRole("button", { name: "Retry prerequisites" }).click();
  const rowError = row.getByText(
    "Could not load versions for “worker”. Prerequisite lookup failed.",
  );
  await expect(rowError).toBeVisible();
  await expect(row.getByText("Loading versions for “worker”…")).toHaveCount(0);
  expect(refreshRequests).toBe(2);

  releaseWorkerVersionRequest();
  await page.waitForTimeout(100);
  await expect(rowError).toBeVisible();
  await expect(row.getByText("v1 (Default)")).toHaveCount(0);
  expect(workerVersionRequests).toBe(1);

  await row.getByRole("button", { name: "Retry versions" }).click();
  await expect(row.getByText("v1 (Default)")).toBeVisible();
  await expect(refreshAlert).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Register version" }),
  ).toBeDisabled();

  await page.getByRole("button", { name: "Retry prerequisites" }).click();
  await expect(refreshAlert).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Register version" }),
  ).toBeEnabled();
  expect(refreshRequests).toBe(3);

  await page.getByRole("button", { name: "Register version" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/newapp/versions/1?namespace=dev",
  );
  const detailResponse = await request.get(
    loom.origin + "/v1/jobs/newapp/versions/1?namespace=dev",
  );
  expect(await detailResponse.json()).toMatchObject({
    dependencies: [{ job_id: "worker", version: 1 }],
  });
});

test("@focused blocks registration while a dependency version load is pending or failed", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(404);
  consoleGuard.allowHttpError(500);

  await registerVersion(request, loom.origin, "dev", "postgres");
  let startRowRequest!: () => void;
  const rowRequestStarted = new Promise<void>((resolve) => {
    startRowRequest = resolve;
  });
  let releaseRowRequest!: () => void;
  const rowRequestGate = new Promise<void>((resolve) => {
    releaseRowRequest = resolve;
  });
  let versionRequests = 0;
  await page.route(
    /\/v1\/jobs\/postgres\/versions\?namespace=dev$/,
    async (route) => {
      versionRequests += 1;
      if (versionRequests === 1) {
        startRowRequest();
        await rowRequestGate;
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            code: "internal_error",
            message: "Versions lookup failed.",
          }),
        });
        return;
      }
      await route.continue();
    },
  );
  await page.route(/\/v1\/jobs\?namespace=dev$/, async (route) => {
    const response = await route.fetch();
    const jobs = (await response.json()) as Array<Record<string, unknown>>;
    await route.fulfill({
      status: response.status(),
      contentType: "application/json",
      body: JSON.stringify(
        jobs.map((job) =>
          job.job_id === "postgres" ? { ...job, default_version: null } : job,
        ),
      ),
    });
  });
  let registerRequests = 0;
  page.on("request", (sent) => {
    const url = new URL(sent.url());
    if (sent.method() === "POST" && url.pathname === "/v1/jobs")
      registerRequests += 1;
  });

  await page.goto(loom.origin + "/ui/register");
  await fillPaste(page, normalJobspec("newapp", "dev"));
  await evaluateToReview(page);
  await addDependency(page);
  const row = await dependencyRow(page, 1);
  await selectDependencyJob(row, "postgres");
  await rowRequestStarted;
  await expect(row.getByText("Loading versions for “postgres”…")).toBeVisible();

  await page.getByRole("button", { name: "Register version" }).click();
  await expect(row).toBeFocused();
  await expect(
    page.getByText(
      "Complete the job and version for dependency 1, or remove that row.",
    ),
  ).toBeVisible();
  await expect(
    row.getByText(
      "Wait for the versions for “postgres” to load, or remove this dependency.",
    ),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Choose a job and an exact version, or remove this dependency.",
    ),
  ).toHaveCount(0);
  expect(registerRequests).toBe(0);

  releaseRowRequest();
  const rowError = row.getByText(
    "Could not load versions for “postgres”. Versions lookup failed.",
  );
  await expect(rowError).toBeVisible();
  await expect(
    row.getByText(
      "Wait for the versions for “postgres” to load, or remove this dependency.",
    ),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "Register version" }).click();
  await expect(row).toBeFocused();
  await expect(
    row.getByText(
      "Retry loading versions for “postgres”, or remove this dependency.",
    ),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Choose a job and an exact version, or remove this dependency.",
    ),
  ).toHaveCount(0);
  expect(registerRequests).toBe(0);

  await row.getByRole("button", { name: "Retry versions" }).click();
  await expect(row.getByText("v1 (Default)")).toBeVisible();
  await expect(
    row.getByText(
      "Retry loading versions for “postgres”, or remove this dependency.",
    ),
  ).toHaveCount(0);
  await expect(
    page.getByText(
      "Complete the job and version for dependency 1, or remove that row.",
    ),
  ).toHaveCount(0);
  expect(versionRequests).toBe(2);

  await page.getByRole("button", { name: "Register version" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/newapp/versions/1?namespace=dev",
  );
  expect(registerRequests).toBe(1);
  const detailResponse = await request.get(
    loom.origin + "/v1/jobs/newapp/versions/1?namespace=dev",
  );
  expect(await detailResponse.json()).toMatchObject({
    dependencies: [{ job_id: "postgres", version: 1 }],
  });
});

test("@focused explains invalid inputs and preserves both drafts", async ({
  page,
  consoleGuard,
  loom,
}) => {
  consoleGuard.allowHttpError(400);
  consoleGuard.allowHttpError(404);

  const evaluateRequests: string[] = [];
  page.on("request", (sent) => {
    if (sent.url() === loom.origin + "/v1/jobs/evaluate")
      evaluateRequests.push(sent.url());
  });
  await page.goto(loom.origin + "/ui/register");
  const hcl = await fillPaste(page, 'job "broken" {');
  const variables = await openVariables(page);
  const localVariables = '{"e\u0301":"sentinel","x":}';
  await fillCode(page, variables, localVariables);
  await expect(page.getByText(/Variables must be valid JSON\./)).toBeVisible();
  const variablesLint = variables
    .locator("xpath=ancestor::div[contains(@class,'cm-editor')]")
    .locator(".cm-lintRange-error");
  await expect(variablesLint).toHaveText("}");

  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  const summary = page.getByRole("alert").first();
  await expect(summary).toBeFocused();
  await expect(summary).toContainText("Variables must be valid JSON.");
  await expect(summary).not.toContainText("sentinel");
  expect(evaluateRequests).toHaveLength(0);
  await expect(hcl).toContainText('job "broken" {');
  await expect(variables).toContainText(localVariables);

  await fillCode(page, variables, "{}");
  await expect(page.getByText(/Variables must be valid JSON\./)).toHaveCount(0);
  await expect(variablesLint).toHaveCount(0);
  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  const serverSummary = page.getByRole("alert").first();
  await expect(serverSummary).toBeFocused();
  await expect(serverSummary).toContainText(/invalid|HCL|line/i);
  await expect(serverSummary).not.toContainText("sentinel");
  expect(evaluateRequests).toHaveLength(1);
  await expect(hcl).toContainText('job "broken" {');
  const hclLint = hcl
    .locator("xpath=ancestor::div[contains(@class,'cm-editor')]")
    .locator(".cm-lintRange-error");
  await expect(hclLint).toHaveText("{");

  await fillCode(page, hcl, normalJobspec("catalog-api", "dev"));
  await evaluateToReview(page);
  await expect(page.getByRole("heading", { name: "New job" })).toBeVisible();
});

test("@focused locates server variables diagnostics in the editor", async ({
  page,
  consoleGuard,
  loom,
}) => {
  consoleGuard.allowHttpError(400);

  const jobspec =
    'variable "environment" {\n' +
    "  type = string\n" +
    "  validation {\n" +
    '    condition = var.environment == "dev"\n' +
    '    error_message = "Use dev."\n' +
    "  }\n" +
    "}\n" +
    'job "catalog-api" {\n' +
    "  namespace = var.environment\n" +
    '  task "app" { driver = "docker" }\n' +
    "}\n";
  await page.goto(loom.origin + "/ui/register");
  const hcl = await fillPaste(page, jobspec);
  const variables = await openVariables(page);
  await fillCode(page, variables, '{"environment":"production"}');
  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  const summary = page.getByRole("alert").first();
  await expect(summary).toBeFocused();
  await expect(summary).toContainText("Variables at line 1, column 16.");
  await expect(variables).toContainText('{"environment":"production"}');
  await expect(hcl).toContainText("var.environment");
  const variablesLint = variables
    .locator("xpath=ancestor::div[contains(@class,'cm-editor')]")
    .locator(".cm-lintRange-error");
  await expect(variablesLint).toHaveText('"');
});

test("@focused expands Variables for a local non-object error", async ({
  page,
  loom,
}) => {
  let evaluateRequests = 0;
  page.on("request", (sent) => {
    if (new URL(sent.url()).pathname === "/v1/jobs/evaluate")
      evaluateRequests += 1;
  });
  await page.goto(loom.origin + "/ui/register");
  await fillPaste(page, normalJobspec("catalog-api", "dev"));
  const variables = await openVariables(page);
  await fillCode(page, variables, "[]");
  const toggle = page.getByRole("button", {
    name: /Variables \(optional JSON object\)/,
  });
  await toggle.click();
  await expect(
    page.getByRole("textbox", { name: "Variables JSON" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  const summary = page.getByRole("alert").first();
  await expect(summary).toBeFocused();
  await expect(summary).toContainText("Variables must be a JSON object.");
  await expect(summary).toContainText("The error is in Variables.");
  const reopened = page.getByRole("textbox", { name: "Variables JSON" });
  await expect(reopened).toBeVisible();
  await expect(reopened).toHaveAttribute("aria-invalid", "true");
  await expect(
    page.getByText("Variables must be a JSON object.").last(),
  ).toBeVisible();
  expect(evaluateRequests).toBe(0);
});

test("@focused recovers from target mismatch and invalid dependency declarations", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(404, 2);
  consoleGuard.allowHttpError(409);
  consoleGuard.allowHttpError(400);

  await registerVersion(request, loom.origin, "dev", "postgres");
  let attempts = 0;
  await page.route("**/v1/jobs", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    attempts += 1;
    if (attempts === 1) {
      await route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          code: "target_mismatch",
          message:
            "The evaluated target changed. Evaluate the inputs again before registering.",
        }),
      });
      return;
    }
    if (attempts === 2) {
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({
          code: "invalid_dependencies",
          message: "Check for duplicate pins and dependency cycles.",
        }),
      });
      return;
    }
    await route.continue();
  });

  await page.goto(loom.origin + "/ui/register");
  await fillPaste(page, normalJobspec("catalog-api", "dev"));
  await evaluateToReview(page);
  await page.getByLabel("Version label").fill("keep");
  await addDependency(page);
  const row = await dependencyRow(page, 1);
  await selectDependencyJob(row, "postgres");
  await expect(row.getByText("v1 (Default)")).toBeVisible();

  await page.getByRole("button", { name: "Register version" }).click();
  await expect(
    page.getByRole("region", { name: "Job definition" }),
  ).toBeVisible();
  const mismatch = page.getByRole("alert").first();
  await expect(mismatch).toBeFocused();
  await expect(mismatch).toContainText("The evaluated target changed.");
  expect(attempts).toBe(1);
  expect(
    await editorLines(page.getByRole("textbox", { name: "HCL jobspec" })),
  ).toEqual(expectedLines(normalJobspec("catalog-api", "dev")));

  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  await expect(
    page.getByRole("region", { name: "Review and register" }),
  ).toBeVisible();
  await expect(page.getByLabel("Version label")).toHaveValue("keep");
  await expect(
    (await dependencyRow(page, 1)).getByText("v1 (Default)"),
  ).toBeVisible();

  await page.getByRole("button", { name: "Register version" }).click();
  const dependencyAlert = page.getByRole("alert").filter({
    hasText: /Check for duplicate pins and dependency cycles/,
  });
  await expect(dependencyAlert).toBeVisible();
  await expect(dependencyAlert).toBeFocused();
  await expect(dependencyAlert).toContainText(
    "Review the selected prerequisites and try again.",
  );
  await expect(dependencyAlert.getByRole("link")).toHaveCount(0);
  await expect(
    (await dependencyRow(page, 1)).getByText("v1 (Default)"),
  ).toBeVisible();
  expect(attempts).toBe(2);

  await page.getByRole("button", { name: "Register version" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/1?namespace=dev",
  );
  expect(attempts).toBe(3);
  const detailResponse = await request.get(
    loom.origin + "/v1/jobs/catalog-api/versions/1?namespace=dev",
  );
  expect(await detailResponse.json()).toMatchObject({
    label: "keep",
    dependencies: [{ job_id: "postgres", version: 1 }],
  });
});

test("@focused prevents duplicate pending requests and does not abandon a pending registration", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(404);

  let evaluateAttempts = 0;
  let startEvaluate!: () => void;
  const evaluateStarted = new Promise<void>((resolve) => {
    startEvaluate = resolve;
  });
  let releaseEvaluate!: () => void;
  const evaluateGate = new Promise<void>((resolve) => {
    releaseEvaluate = resolve;
  });
  await page.route("**/v1/jobs/evaluate", async (route) => {
    evaluateAttempts += 1;
    startEvaluate();
    await evaluateGate;
    await route.continue();
  });
  await page.goto(loom.origin + "/ui/register");
  await fillPaste(page, normalJobspec("catalog-api", "dev"));
  const definitionForm = page
    .getByRole("region", { name: "Job definition" })
    .locator("form");
  await definitionForm.evaluate((element) => {
    const form = element as HTMLFormElement;
    form.requestSubmit();
    form.requestSubmit();
  });
  await evaluateStarted;
  expect(evaluateAttempts).toBe(1);
  await expect(
    page.getByRole("button", { name: "Evaluate and continue" }),
  ).toBeDisabled();
  releaseEvaluate();
  await expect(
    page.getByRole("region", { name: "Review and register" }),
  ).toBeVisible();
  expect(evaluateAttempts).toBe(1);

  let registerAttempts = 0;
  let startRegister!: () => void;
  const registerStarted = new Promise<void>((resolve) => {
    startRegister = resolve;
  });
  let releaseRegister!: () => void;
  const registerGate = new Promise<void>((resolve) => {
    releaseRegister = resolve;
  });
  await page.route("**/v1/jobs", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    registerAttempts += 1;
    startRegister();
    await registerGate;
    await route.continue();
  });
  const reviewForm = page
    .getByRole("region", { name: "Review and register" })
    .locator("form");
  await reviewForm.evaluate((element) => {
    const form = element as HTMLFormElement;
    form.requestSubmit();
    form.requestSubmit();
  });
  await registerStarted;
  expect(registerAttempts).toBe(1);
  await expect(
    page.getByRole("button", { name: "Register version" }),
  ).toBeDisabled();

  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Jobs" })
    .click();
  const progress = page.getByRole("dialog", {
    name: "Registration in progress",
  });
  await expect(progress).toBeVisible();
  await expect(progress).toContainText(
    "Wait for the registration response before leaving.",
  );
  await expect(
    page.getByRole("dialog", { name: "Discard registration draft?" }),
  ).toHaveCount(0);
  await progress.getByRole("button", { name: "Stay here" }).click();
  await expect(progress).toHaveCount(0);
  await expect(page).toHaveURL(loom.origin + "/ui/register");

  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Jobs" })
    .click();
  await expect(progress).toBeVisible();
  releaseRegister();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/1?namespace=dev",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  await expect(
    page.getByText(/Registered catalog-api v1 in namespace dev/),
  ).toBeVisible();
  await expect(progress).toHaveCount(0);
  expect(registerAttempts).toBe(1);
  const job = await jobMetadata(request, loom.origin, "dev", "catalog-api");
  expect(job).toMatchObject({ default_version: 1, version_count: 1 });
});

test("@focused cancels a pending evaluation when the upload is removed", async ({
  page,
  loom,
}) => {
  let attempts = 0;
  let startEvaluate!: () => void;
  const evaluateStarted = new Promise<void>((resolve) => {
    startEvaluate = resolve;
  });
  let releaseEvaluate!: () => void;
  const evaluateGate = new Promise<void>((resolve) => {
    releaseEvaluate = resolve;
  });
  await page.route("**/v1/jobs/evaluate", async (route) => {
    attempts += 1;
    startEvaluate();
    await evaluateGate;
    try {
      await route.continue();
    } catch {
      // The browser aborted the request when the upload was removed.
    }
  });
  await page.goto(loom.origin + "/ui/register");
  await page.getByLabel("Upload jobspec file").setInputFiles({
    name: "catalog-api.hcl",
    mimeType: "text/plain",
    buffer: Buffer.from(normalJobspec("catalog-api", "dev"), "utf8"),
  });
  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  await evaluateStarted;
  expect(attempts).toBe(1);
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("button", { name: "Choose file" })).toBeVisible();

  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  const summary = page.getByRole("alert").first();
  await expect(summary).toBeFocused();
  await expect(summary).toContainText(
    "Choose an HCL jobspec file or paste a jobspec before evaluating.",
  );
  expect(attempts).toBe(1);
  releaseEvaluate();
  await page.waitForTimeout(200);
  await expect(
    page.getByRole("region", { name: "Job definition" }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Review and register" }),
  ).toHaveCount(0);
  await expect(summary).toContainText(
    "Choose an HCL jobspec file or paste a jobspec before evaluating.",
  );
});

test("@focused surfaces a rejection when a pending navigation dialog is open", async ({
  page,
  consoleGuard,
  loom,
}) => {
  consoleGuard.allowHttpError(404);
  consoleGuard.allowHttpError(503);

  await page.goto(loom.origin + "/ui/register");
  await fillPaste(page, normalJobspec("catalog-api", "dev"));
  await evaluateToReview(page);
  let startRegister!: () => void;
  const registerStarted = new Promise<void>((resolve) => {
    startRegister = resolve;
  });
  let releaseRegister!: () => void;
  const registerGate = new Promise<void>((resolve) => {
    releaseRegister = resolve;
  });
  await page.route("**/v1/jobs", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    startRegister();
    await registerGate;
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({
        code: "evaluation_busy",
        message: "All evaluation slots are busy. Retry later.",
      }),
    });
  });
  await page.getByRole("button", { name: "Register version" }).click();
  await registerStarted;
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Jobs" })
    .click();
  const progress = page.getByRole("dialog", {
    name: "Registration in progress",
  });
  await expect(progress).toBeVisible();
  releaseRegister();
  await expect(progress).toHaveCount(0);
  const alert = page.getByRole("alert").filter({
    hasText: /No version was registered\. Your draft is unchanged/,
  });
  await expect(alert).toBeVisible();
  await expect(alert).toBeFocused();
  await expect(page).toHaveURL(loom.origin + "/ui/register");
  await expect(
    page.getByRole("button", { name: "Register version" }),
  ).toBeEnabled();
});

test("@focused explains capacity, timeout, request-size and uncertain outcomes without retrying automatically", async ({
  page,
  consoleGuard,
  loom,
}) => {
  consoleGuard.allowHttpError(503, 3);
  consoleGuard.allowHttpError(404);
  consoleGuard.allowHttpError(413);
  consoleGuard.allowHttpError(500);

  let evaluateAttempts = 0;
  await page.route("**/v1/jobs/evaluate", async (route) => {
    evaluateAttempts += 1;
    if (evaluateAttempts === 1) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          code: "evaluation_busy",
          message: "All evaluation slots are busy. Retry later.",
        }),
      });
    } else await route.continue();
  });
  await page.goto(loom.origin + "/ui/register");
  await fillPaste(page, normalJobspec("catalog-api", "dev"));
  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  const evaluationError = page.getByRole("alert").first();
  await expect(evaluationError).toBeFocused();
  await expect(evaluationError).toContainText(
    "Evaluation capacity is temporarily exhausted.",
  );
  await expect(evaluationError).toContainText(
    "Your inputs are unchanged. Try again later.",
  );
  await expect(
    page.getByRole("button", { name: "Evaluate and continue" }),
  ).toBeEnabled();
  expect(evaluateAttempts).toBe(1);
  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  await expect(
    page.getByRole("region", { name: "Review and register" }),
  ).toBeVisible();
  expect(evaluateAttempts).toBe(2);

  let registerAttempts = 0;
  await page.route("**/v1/jobs", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    registerAttempts += 1;
    if (registerAttempts === 1) {
      await route.fulfill({
        status: 413,
        contentType: "application/json",
        body: JSON.stringify({
          code: "request_too_large",
          message: "Request body exceeds the configured limit.",
        }),
      });
      return;
    }
    if (registerAttempts === 2) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          code: "evaluation_busy",
          message: "All evaluation slots are busy. Retry later.",
        }),
      });
      return;
    }
    if (registerAttempts === 3) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          code: "registration_timeout",
          message: "Registration timed out before commit.",
        }),
      });
      return;
    }
    if (registerAttempts === 4) {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          code: "internal_error",
          message: "The registry could not complete the request.",
        }),
      });
      return;
    }
    await route.continue();
  });

  const registerButton = page.getByRole("button", {
    name: "Register version",
  });
  await registerButton.click();
  let alert = page.getByRole("alert").filter({
    hasText: /configured request-size limit/,
  });
  await expect(alert).toBeVisible();
  await expect(alert).toBeFocused();
  await expect(alert).toContainText(
    "Reduce the jobspec or variables, then evaluate again.",
  );
  await expect(
    page.getByRole("region", { name: "Review and register" }),
  ).toBeVisible();
  await alert.getByRole("button", { name: "Back to edit" }).click();
  expect(
    await editorLines(page.getByRole("textbox", { name: "HCL jobspec" })),
  ).toEqual(expectedLines(normalJobspec("catalog-api", "dev")));
  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  await expect(
    page.getByRole("region", { name: "Review and register" }),
  ).toBeVisible();
  expect(evaluateAttempts).toBe(2);
  expect(registerAttempts).toBe(1);

  await registerButton.click();
  alert = page.getByRole("alert").filter({
    hasText:
      /No version was registered\. Your draft is unchanged; try again later\./,
  });
  await expect(alert).toBeFocused();
  await expect(alert).toContainText(
    "Evaluation capacity is temporarily exhausted.",
  );
  expect(registerAttempts).toBe(2);

  await registerButton.click();
  alert = page.getByRole("alert").filter({
    hasText: /Registration did not complete before the timeout\./,
  });
  await expect(alert).toBeFocused();
  await expect(alert).toContainText("No version was registered.");
  expect(registerAttempts).toBe(3);

  await registerButton.click();
  alert = page.getByRole("alert").filter({
    hasText: /Registration may have succeeded\./,
  });
  await expect(alert).toBeFocused();
  await expect(alert).toContainText(
    "Another submission could create a duplicate version. Inspect the registry before submitting again.",
  );
  const historyLink = alert.getByRole("link", { name: "View version history" });
  await expect(historyLink).toHaveAttribute(
    "href",
    "/ui/jobs/catalog-api?namespace=dev",
  );
  await expect(historyLink).toHaveAttribute("target", "_blank");
  expect(registerAttempts).toBe(4);
  await page.waitForTimeout(300);
  expect(registerAttempts).toBe(4);
  await expect(
    page.getByRole("button", { name: "Submit again" }),
  ).toBeVisible();
});

test("@focused warns after a lost response and requires confirmation before resubmitting", async ({
  page,
  consoleGuard,
  loom,
  request,
  context,
}) => {
  consoleGuard.allowHttpError(404);
  consoleGuard.allowNetworkError();

  await page.goto(loom.origin + "/ui/register");
  await fillPaste(page, normalJobspec("catalog-api", "dev"));
  await evaluateToReview(page);

  let registerAttempts = 0;
  await page.route("**/v1/jobs", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    registerAttempts += 1;
    if (registerAttempts === 1) {
      await route.fetch();
      await route.abort("failed");
      return;
    }
    await route.continue();
  });
  await page.getByRole("button", { name: "Register version" }).click();
  const uncertain = page.getByRole("alert").filter({
    hasText: /Registration may have succeeded\./,
  });
  await expect(uncertain).toBeVisible();
  await expect(uncertain).toBeFocused();
  await expect(page).toHaveURL(loom.origin + "/ui/register");
  expect(registerAttempts).toBe(1);

  const historyLink = uncertain.getByRole("link", {
    name: "View version history",
  });
  await expect(historyLink).toHaveAttribute(
    "href",
    "/ui/jobs/catalog-api?namespace=dev",
  );
  await expect(historyLink).toHaveAttribute("target", "_blank");
  const popupPromise = context.waitForEvent("page");
  await historyLink.click();
  const popup = await popupPromise;
  await expect(
    popup.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  await expect(
    popup.getByRole("region", { name: "Default version" }).getByText("v1"),
  ).toBeVisible();
  await popup.close();
  const committed = await jobMetadata(
    request,
    loom.origin,
    "dev",
    "catalog-api",
  );
  expect(committed).toMatchObject({ default_version: 1, version_count: 1 });

  await page.getByRole("button", { name: "Submit again" }).click();
  const confirm = page.getByRole("dialog", {
    name: "Submit registration again?",
  });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toHaveCount(0);
  expect(registerAttempts).toBe(1);

  await page.getByRole("button", { name: "Submit again" }).click();
  await confirm.getByRole("button", { name: "Submit again" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/2?namespace=dev",
  );
  expect(registerAttempts).toBe(2);
  const job = await jobMetadata(request, loom.origin, "dev", "catalog-api");
  expect(job).toMatchObject({ version_count: 2, default_version: 1 });
});

test("@focused warns before discarding a modified draft", async ({
  page,
  loom,
}) => {
  await page.goto(loom.origin + "/ui/register");
  const jobspec = normalJobspec("catalog-api", "dev");
  await fillPaste(page, jobspec);
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Jobs" })
    .click();
  let dialog = page.getByRole("dialog", {
    name: "Discard registration draft?",
  });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(loom.origin + "/ui/register");
  expect(
    await editorLines(page.getByRole("textbox", { name: "HCL jobspec" })),
  ).toEqual(expectedLines(jobspec));

  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Jobs" })
    .click();
  dialog = page.getByRole("dialog", { name: "Discard registration draft?" });
  await dialog.getByRole("button", { name: "Discard draft" }).click();
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=default");
});

test("@focused keeps registration layouts usable on narrow screens", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(404);

  await registerVersion(request, loom.origin, "dev", "postgres");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(loom.origin + "/ui/register");
  await expect(page.getByText("Step 1 of 2: Job definition")).toBeVisible();
  await fillPaste(page, normalJobspec("catalog-api", "dev"));
  await evaluateToReview(page);
  await expect(
    page.getByText("Step 2 of 2: Review and register"),
  ).toBeVisible();
  await addDependency(page);
  const row = await dependencyRow(page, 1);
  await selectDependencyJob(row, "postgres");
  await expect(row.getByText("v1 (Default)")).toBeVisible();
  const versionPadding = await row
    .getByRole("combobox", { name: "Version" })
    .evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        top: Number.parseFloat(style.paddingTop),
        left: Number.parseFloat(style.paddingLeft),
        right: Number.parseFloat(style.paddingRight),
      };
    });
  expect(versionPadding.top).toBeGreaterThanOrEqual(8);
  expect(versionPadding.left).toBeGreaterThanOrEqual(12);
  expect(versionPadding.right).toBeGreaterThanOrEqual(32);
  await expectNoAxeViolations(page);

  const layout = await page.evaluate(() => {
    const job = document.querySelector(
      '[role="group"][aria-label="Dependency 1"] input[role="combobox"]',
    );
    const version = Array.from(
      document.querySelectorAll(
        '[role="group"][aria-label="Dependency 1"] .MuiTextField-root',
      ),
    ).find((element) => element.textContent?.includes("Version"));
    const jobBox = job?.closest(".MuiTextField-root")?.getBoundingClientRect();
    const versionBox = version?.getBoundingClientRect();
    return {
      overflow:
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth + 1,
      stacked:
        jobBox && versionBox ? versionBox.top >= jobBox.bottom - 1 : false,
    };
  });
  expect(layout).toEqual({ overflow: false, stacked: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByText("Step 2 of 2: Review and register")).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("list", { name: "Registration steps" }),
  ).toBeVisible();
});
