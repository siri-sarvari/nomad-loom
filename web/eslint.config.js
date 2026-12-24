import js from "@eslint/js";
import ts from "typescript-eslint";
import hooks from "eslint-plugin-react-hooks";

const transport = {
  regex: /(^|\/)(lossless-json|openapi-fetch)(\/|$)/.source,
  message: "Keep transport libraries inside the API.",
};

// no-restricted-imports covers static imports and re-exports only.
function restrictImports(...patterns) {
  return {
    "no-restricted-imports": ["error", { patterns }],
    "no-restricted-syntax": [
      "error",
      ...patterns.map(({ regex, message }) => ({
        selector: [
          `ImportExpression[source.value=/${regex}/i]`,
          `ImportExpression[source.expressions.length=0][source.quasis.0.value.cooked=/${regex}/i]`,
        ].join(", "),
        message,
      })),
    ],
  };
}

export default [
  {
    ignores: [
      "dist/**",
      "src/api/schema.d.ts",
      "test-results/**",
      "playwright-report/**",
    ],
  },
  js.configs.recommended,
  ...ts.configs.recommended,
  {
    files: ["src/**/*.{ts,tsx}"],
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
      ...restrictImports(transport, {
        regex: /(^|\/)api\/.+/.source,
        message: "Import the public API entry point.",
      }),
    },
  },
  {
    files: ["src/api/**/*.{ts,tsx}"],
    rules: restrictImports(
      {
        regex:
          /(^|\/)(App|main|theme|urls|loaders|reads|resources|scopedReads|router|shared|features)([./]|$)/
            .source,
        message:
          "Keep the API independent of the application shell, navigation and UI.",
      },
      {
        regex: /(^|\/)(react(-router)?(-dom)?)(\/|$)|^@(mui|emotion)\//.source,
        message: "Rendering and navigation belong outside the API.",
      },
    ),
  },
  {
    files: ["src/shared/**"],
    rules: restrictImports(transport, {
      regex:
        /(^|\/)(api|loaders|reads|resources|scopedReads)(\/|$)|(^|\/)features\/.+/
          .source,
      message:
        "Keep shared controls independent of the API, features and registry reads.",
    }),
  },
];
