import { afterEach, beforeEach, vi } from "vitest";
import {
  recordConsoleOutput,
  resetTestConsole,
  takeTestConsoleResults,
} from "./testConsole";

beforeEach(() => {
  resetTestConsole();
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    recordConsoleOutput("error", args);
  });
  vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
    recordConsoleOutput("warn", args);
  });
});

afterEach(() => {
  const { unexpected, unused } = takeTestConsoleResults();
  vi.restoreAllMocks();
  if (unexpected.length === 0 && unused.length === 0) return;
  const lines = [
    "Console output must be clean in frontend tests unless explicitly expected.",
  ];
  if (unexpected.length > 0) {
    lines.push("Unexpected console output:");
    for (const entry of unexpected)
      lines.push(`  ${entry.channel}: ${entry.message}`);
  }
  if (unused.length > 0) {
    lines.push("Unused console allowances:");
    for (const entry of unused)
      lines.push(
        `  ${entry.channel}: ${entry.message} (${entry.remaining} remaining)`,
      );
  }
  lines.push(
    "Fix the source of unexpected output, or declare the exact deliberate message with allowConsoleError or allowConsoleWarning in the test.",
  );
  throw new Error(lines.join("\n"));
});
