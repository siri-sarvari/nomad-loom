import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import { existsSync, statSync } from "node:fs";
import { test } from "./fixture";
import { cssRgb } from "./colors";
import { fonts, themeTokens } from "../src/theme/tokens";

test("@focused renders the shell and navigates with existing controls", async ({
  page,
  loom,
}) => {
  await page.goto(loom.origin + "/");
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=default");
  await expect(page).toHaveTitle("Jobs · Nomad Loom");
  const heading = page.getByRole("heading", { level: 1, name: "Jobs" });
  await expect(heading).toBeFocused();
  await expect(
    page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: "Jobs" }),
  ).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("link", { name: "Skip to content" }),
  ).toBeAttached();
  await page.getByRole("link", { name: "Register job" }).click();
  await expect(page).toHaveURL(loom.origin + "/ui/register");
  await expect(
    page.getByRole("heading", { level: 1, name: "Register job" }),
  ).toBeFocused();
  await expect(
    page.getByRole("link", { name: "Register job" }),
  ).toHaveAttribute("aria-current", "page");
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Jobs" })
    .click();
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=default");
  await expect(heading).toBeFocused();
  await page.getByRole("combobox", { name: /Appearance/ }).selectOption("dark");
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await page.reload();
  await expect(page.getByRole("combobox", { name: /Appearance/ })).toHaveValue(
    "dark",
  );
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
});

test("@focused applies the visual identity palette, mark and favicon", async ({
  page,
  loom,
  request,
}) => {
  await page.goto(loom.origin + "/ui/jobs?namespace=default");
  await page
    .getByRole("combobox", { name: /Appearance/ })
    .selectOption("light");
  const appearancePadding = await page
    .getByRole("combobox", { name: /Appearance/ })
    .evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        top: Number.parseFloat(style.paddingTop),
        left: Number.parseFloat(style.paddingLeft),
        right: Number.parseFloat(style.paddingRight),
      };
    });
  expect(appearancePadding.top).toBeGreaterThanOrEqual(8);
  expect(appearancePadding.left).toBeGreaterThanOrEqual(12);
  expect(appearancePadding.right).toBeGreaterThanOrEqual(32);
  const readScheme = () =>
    page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return {
        primary: style.getPropertyValue("--mui-palette-primary-main").trim(),
        background: style
          .getPropertyValue("--mui-palette-background-default")
          .trim(),
        accent: style.getPropertyValue("--mui-palette-accent-main").trim(),
        fontMono: style.getPropertyValue("--loom-font-mono").trim(),
      };
    });

  const expectScheme = async (scheme: "light" | "dark") => {
    const colors = await readScheme();
    expect(colors).toMatchObject({
      primary: themeTokens[scheme].primary.main,
      background: themeTokens[scheme].background.default,
      accent: themeTokens[scheme].accent.main,
    });
    expect(colors.fontMono.replace(/\s*,\s*/g, ",")).toBe(
      fonts.mono.replace(/\s*,\s*/g, ","),
    );
  };
  await expectScheme("light");
  await page.getByRole("combobox", { name: /Appearance/ }).selectOption("dark");
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expectScheme("dark");

  await expect(
    page.getByRole("link", { name: "Nomad Loom" }).locator("svg"),
  ).toBeVisible();
  const icon = page.locator('link[rel="icon"]');
  const href = await icon.getAttribute("href");
  expect(href).toMatch(/^\/ui\/assets\/favicon-[\w-]+\.svg$/);
  const response = await request.get(loom.origin + href!);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("image/svg+xml");
});

test("@focused applies semantic alert tokens in light and dark", async ({
  page,
  consoleGuard,
  loom,
}) => {
  consoleGuard.allowHttpError(503, 2);
  await page.route("**/v1/namespaces", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ code: "unavailable", message: "Synthetic." }),
    }),
  );
  await page.route("**/v1/jobs?*", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ code: "unavailable", message: "Synthetic." }),
    }),
  );
  await page.goto(loom.origin + "/ui/jobs?namespace=default");
  await expect(page.locator(".MuiAlert-root")).toHaveCount(2);

  for (const mode of ["light", "dark"] as const) {
    await page.getByRole("combobox", { name: /Appearance/ }).selectOption(mode);
    await expect(page.locator("html")).toHaveClass(
      mode === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/,
    );
    const alerts = await page.evaluate(() => {
      const existing = document.querySelector(".MuiAlert-root");
      if (!existing) throw new Error("Expected a rendered Alert");
      const rootClasses = Array.from(existing.classList).filter(
        (name) => !name.startsWith("MuiAlert-"),
      );
      const probe = document.createElement("div");
      probe.hidden = true;
      document.body.append(probe);
      const roles = ["success", "warning", "error", "info"];
      const variants = ["standard", "outlined", "filled"];
      const result: Record<
        string,
        { color: string; backgroundColor: string; borderTopColor: string }
      > = {};
      for (const role of roles) {
        const name = role[0].toUpperCase() + role.slice(1);
        for (const variant of variants) {
          probe.className = [
            ...rootClasses,
            "MuiAlert-root",
            `MuiAlert-${variant}`,
            `MuiAlert-color${name}`,
          ].join(" ");
          const style = getComputedStyle(probe);
          result[`${variant}-${role}`] = {
            color: style.color,
            backgroundColor: style.backgroundColor,
            borderTopColor: style.borderTopColor,
          };
        }
      }
      probe.remove();
      return result;
    });

    for (const role of ["success", "warning", "error", "info"] as const) {
      const tokens = themeTokens[mode][role];
      expect(alerts[`standard-${role}`]).toEqual({
        color: cssRgb(tokens.strong),
        backgroundColor: cssRgb(tokens.subtle),
        borderTopColor: cssRgb(tokens.strong),
      });
      expect(alerts[`outlined-${role}`].color).toBe(cssRgb(tokens.strong));
      expect(alerts[`outlined-${role}`].borderTopColor).toBe(
        cssRgb(tokens.main),
      );
      expect(alerts[`filled-${role}`]).toEqual({
        color: cssRgb(tokens.contrastText),
        backgroundColor: cssRgb(tokens.main),
        borderTopColor: cssRgb(tokens.contrastText),
      });
    }
  }
});

test("@focused reloads a direct route and restores history selections", async ({
  page,
  loom,
  request,
}) => {
  for (const label of ["legacy", "stable"]) {
    const registered = await request.post(loom.origin + "/v1/jobs", {
      data: {
        jobspec:
          'job "a%2Fb" {\n  namespace = "dev"\n  task "app" { driver = "docker" }\n}\n',
        label,
      },
    });
    expect(registered.status()).toBe(201);
  }

  const route = "/ui/jobs/a%252Fb/versions/2?namespace=dev";
  await page.goto(loom.origin + route);
  await expect(page).toHaveURL(loom.origin + route);
  await expect(
    page.getByRole("heading", { level: 1, name: "a%2Fb" }),
  ).toBeFocused();
  await expect(page.getByText("Namespace: dev", { exact: true })).toHaveCount(
    0,
  );
  await page.reload();
  await expect(page).toHaveTitle("a%2Fb v2 · Nomad Loom");
  await expect(
    page.getByRole("heading", { level: 1, name: "a%2Fb" }),
  ).toBeFocused();
  const origins = await page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .map((entry) => new URL(entry.name).origin),
  );
  expect(origins.length).toBeGreaterThan(0);
  for (const origin of origins) expect(origin).toBe(loom.origin);
  const selected = page.getByRole("region", { name: "Version details" });
  await expect(
    selected.getByRole("heading", { name: "Version v2 · stable" }),
  ).toBeVisible();
  await expect(selected.getByText("Default", { exact: true })).toHaveCount(0);
  const history = page.getByRole("region", { name: "Version history" });
  const historyLinks = history.getByRole("link");
  await expect(historyLinks).toHaveCount(2);
  await expect(historyLinks.nth(0)).toContainText("v2");
  await expect(historyLinks.nth(0)).toContainText("stable");
  await expect(historyLinks.nth(0)).toHaveAttribute("aria-current", "page");
  await expect(historyLinks.nth(1)).toContainText("v1");
  await expect(historyLinks.nth(1)).toContainText("Default");
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Jobs" })
    .click();
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=dev");
  await expect(
    page.getByRole("heading", { level: 1, name: "Jobs" }),
  ).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(loom.origin + route);
  await expect(
    page.getByRole("heading", { level: 1, name: "a%2Fb" }),
  ).toBeFocused();
  await expect(selected.getByText("stable")).toBeVisible();
});

test("@focused exposes the brand link, primary navigation and clickable job breadcrumb", async ({
  page,
  loom,
  request,
}) => {
  const registered = await request.post(loom.origin + "/v1/jobs", {
    data: {
      jobspec:
        'job "catalog-api" {\n  namespace = "dev"\n  task "app" { driver = "docker" }\n}\n',
    },
  });
  expect(registered.status()).toBe(201);

  await page.goto(
    loom.origin + "/ui/jobs/catalog-api/versions/1?namespace=dev",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  const mainNav = page.getByRole("navigation", { name: "Main" });
  await expect(mainNav.getByRole("link", { name: "Jobs" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(breadcrumb.getByRole("link", { name: "Jobs" })).toHaveAttribute(
    "href",
    "/ui/jobs?namespace=dev",
  );
  await expect(
    breadcrumb.getByRole("link", { name: "catalog-api" }),
  ).toHaveAttribute("href", "/ui/jobs/catalog-api?namespace=dev");

  await breadcrumb.getByRole("link", { name: "catalog-api" }).click();
  await expect(page).toHaveURL(
    loom.origin + "/ui/jobs/catalog-api?namespace=dev",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "catalog-api" }),
  ).toBeFocused();
  await expect(
    breadcrumb.getByRole("link", { name: "catalog-api" }),
  ).toHaveAttribute("aria-current", "page");

  await page.getByRole("link", { name: "Nomad Loom" }).click();
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=default");
});

test("@focused verifies loader metadata requests and escaped browser identity", async ({
  page,
  loom,
  request,
}) => {
  const response = await request.post(loom.origin + "/v1/jobs", {
    data: {
      jobspec:
        'job "a%2Fb" {\n  namespace = "dev"\n  task "app" { driver = "docker" }\n}\n',
    },
  });
  expect(response.status()).toBe(201);

  const metadata: Array<{ method: string; path: string }> = [];
  page.on("request", (sent) => {
    const url = new URL(sent.url());
    if (url.origin === loom.origin && url.pathname.startsWith("/v1/"))
      metadata.push({ method: sent.method(), path: url.pathname + url.search });
  });

  const versionResponse = page.waitForResponse((received) =>
    received
      .url()
      .startsWith(loom.origin + "/v1/jobs/a%252Fb/versions/1?namespace=dev"),
  );
  await page.goto(loom.origin + "/ui/jobs/a%252Fb?namespace=dev");
  await (await versionResponse).finished();
  await expect(
    page.getByRole("heading", { level: 1, name: "a%2Fb" }),
  ).toBeFocused();

  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Jobs" })
    .click();
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=dev");
  await expect(
    page.getByRole("heading", { level: 1, name: "Jobs" }),
  ).toBeFocused();
  await expect(
    page.getByRole("table", { name: "Jobs in namespace dev" }),
  ).toBeVisible();

  expect(metadata.length).toBeGreaterThan(0);
  for (const sent of metadata) {
    expect(sent.method).toBe("GET");
    expect(sent.path).not.toContain("/source");
  }
  expect(metadata.map((sent) => sent.path)).toEqual(
    expect.arrayContaining([
      "/v1/namespaces",
      "/v1/jobs?namespace=dev",
      "/v1/jobs/a%252Fb?namespace=dev",
      "/v1/jobs/a%252Fb/versions?namespace=dev",
      "/v1/jobs/a%252Fb/versions/1?namespace=dev",
      "/v1/jobs/a%252Fb/dependents?namespace=dev",
    ]),
  );
  expect(
    metadata
      .filter((sent) => sent.path.startsWith("/v1/jobs/a"))
      .map((sent) => sent.path),
  ).toEqual([
    "/v1/jobs/a%252Fb?namespace=dev",
    "/v1/jobs/a%252Fb/versions?namespace=dev",
    "/v1/jobs/a%252Fb/versions/1?namespace=dev",
    "/v1/jobs/a%252Fb/dependents?namespace=dev",
  ]);
});

test("@focused preserves shell focus and appearance while metadata loads", async ({
  page,
  loom,
}) => {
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
  await expect(page.getByText("Appearance", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Nomad Loom" })).toHaveAttribute(
    "href",
    "/ui/jobs?namespace=default",
  );
  release();
  await navigation;
  await expect(
    page.getByRole("heading", { level: 1, name: "Jobs" }),
  ).toBeFocused();
});

test("has no automated accessibility violations", async ({
  page,
  consoleGuard,
  loom,
}) => {
  consoleGuard.allowHttpError(404, 2);
  await page.emulateMedia({ reducedMotion: "reduce" });

  for (const mode of ["light", "dark"] as const) {
    await page.goto(loom.origin + "/ui/jobs?namespace=default");
    await page.getByRole("combobox", { name: /Appearance/ }).selectOption(mode);
    await expect(page.locator("html")).toHaveClass(
      mode === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/,
    );
    for (const route of [
      "/ui/jobs?namespace=default",
      "/ui/jobs?namespace=dev&q=cat",
      "/ui/register",
      "/ui/jobs/a%252Fb/versions/2?namespace=dev",
    ]) {
      await page.goto(loom.origin + route);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(results.violations, `${mode} ${route}`).toEqual([]);
    }
  }
});

test("restarts on the same isolated store", async ({ page, loom }) => {
  await page.goto(loom.origin + "/ui/jobs?namespace=default");
  await expect(
    page.getByRole("heading", { level: 1, name: "Jobs" }),
  ).toBeVisible();
  expect(existsSync(loom.store)).toBe(true);
  const originalSize = statSync(loom.store).size;
  expect(originalSize).toBeGreaterThan(0);
  const originalDirectory = loom.directory;
  await loom.restart();
  expect(loom.directory).toBe(originalDirectory);
  expect(existsSync(loom.store)).toBe(true);
  expect(statSync(loom.store).size).toBeGreaterThanOrEqual(originalSize);
  await page.goto(loom.origin + "/ui/register");
  await expect(
    page.getByRole("heading", { level: 1, name: "Register job" }),
  ).toBeFocused();
  await expect(page).toHaveTitle("Register job · Nomad Loom");
});
