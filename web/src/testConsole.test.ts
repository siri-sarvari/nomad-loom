import { expect, it } from "vitest";
import {
  allowConsoleWarning,
  recordConsoleOutput,
  resetTestConsole,
  takeTestConsoleResults,
} from "./testConsole";

it("accepts only exact, explicitly allowed console output", () => {
  resetTestConsole();
  allowConsoleWarning("Expected warning.");
  recordConsoleOutput("warn", ["Expected warning."]);

  expect(takeTestConsoleResults()).toEqual({ unexpected: [], unused: [] });
});

it("reports unexpected console output and unused allowances", () => {
  resetTestConsole();
  allowConsoleWarning("Expected warning.");
  recordConsoleOutput("warn", ["Different warning."]);
  recordConsoleOutput("error", ["Unexpected error."]);

  expect(takeTestConsoleResults()).toEqual({
    unexpected: [
      { channel: "warn", message: "Different warning." },
      { channel: "error", message: "Unexpected error." },
    ],
    unused: [{ channel: "warn", message: "Expected warning.", remaining: 1 }],
  });
});
