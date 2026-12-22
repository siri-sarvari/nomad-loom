import { ESLint } from "eslint";
import { expect, it } from "vitest";

const eslint = new ESLint();
const control = "src/shared/Example.tsx";
const client = "src/api/example.ts";

it.each([
  [control, "fetch('/v1/jobs')", "no-restricted-globals"],
  [control, "window.fetch('/v1/jobs')", "no-restricted-globals"],
  [control, "globalThis['fetch']('/v1/jobs')", "no-restricted-globals"],
  ["src/features/jobs.ts", "self.fetch('/v1/jobs')", "no-restricted-globals"],
  [control, 'import "../api"', "no-restricted-imports"],
  [client, 'import "../App"', "no-restricted-imports"],
  [client, 'import "../urls"', "no-restricted-imports"],
  [client, 'import "../shared/VersionLink"', "no-restricted-imports"],
  [client, 'import "react-router"', "no-restricted-imports"],
  [client, 'import "@mui/material/Button"', "no-restricted-imports"],
])("restricts %s using %s", async (filePath, code, ruleId) => {
  const [result] = await eslint.lintText(code, { filePath });
  expect(result.messages).toContainEqual(expect.objectContaining({ ruleId }));
});

it.each([
  [client, 'import "./schema"; fetch("/v1/jobs")'],
  ["src/features/jobs.ts", 'import "../api"'],
  [control, 'import "@mui/material/Button"; window.matchMedia("print")'],
])("allows %s using %s", async (filePath, code) => {
  const [result] = await eslint.lintText(code, { filePath });
  expect(result.messages).toEqual([]);
});
