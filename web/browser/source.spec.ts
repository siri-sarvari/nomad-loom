import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { parse, stringify } from "lossless-json";
import { test } from "./fixture";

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

async function openVariables(page: Page) {
  const toggle = page.getByRole("button", {
    name: /Variables \(optional JSON object\)/,
  });
  if ((await toggle.getAttribute("aria-expanded")) !== "true")
    await toggle.click();
  return page.getByRole("textbox", { name: "Variables JSON" });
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

test("@focused retrieves and downloads uploaded source with exact fidelity and browser hygiene", async ({
  page,
  consoleGuard,
  loom,
}) => {
  consoleGuard.allowHttpError(404);

  const consoleMessages: string[] = [];
  page.on("console", (message) => consoleMessages.push(message.text()));
  await page.addInitScript(() => {
    const created: string[] = [];
    const revoked: string[] = [];
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (value: Blob | MediaSource) => {
      const url = create(value);
      created.push(url);
      return url;
    };
    URL.revokeObjectURL = (url: string) => {
      revoked.push(url);
      revoke(url);
    };
    (
      window as unknown as {
        __sourceBlobUrls?: { created: string[]; revoked: string[] };
      }
    ).__sourceBlobUrls = { created, revoked };
  });
  const sourceRequests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      url.origin === loom.origin &&
      url.pathname.startsWith("/v1/") &&
      url.pathname.endsWith("/source")
    )
      sourceRequests.push(url.pathname + url.search);
  });
  const blobUrls = () =>
    page.evaluate(
      () =>
        (
          window as unknown as {
            __sourceBlobUrls?: { created: string[]; revoked: string[] };
          }
        ).__sourceBlobUrls ?? { created: [], revoked: [] },
    );

  const jobspecLines = [
    "# café 雪 sentinel-secret",
    'variable "serial" { type = number }',
    'variable "token" { type = string }',
    'job "catalog-api" {',
    '  namespace = "production"',
    '  type = "service"',
    "  meta {",
    "    token = var.token",
    "  }",
    '  group "api" {',
    '    task "app" { driver = "docker" }',
    "  }",
    "}",
    "",
  ];
  const jobspec = "\uFEFF" + jobspecLines.join("\r\n");
  const variables = '{"serial":9007199254740993,"token":"sentinel-secret"}';

  await page.goto(loom.origin + "/ui/register");
  await page.getByLabel("Upload jobspec file").setInputFiles({
    name: "catalog.hcl",
    mimeType: "text/plain",
    buffer: Buffer.from(jobspec, "utf8"),
  });
  await expect(
    page.getByRole("textbox", { name: "Uploaded jobspec preview" }),
  ).toContainText("café 雪 sentinel-secret");
  const variablesEditor = await openVariables(page);
  await fillCode(page, variablesEditor, variables);
  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  await expect(
    page.getByRole("region", { name: "Review and register" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Register version" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/1?namespace=production",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();

  expect(sourceRequests).toEqual([]);
  const sourceSection = page.getByRole("region", {
    name: "Source",
    exact: true,
  });
  await expect(sourceSection).toBeVisible();
  await expect(
    sourceSection.getByText("Namespace: production · Job: catalog-api"),
  ).toBeVisible();
  await expect(
    sourceSection.getByText(
      "Original inputs may contain unmasked sensitive values.",
    ),
  ).toHaveCount(0);
  const viewSource = sourceSection.getByRole("button", {
    name: "View source",
  });
  await expect(viewSource).toBeVisible();
  await viewSource.hover();
  await expect(page.getByRole("tooltip")).toContainText(
    "Original inputs may contain unmasked sensitive values.",
  );

  await sourceSection.getByRole("button", { name: "View source" }).click();
  const sourceRegion = page.getByRole("region", {
    name: "Source for production / catalog-api v1",
  });
  await expect(sourceRegion).toBeVisible();
  await expect
    .poll(() => sourceRequests)
    .toEqual(["/v1/jobs/catalog-api/versions/1/source?namespace=production"]);
  const jobspecEditor = sourceRegion.getByRole("textbox", {
    name: "Original jobspec HCL",
  });
  await expect(jobspecEditor).toBeVisible();
  await expect(jobspecEditor).toHaveAttribute("contenteditable", "false");
  await expect(jobspecEditor).toContainText("café 雪 sentinel-secret");
  const jobspecOverflow = await jobspecEditor.evaluate((element) => {
    const scroller = element.closest(".cm-scroller");
    return scroller ? scroller.scrollHeight - scroller.clientHeight : null;
  });
  expect(jobspecOverflow).not.toBeNull();
  expect(jobspecOverflow!).toBeLessThanOrEqual(0);
  const hclColors = await jobspecEditor.evaluate(
    (element) =>
      new Set(
        Array.from(element.querySelectorAll("span")).map(
          (span) => getComputedStyle(span).color,
        ),
      ).size,
  );
  expect(hclColors).toBeGreaterThan(1);
  await expect(
    sourceRegion.getByRole("tab", { name: "Jobspec" }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    sourceRegion.getByText(/no resolved jobspec is exported\./),
  ).toHaveCount(0);
  await expectNoAxeViolations(page);

  const jobspecDownload = await downloadBytes(page, "Download jobspec");
  expect(jobspecDownload.filename).toBe("production_catalog-api_v1.nomad");
  expect(jobspecDownload.bytes.equals(Buffer.from(jobspec, "utf8"))).toBe(true);

  await sourceRegion.getByRole("tab", { name: "Variables" }).click();
  const variablesViewer = sourceRegion.getByRole("textbox", {
    name: "Variable values JSON",
  });
  await expect(variablesViewer).toBeVisible();
  await expect(variablesViewer).toHaveAttribute("contenteditable", "false");
  await expect(variablesViewer).toContainText(
    '{"serial":9007199254740993,"token":"sentinel-secret"}',
  );
  const variablesOverflow = await variablesViewer.evaluate((element) => {
    const scroller = element.closest(".cm-scroller");
    return scroller ? scroller.scrollHeight - scroller.clientHeight : null;
  });
  expect(variablesOverflow).not.toBeNull();
  expect(variablesOverflow!).toBeLessThanOrEqual(0);
  const variablesDownload = await downloadBytes(page, "Download variables");
  expect(variablesDownload.filename).toBe(
    "production_catalog-api_v1.variables.json",
  );
  expect(variablesDownload.bytes.toString("utf8")).toBe(variables);
  expect(stringify(parse(variablesDownload.bytes.toString("utf8")))).toBe(
    variables,
  );
  expect((await blobUrls()).created).toHaveLength(2);

  expect(page.url()).not.toContain("sentinel-secret");
  expect(page.url()).not.toContain("9007199254740993");
  const storage = await page.evaluate(() => ({
    local: JSON.stringify(localStorage),
    session: JSON.stringify(sessionStorage),
  }));
  expect(storage.local).not.toContain("sentinel-secret");
  expect(storage.local).not.toContain("9007199254740993");
  expect(storage.session).not.toContain("sentinel-secret");
  expect(storage.session).not.toContain("9007199254740993");
  const logged = consoleMessages.join("\n");
  expect(logged).not.toContain("sentinel-secret");
  expect(logged).not.toContain("9007199254740993");

  await sourceSection.getByRole("button", { name: "Hide source" }).click();
  await expect(sourceRegion).toHaveCount(0);
  await expect(sourceSection.getByRole("textbox")).toHaveCount(0);
  await expect.poll(async () => (await blobUrls()).revoked.length).toBe(2);

  await sourceSection.getByRole("button", { name: "View source" }).click();
  await expect(sourceRegion).toBeVisible();
  await expect
    .poll(() => sourceRequests)
    .toEqual([
      "/v1/jobs/catalog-api/versions/1/source?namespace=production",
      "/v1/jobs/catalog-api/versions/1/source?namespace=production",
    ]);
  await expect(
    sourceRegion.getByRole("tab", { name: "Jobspec" }),
  ).toHaveAttribute("aria-selected", "true");
  await downloadBytes(page, "Download jobspec");
  await expect.poll(async () => (await blobUrls()).created.length).toBe(3);
  expect((await blobUrls()).revoked).toHaveLength(2);

  await page
    .getByRole("navigation", { name: "Job sections" })
    .getByRole("link", { name: "Overview" })
    .click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api?namespace=production",
  );
  await expect(
    page.getByRole("region", {
      name: "Source for production / catalog-api v1",
    }),
  ).toHaveCount(0);
  await expect.poll(async () => (await blobUrls()).revoked.length).toBe(3);
  expect(sourceRequests).toHaveLength(2);
  await expect(
    page
      .getByRole("region", { name: "Default version" })
      .getByRole("button", { name: "View source" }),
  ).toBeVisible();
});

test("@focused normalizes pretty-printed variables while preserving exact values through registration and source download", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(404);

  const jobspec =
    'variable "serial" { type = number }\r\n' +
    'variable "ratio" { type = number }\r\n' +
    'variable "note" { type = string }\r\n' +
    'job "catalog-api" {\r\n' +
    '  namespace = "production"\r\n' +
    '  type = "service"\r\n' +
    '  task "app" { driver = "docker" }\r\n' +
    "}\r\n";
  const prettyVariables =
    "{\r\n" +
    '  "serial": 9007199254740993123,\n' +
    '  "ratio": 0.10000000000000001,\r\n' +
    '  "note": "café 雪"\r\n' +
    "}";
  const normalizedVariables =
    '{"serial":9007199254740993123,"ratio":0.10000000000000001,"note":"café 雪"}';
  const evaluateBodies: string[] = [];
  const registerBodies: string[] = [];
  page.on("request", (sent) => {
    if (sent.method() !== "POST") return;
    const url = new URL(sent.url());
    if (url.origin !== loom.origin || !sent.postData()) return;
    if (url.pathname === "/v1/jobs/evaluate")
      evaluateBodies.push(sent.postData()!);
    else if (url.pathname === "/v1/jobs") registerBodies.push(sent.postData()!);
  });
  const sentVariables = (body: string) => {
    const { variables } = parse(body) as { variables: unknown };
    return stringify(variables);
  };

  await page.goto(loom.origin + "/ui/register");
  await page.getByLabel("Upload jobspec file").setInputFiles({
    name: "catalog-api.hcl",
    mimeType: "text/plain",
    buffer: Buffer.from(jobspec, "utf8"),
  });
  await expect(
    page.getByRole("textbox", { name: "Uploaded jobspec preview" }),
  ).toContainText("catalog-api");
  const variablesEditor = await openVariables(page);
  await fillCode(page, variablesEditor, prettyVariables);
  await page.getByRole("button", { name: "Evaluate and continue" }).click();
  await expect(
    page.getByRole("region", { name: "Review and register" }),
  ).toBeVisible();
  await expect(page.getByText("production / catalog-api")).toBeVisible();
  expect(evaluateBodies).toHaveLength(1);
  expect(sentVariables(evaluateBodies[0]!)).toBe(normalizedVariables);

  await page.getByRole("button", { name: "Register version" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api/versions/1?namespace=production",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  expect(registerBodies).toHaveLength(1);
  expect(sentVariables(registerBodies[0]!)).toBe(normalizedVariables);

  const sourceResponse = await request.get(
    loom.origin + "/v1/jobs/catalog-api/versions/1/source?namespace=production",
  );
  expect(sourceResponse.status()).toBe(200);
  const source = parse(await sourceResponse.text()) as {
    jobspec: string;
    variables: unknown;
  };
  expect(source.jobspec).toBe(jobspec);
  expect(stringify(source.variables)).toBe(normalizedVariables);

  const sourceSection = page.getByRole("region", {
    name: "Source",
    exact: true,
  });
  await sourceSection.getByRole("button", { name: "View source" }).click();
  const sourceRegion = page.getByRole("region", {
    name: "Source for production / catalog-api v1",
  });
  await expect(sourceRegion).toBeVisible();
  const jobspecDownload = await downloadBytes(page, "Download jobspec");
  expect(jobspecDownload.filename).toBe("production_catalog-api_v1.nomad");
  expect(jobspecDownload.bytes.equals(Buffer.from(jobspec, "utf8"))).toBe(true);

  await sourceRegion.getByRole("tab", { name: "Variables" }).click();
  const variablesViewer = sourceRegion.getByRole("textbox", {
    name: "Variable values JSON",
  });
  await expect(variablesViewer).toContainText(normalizedVariables);
  const variablesDownload = await downloadBytes(page, "Download variables");
  expect(variablesDownload.filename).toBe(
    "production_catalog-api_v1.variables.json",
  );
  const downloadedVariables = variablesDownload.bytes.toString("utf8");
  expect(downloadedVariables).toBe(normalizedVariables);
  expect(downloadedVariables).not.toBe(prettyVariables);
  expect(downloadedVariables).toContain("9007199254740993123");
  expect(downloadedVariables).toContain("0.10000000000000001");
});

test("@focused keeps the source viewport height and page scroll stable across tabs", async ({
  page,
  loom,
  request,
}) => {
  const comments = Array.from(
    { length: 50 },
    (_, index) => `# source line ${index + 1}`,
  ).join("\n");
  const jobspec = `${comments}\njob "long-source" {\n  namespace = "production"\n  task "app" { driver = "docker" }\n}\n`;
  const registered = await request.post(loom.origin + "/v1/jobs", {
    data: { jobspec },
  });
  expect(registered.status()).toBe(201);

  await page.goto(
    loom.origin + "/ui/jobs/long-source/versions/1?namespace=production",
  );
  const sourceSection = page.getByRole("region", {
    name: "Source",
    exact: true,
  });
  await sourceSection.getByRole("button", { name: "View source" }).click();
  const panel = page.getByRole("tabpanel");
  await expect(
    panel.getByRole("textbox", { name: "Original jobspec HCL" }),
  ).toBeVisible();
  const before = await panel.boundingBox();
  expect(before).not.toBeNull();
  const scrollBefore = await page.evaluate(() => {
    window.scrollTo(
      0,
      Math.min(180, document.documentElement.scrollHeight - innerHeight),
    );
    return window.scrollY;
  });
  expect(scrollBefore).toBeGreaterThan(0);

  await sourceSection.getByRole("tab", { name: "Variables" }).click();
  await expect(
    panel.getByRole("textbox", { name: "Variable values JSON" }),
  ).toBeVisible();
  const after = await panel.boundingBox();
  expect(after).not.toBeNull();
  expect(Math.abs(after!.height - before!.height)).toBeLessThanOrEqual(1);
  expect(
    Math.abs((await page.evaluate(() => window.scrollY)) - scrollBefore),
  ).toBeLessThanOrEqual(1);
  await expect(
    panel.getByText("No separate variable values were supplied."),
  ).toBeVisible();
});

test("@focused keeps metadata usable after a source failure and downloads {} for omitted variables", async ({
  page,
  consoleGuard,
  loom,
  request,
}) => {
  consoleGuard.allowHttpError(500);

  const jobspec =
    'job "plain" {\n  namespace = "production"\n  task "app" { driver = "docker" }\n}\n';
  const registered = await request.post(loom.origin + "/v1/jobs", {
    data: { jobspec },
  });
  expect(registered.status()).toBe(201);
  let sourceCalls = 0;
  await page.route(
    /\/v1\/jobs\/plain\/versions\/1\/source\?namespace=production$/,
    async (route) => {
      sourceCalls += 1;
      if (sourceCalls === 1)
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            code: "internal_error",
            message: "Source unavailable.",
          }),
        });
      else await route.continue();
    },
  );

  await page.goto(
    loom.origin + "/ui/jobs/plain/versions/1?namespace=production",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "plain" }),
  ).toBeFocused();
  const selected = page.getByRole("region", {
    name: "Version details",
  });
  await selected.getByRole("button", { name: "View source" }).click();
  await expect(
    selected.getByText("Could not load source. Source unavailable."),
  ).toBeVisible();
  expect(sourceCalls).toBe(1);
  await expect(
    selected.getByRole("heading", { name: "Depends on (0)" }),
  ).toBeVisible();
  await expect(
    selected.getByRole("heading", { name: "Required by (0)" }),
  ).toBeVisible();
  await expect(
    selected.getByRole("button", { name: "Add label" }),
  ).toBeVisible();
  await expectNoAxeViolations(page);

  await selected.getByRole("button", { name: "Retry source" }).click();
  const sourceRegion = page.getByRole("region", {
    name: "Source for production / plain v1",
  });
  await expect(
    sourceRegion.getByRole("textbox", { name: "Original jobspec HCL" }),
  ).toBeVisible();
  expect(sourceCalls).toBe(2);
  await sourceRegion.getByRole("tab", { name: "Variables" }).click();
  await expect(
    sourceRegion.getByText(/No separate variable values were supplied\./),
  ).toBeVisible();
  const variablesDownload = await downloadBytes(page, "Download {}");
  expect(variablesDownload.filename).toBe("production_plain_v1.variables.json");
  expect(variablesDownload.bytes.toString("utf8")).toBe("{}");
  await expectNoAxeViolations(page);
});

test("@focused serves escaped job identities with read-only viewers and distinct escaped filenames", async ({
  page,
  loom,
  request,
}) => {
  const id = "a%2Fb%2F雪?#";
  const jobspec = `# escaped identity\r\njob "${id}" {\r\n  namespace = "production"\r\n  type = "service"\r\n  task "app" { driver = "docker" }\r\n}\r\n`;
  const registered = await request.post(loom.origin + "/v1/jobs", {
    data: { jobspec },
  });
  expect(registered.status()).toBe(201);

  await page.goto(
    loom.origin +
      "/ui/jobs/" +
      encodeURIComponent(id) +
      "/versions/1?namespace=production",
  );
  await expect(page.getByRole("heading", { level: 1, name: id })).toBeFocused();
  const sourceSection = page.getByRole("region", {
    name: "Source",
    exact: true,
  });
  await expect(
    sourceSection.getByText(`Namespace: production · Job: ${id}`),
  ).toBeVisible();
  await sourceSection.getByRole("button", { name: "View source" }).click();
  const sourceRegion = page.getByRole("region", {
    name: `Source for production / ${id} v1`,
  });
  const jobspecViewer = sourceRegion.getByRole("textbox", {
    name: "Original jobspec HCL",
  });
  await expect(jobspecViewer).toHaveAttribute("contenteditable", "false");
  const jobspecDownload = await downloadBytes(page, "Download jobspec");
  expect(jobspecDownload.filename).toBe(
    "production_a!252Fb!252F!E9!9B!AA!3F!23_v1.nomad",
  );
  expect(jobspecDownload.bytes.equals(Buffer.from(jobspec, "utf8"))).toBe(true);

  await sourceRegion.getByRole("tab", { name: "Variables" }).click();
  await expect(
    sourceRegion.getByRole("textbox", { name: "Variable values JSON" }),
  ).toHaveAttribute("contenteditable", "false");
  const variablesDownload = await downloadBytes(page, "Download {}");
  expect(variablesDownload.filename).toBe(
    "production_a!252Fb!252F!E9!9B!AA!3F!23_v1.variables.json",
  );
  expect(variablesDownload.bytes.toString("utf8")).toBe("{}");

  for (const [collisionId, filename] of [
    ["a!2Fb", "production_a!212Fb_v1.nomad"],
    ["a_2Fb", "production_a!5F2Fb_v1.nomad"],
    ["a%2Fb", "production_a!252Fb_v1.nomad"],
    ["a_252Fb", "production_a!5F252Fb_v1.nomad"],
    ["a~2Fb", "production_a!7E2Fb_v1.nomad"],
  ]) {
    const collisionJobspec = `job "${collisionId}" {\r\n  namespace = "production"\r\n  task "app" { driver = "docker" }\r\n}\r\n`;
    const collision = await request.post(loom.origin + "/v1/jobs", {
      data: { jobspec: collisionJobspec },
    });
    expect(collision.status()).toBe(201);
    await page.goto(
      loom.origin +
        "/ui/jobs/" +
        encodeURIComponent(collisionId) +
        "/versions/1?namespace=production",
    );
    await expect(
      page.getByRole("heading", { level: 1, name: collisionId }),
    ).toBeFocused();
    const collisionSection = page.getByRole("region", {
      name: "Source",
      exact: true,
    });
    await collisionSection.getByRole("button", { name: "View source" }).click();
    const download = await downloadBytes(page, "Download jobspec");
    expect(download.filename).toBe(filename);
    expect(download.bytes.equals(Buffer.from(collisionJobspec, "utf8"))).toBe(
      true,
    );
  }
});
