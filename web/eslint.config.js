import js from "@eslint/js";
import ts from "typescript-eslint";
import hooks from "eslint-plugin-react-hooks";

const transport = {
  regex: /(^|\/)(lossless-json|openapi-fetch)(\/|$)/.source,
  message: "Keep transport libraries inside the API.",
};

const blockerMessage =
  "Register navigation blocking only in the active route-tree owner.";
const blockerSyntax = [
  {
    selector: "ImportSpecifier[imported.name='useBlocker']",
    message: blockerMessage,
  },
  {
    selector: "ImportSpecifier[imported.value='useBlocker']",
    message: blockerMessage,
  },
  {
    selector: "ExportSpecifier[local.name='useBlocker']",
    message: blockerMessage,
  },
  {
    selector: "ExportSpecifier[exported.name='useBlocker']",
    message: blockerMessage,
  },
  {
    selector: "ExportSpecifier[local.value='useBlocker']",
    message: blockerMessage,
  },
  {
    selector: "ExportSpecifier[exported.value='useBlocker']",
    message: blockerMessage,
  },
  {
    selector: "ExportAllDeclaration[source.value='react-router']",
    message: blockerMessage,
  },
  {
    selector: "ObjectPattern > Property[key.name='useBlocker']",
    message: blockerMessage,
  },
  {
    selector: "ObjectPattern > Property[computed=true][key.value='useBlocker']",
    message: blockerMessage,
  },
  {
    selector: "MemberExpression[property.name='useBlocker']",
    message: blockerMessage,
  },
  {
    selector: "MemberExpression[computed=true][property.value='useBlocker']",
    message: blockerMessage,
  },
  {
    selector: "CallExpression[callee.name='useBlocker']",
    message: blockerMessage,
  },
];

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

function withBlockerRestriction(rules) {
  return {
    ...rules,
    "no-restricted-syntax": [
      ...rules["no-restricted-syntax"],
      ...blockerSyntax,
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
      ...withBlockerRestriction(
        restrictImports(transport, {
          regex: /(^|\/)api\/.+/.source,
          message: "Import the public API entry point.",
        }),
      ),
    },
  },
  {
    // Route-tree owners allowed to register the single navigation blocker for
    // their route: InspectionPage guards both inspection tabs through one
    // shared owner, and RegistrationPage is the sole writer on its route.
    files: [
      "src/features/inspection/InspectionPage.tsx",
      "src/features/registration/RegistrationPage.tsx",
    ],
    rules: restrictImports(transport, {
      regex: /(^|\/)api\/.+/.source,
      message: "Import the public API entry point.",
    }),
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
    rules: withBlockerRestriction(
      restrictImports(transport, {
        regex:
          /(^|\/)(api|loaders|reads|resources|scopedReads)(\/|$)|(^|\/)features\/.+/
            .source,
        message:
          "Keep shared controls independent of the API, features and registry reads.",
      }),
    ),
  },
];
