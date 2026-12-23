import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import { existsSync, statSync } from "node:fs";
import { test } from "./fixture";

test("@focused renders the shell and navigates with existing controls", async ({
  page,
  loom,
}) => {
  await page.goto(loom.origin + "/");
  await expect(page).toHaveURL(loom.origin + "/ui/jobs?namespace=default");
  await expect(page).toHaveTitle("Jobs · Nomad Loom");
  const heading = page.getByRole("heading", { level: 1, name: "Jobs" });
  await expect(heading).toBeFocused();
  await expect(page.getByRole("link", { name: "Jobs" })).toHaveAttribute(
    "aria-current",
    "page",
  );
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
  await page.getByRole("link", { name: "Jobs" }).click();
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

test("@focused reloads a direct route and restores history selections", async ({
  page,
  loom,
}) => {
  const route = "/ui/jobs/a%2Fb/versions/2?namespace=dev";
  await page.goto(loom.origin + route);
  await expect(page).toHaveURL(loom.origin + route);
  await expect(
    page.getByRole("heading", { level: 1, name: "a/b v2" }),
  ).toBeFocused();
  await expect(page.getByText("Namespace · dev")).toBeVisible();
  await page.reload();
  await expect(page).toHaveTitle("a/b v2 · Nomad Loom");
  await expect(
    page.getByRole("heading", { level: 1, name: "a/b v2" }),
  ).toBeFocused();
  const origins = await page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .map((entry) => new URL(entry.name).origin),
  );
  expect(origins.length).toBeGreaterThan(0);
  for (const origin of origins) expect(origin).toBe(loom.origin);
  await page.getByRole("link", { name: "Job overview" }).click();
  await expect(page).toHaveURL(loom.origin + "/ui/jobs/a%2Fb?namespace=dev");
  await expect(
    page.getByRole("heading", { level: 1, name: "a/b" }),
  ).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(loom.origin + route);
  await expect(
    page.getByRole("heading", { level: 1, name: "a/b v2" }),
  ).toBeFocused();
});

test("has no automated accessibility violations", async ({ page, loom }) => {
  for (const route of [
    "/ui/jobs?namespace=default",
    "/ui/jobs?namespace=dev&q=cat",
    "/ui/register",
    "/ui/jobs/a%2Fb/versions/2?namespace=dev",
  ]) {
    await page.goto(loom.origin + route);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations, route).toEqual([]);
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
