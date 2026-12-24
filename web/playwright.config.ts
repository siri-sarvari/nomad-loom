import { defineConfig, devices } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const report = process.env.LOOMDEV_REPORT;
const root = report ? dirname(report) : "test-results";
const outputDir = join(root, "playwright-results");
// Keep Firefox away from user application data; macOS TCC can block its
// default app-support directory when the test runner lacks full disk access.
// Pre-create protected folders so Firefox does not add deny-delete ACLs.
const firefoxHome = join(root, "firefox-home");
if (process.platform === "darwin") {
  for (const directory of [
    join("Library", "Application Support", "Firefox"),
    "Downloads",
    "Documents",
  ]) {
    mkdirSync(join(firefoxHome, directory), { recursive: true });
  }
}
const baseEnv = Object.fromEntries(
  Object.entries(process.env).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string",
  ),
);
const firefoxLaunchOptions =
  process.platform === "darwin"
    ? { env: { ...baseEnv, CFFIXED_USER_HOME: firefoxHome } }
    : undefined;

export default defineConfig({
  testDir: "./browser",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: report ? [["json", { outputFile: report }]] : "list",
  outputDir,
  use: {
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    {
      name: "firefox",
      use: {
        ...devices["Desktop Firefox"],
        launchOptions: firefoxLaunchOptions,
      },
      grep: /@focused/,
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"] },
      grep: /@focused/,
    },
  ],
});
