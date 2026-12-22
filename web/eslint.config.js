import js from "@eslint/js";
import ts from "typescript-eslint";
import hooks from "eslint-plugin-react-hooks";
export default [
  { ignores: ["dist/**", "src/api/schema.d.ts"] },
  js.configs.recommended,
  ...ts.configs.recommended,
  {
    files: ["src/**/*.tsx"],
    plugins: { "react-hooks": hooks },
    rules: hooks.configs.recommended.rules,
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/api/**"],
    languageOptions: {
      globals: { window: "readonly", self: "readonly", globalThis: "readonly" },
    },
    rules: {
      "no-restricted-globals": [
        "error",
        {
          globals: [
            { name: "fetch", message: "Use registry operations in api." },
          ],
          checkGlobalObject: true,
        },
      ],
      "no-restricted-imports": [
        "error",
        { patterns: ["**/api/*", "lossless-json", "openapi-fetch"] },
      ],
    },
  },
  {
    files: ["src/api/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "(^|/)(App|main|theme|urls|shared|features)([./]|$)",
              message:
                "Keep the API independent of the application shell, navigation and UI.",
            },
            {
              group: [
                "react",
                "react-dom",
                "react-router",
                "react-router-dom",
                "@mui/*",
                "@emotion/*",
              ],
              message: "Rendering and navigation belong outside the API.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/shared/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            "**/api",
            "**/api/*",
            "**/features/**",
            "lossless-json",
            "openapi-fetch",
          ],
        },
      ],
    },
  },
];
