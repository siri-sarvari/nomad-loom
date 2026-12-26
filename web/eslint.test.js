import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint();
const control = "src/shared/Example.tsx";

it.each([
  [control, "fetch('/v1/jobs')", "no-restricted-globals"],
  [control, "window.fetch('/v1/jobs')", "no-restricted-globals"],
  [control, "globalThis['fetch']('/v1/jobs')", "no-restricted-globals"],
  ["src/features/jobs.ts", "self.fetch('/v1/jobs')", "no-restricted-globals"],
])("restricts %s using %s", async (filePath, code, ruleId) => {
  const [result] = await eslint.lintText(code, { filePath });
  expect(result.messages).toContainEqual(expect.objectContaining({ ruleId }));
});

it("ignores generated files", async () => {
  expect(await eslint.isPathIgnored("src/api/schema.d.ts")).toBe(true);
  expect(await eslint.isPathIgnored("dist/index.js")).toBe(true);
});

it.each([
  ["src/features/Probe.tsx", "const color = '#336699';"],
  ["src/shared/Probe.tsx", "const color = 'rgb(51, 102, 153)';"],
  ["src/features/Probe.tsx", "const color = `hsl(210, 50%, 40%)`;"],
  ["src/api/Probe.ts", "const color = '#336699';"],
  ["browser/probe.spec.ts", "const color = 'rgba(0, 0, 0, 0.5)';"],
])("rejects raw color literals in %s", async (filePath, code) => {
  const [result] = await eslint.lintText(code, { filePath });
  expect(result.messages).toContainEqual(
    expect.objectContaining({
      ruleId: "no-restricted-syntax",
      message: "Use theme palette tokens instead of literal colors.",
    }),
  );
});

it("allows palette tokens and non-color strings", async () => {
  const [themeResult] = await eslint.lintText(
    'export const primary = "#3B5BDB";',
    { filePath: "src/theme/tokens.ts" },
  );
  expect(themeResult.messages).toEqual([]);
  const [featureResult] = await eslint.lintText(
    'export const anchor = "#main";',
    { filePath: "src/features/Probe.tsx" },
  );
  expect(featureResult.messages).toEqual([]);
});

it.each([
  ["src/features/Probe.tsx", "export const C = () => <select />;"],
  [
    "src/shared/Probe.tsx",
    'export const C = () => <Box component="select" />;',
  ],
  ["src/features/Probe.tsx", "export const C = () => <TextField select />;"],
  [
    "src/shared/Probe.tsx",
    "export const C = () => <TextField select={true} />;",
  ],
])("rejects raw select controls in %s", async (filePath, code) => {
  const [result] = await eslint.lintText(code, { filePath });
  expect(result.messages).toContainEqual(
    expect.objectContaining({
      ruleId: "no-restricted-syntax",
      message: "Use the shared SelectField control instead of a raw select.",
    }),
  );
});

it("allows the shared SelectField implementation to own its MUI select", async () => {
  const [result] = await eslint.lintText(
    "export const C = () => <TextField select />;",
    { filePath: "src/shared/SelectField.tsx" },
  );
  expect(result.messages).toEqual([]);
});

it.each([
  "src/features/inspection/UnregisterJob.tsx",
  "src/features/inspection/VersionActions.tsx",
  "src/shared/Example.tsx",
  "src/pendingNavigation.ts",
])(
  "rejects useBlocker outside the route-tree owners in %s",
  async (filePath) => {
    const [result] = await eslint.lintText(
      'import { useBlocker } from "react-router";\nexport function useProbe() { return useBlocker(() => false); }',
      { filePath },
    );
    expect(result.messages).toContainEqual(
      expect.objectContaining({
        severity: 2,
        ruleId: "no-restricted-syntax",
        message: expect.stringContaining("route-tree owner"),
      }),
    );
  },
);

it.each([
  'import { useBlocker as blockNavigation } from "react-router";\nexport function useProbe() { return blockNavigation(() => false); }',
  'import * as router from "react-router";\nexport function useProbe() { return router.useBlocker(() => false); }',
  'import * as router from "react-router";\nexport function useProbe() { return router["useBlocker"](() => false); }',
  'import * as router from "react-router";\nconst { ["useBlocker"]: block } = router;\nexport function useProbe() { return block(() => false); }',
  'import { "useBlocker" as blockNavigation } from "react-router";\nexport function useProbe() { return blockNavigation(() => false); }',
  'export { useBlocker } from "react-router";',
  'export { useBlocker as blockNavigation } from "react-router";',
  'export { "useBlocker" as blockNavigation } from "react-router";',
  'export * from "react-router";',
])("rejects alternate useBlocker access: %s", async (code) => {
  const [result] = await eslint.lintText(code, {
    filePath: "src/features/inspection/UnregisterJob.tsx",
  });
  expect(result.messages).toContainEqual(
    expect.objectContaining({
      severity: 2,
      ruleId: "no-restricted-syntax",
      message: expect.stringContaining("route-tree owner"),
    }),
  );
});

it.each([
  "src/features/inspection/InspectionPage.tsx",
  "src/features/registration/RegistrationPage.tsx",
])("allows route-tree owner %s to use useBlocker", async (filePath) => {
  const [result] = await eslint.lintText(
    'import { useBlocker } from "react-router";\nexport function useProbe() { return useBlocker(() => false); }',
    { filePath },
  );
  expect(result.messages).toEqual([]);
});

it.each([
  ["src/api/example.ts", 'fetch("/v1/jobs")'],
  [control, 'window.matchMedia("print")'],
])("allows %s using %s", async (filePath, code) => {
  const [result] = await eslint.lintText(code, { filePath });
  expect(result.messages).toEqual([]);
});

describe.each(["ts", "tsx"])("%s source", (extension) => {
  async function lint(path, code) {
    const [result] = await eslint.lintText(code, {
      filePath: `src/${path}.${extension}`,
    });
    return result.messages;
  }

  it("rejects conditional Hooks", async () => {
    const messages = await lint(
      "useProbe",
      `
      import { useState } from "react";
      export function useProbe(enabled: boolean) {
        if (enabled) useState(0);
      }
    `,
    );
    expect(messages).toContainEqual(
      expect.objectContaining({ ruleId: "react-hooks/rules-of-hooks" }),
    );
  });

  it("warns about missing effect dependencies", async () => {
    const messages = await lint(
      "useProbe",
      `
      import { useEffect } from "react";
      export function useProbe(run: () => void) {
        useEffect(() => { run(); }, []);
      }
    `,
    );
    expect(messages).toEqual([
      expect.objectContaining({
        ruleId: "react-hooks/exhaustive-deps",
        severity: 1,
      }),
    ]);
  });

  const feature = "features/Probe";
  const shared = "shared/Example";
  const api = "api/example";

  it.each([
    [feature, "../api/index"],
    [feature, "lossless-json"],
    [shared, "../api"],
    [shared, "../api/schema"],
    [shared, "../features/Probe"],
    [shared, "../loaders"],
    [shared, "../reads"],
    [shared, "../resources"],
    [shared, "../scopedReads"],
    [shared, "openapi-fetch"],
    [api, "../App"],
    [api, "../urls"],
    [api, "../loaders"],
    [api, "../reads"],
    [api, "../resources"],
    [api, "../scopedReads"],
    [api, "../router"],
    [api, "../shared/VersionLink"],
    [api, "react-router"],
    [api, "react/jsx-runtime"],
    [api, "@mui/material/Button"],
  ])("blocks %s importing %s", async (path, source) => {
    for (const code of [
      `import "${source}"`,
      `import("${source}")`,
      "import(`" + source + "`)",
    ]) {
      expect(await lint(path, code), code).toContainEqual(
        expect.objectContaining({
          severity: 2,
          ruleId: expect.stringMatching(/^no-restricted-(imports|syntax)$/),
        }),
      );
    }
  });

  it.each([
    [api, "./schema"],
    [api, "openapi-fetch"],
    [api, "../namespace"],
    [feature, "../api"],
    [feature, "../resources"],
    [shared, "@mui/material/Button"],
    [shared, "../namespace"],
  ])("allows %s importing %s", async (path, source) => {
    expect(await lint(path, `import "${source}"; import("${source}")`)).toEqual(
      [],
    );
  });

  it("leaves computed imports alone", async () => {
    expect(
      await lint(
        feature,
        "export const load = (name: string) => import(`../api/${name}`)",
      ),
    ).toEqual([]);
  });
});
