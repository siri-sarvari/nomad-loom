import { test, expect } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { createConsoleGuard } from "./consoleGuard";
import { resolveExecutable, startLoom } from "./fixture";

test("fixture rejects unusable executables and hung startups", async () => {
  const directory = mkdtempSync(join(tmpdir(), "loom-fixture-"));
  try {
    const nonExecutable = join(directory, "not-executable");
    writeFileSync(nonExecutable, "fixture", { mode: 0o644 });
    expect(() => resolveExecutable(nonExecutable)).toThrow(
      /production executable/,
    );
    expect(() => resolveExecutable(join(directory, "missing"))).toThrow(
      /production executable/,
    );
    let started = Date.now();
    await expect(startLoom(nonExecutable, directory, 1_000)).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(5_000);
    const hanging = join(directory, "hang");
    writeFileSync(hanging, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    expect(resolveExecutable(relative(process.cwd(), hanging))).toBe(
      resolve(hanging),
    );
    writeFileSync(hanging, "#!/bin/sh\nexec sleep 30\n", { mode: 0o755 });
    started = Date.now();
    await expect(
      startLoom(relative(process.cwd(), hanging), directory, 200),
    ).rejects.toThrow(/listening port/);
    expect(Date.now() - started).toBeLessThan(5_000);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("console guard reports unexpected output and unused allowances", () => {
  const guard = createConsoleGuard();
  guard.allowHttpError(404, 2);
  guard.recordError(
    "Failed to load resource: the server responded with a status of 404 (Not Found)",
    "http://localhost/a",
  );
  guard.recordError("Unexpected console error", "http://localhost/b");
  guard.allowNetworkError();
  guard.recordPageError("Uncaught failure");

  expect(guard.finish()).toEqual({
    unexpected: [
      {
        channel: "error",
        message: "Unexpected console error (http://localhost/b)",
      },
      { channel: "pageerror", message: "Uncaught failure" },
    ],
    unused: [
      { pattern: "/status of 404/", remaining: 1 },
      {
        pattern: "/Failed to load resource: net::ERR_FAILED/",
        remaining: 1,
      },
    ],
  });
});

test("console guard consumes matching allowances cleanly", () => {
  const guard = createConsoleGuard();
  guard.allowHttpError(500);
  guard.recordError(
    "Failed to load resource: the server responded with a status of 500 (Internal Server Error)",
  );
  guard.allowNetworkError();
  guard.recordError("Failed to load resource: net::ERR_FAILED");

  expect(guard.finish()).toEqual({ unexpected: [], unused: [] });
});

test("console guard skips allowances for engines that omit failed network requests", () => {
  const guard = createConsoleGuard({
    reportsHttpErrors: false,
    reportsNetworkErrors: false,
  });
  guard.allowHttpError(404);
  guard.allowNetworkError();

  expect(guard.finish()).toEqual({ unexpected: [], unused: [] });
});
