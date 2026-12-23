import { test, expect } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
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
