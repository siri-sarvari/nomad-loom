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
  "ImportSpecifier[imported.name='useBlocker']",
  "ImportSpecifier[imported.value='useBlocker']",
  "ExportSpecifier[local.name='useBlocker']",
  "ExportSpecifier[exported.name='useBlocker']",
  "ExportSpecifier[local.value='useBlocker']",
  "ExportSpecifier[exported.value='useBlocker']",
  "ExportAllDeclaration[source.value='react-router']",
  "ObjectPattern > Property[key.name='useBlocker']",
  "ObjectPattern > Property[computed=true][key.value='useBlocker']",
  "MemberExpression[property.name='useBlocker']",
  "MemberExpression[computed=true][property.value='useBlocker']",
  "CallExpression[callee.name='useBlocker']",
].map((selector) => ({ selector, message: blockerMessage }));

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

const colorMessage = "Use theme palette tokens instead of literal colors.";
const colorSyntax = [
  {
    selector:
      "Literal[value=/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/]",
    message: colorMessage,
  },
  {
    selector: "Literal[value=/^(?:rgb|rgba|hsl|hsla)\\(/]",
    message: colorMessage,
  },
  {
    selector:
      "TemplateLiteral[expressions.length=0] > TemplateElement[value.cooked=/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/]",
    message: colorMessage,
  },
  {
    selector:
      "TemplateLiteral[expressions.length=0] > TemplateElement[value.cooked=/^(?:rgb|rgba|hsl|hsla)\\(/]",
    message: colorMessage,
  },
];

const selectMessage =
  "Use the shared SelectField control instead of a raw select.";
const selectSyntax = [
  {
    selector: "JSXOpeningElement[name.name='select']",
    message: selectMessage,
  },
  {
    selector: "JSXAttribute[name.name='component'][value.value='select']",
    message: selectMessage,
  },
  {
    selector:
      "JSXOpeningElement[name.name='TextField'] > JSXAttribute[name.name='select']",
    message: selectMessage,
  },
];

function withColorRestriction(rules, { includeSelect = true } = {}) {
  return {
    ...rules,
    "no-restricted-syntax": [
      ...rules["no-restricted-syntax"],
      ...colorSyntax,
      ...(includeSelect ? selectSyntax : []),
    ],
  };
}

const appImportRules = restrictImports(transport, {
  regex: /(^|\/)api\/.+/.source,
  message: "Import the public API entry point.",
});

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
    ignores: ["src/api/**", "src/theme/**", "src/shared/SelectField.tsx"],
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
      ...withColorRestriction(withBlockerRestriction(appImportRules)),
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
    rules: withColorRestriction(appImportRules),
  },
  {
    files: ["src/api/**/*.{ts,tsx}"],
    rules: withColorRestriction(
      restrictImports(
        {
          regex:
            /(^|\/)(App|main|theme|urls|loaders|reads|resources|scopedReads|snapshotReads|router|shared|features)([./]|$)/
              .source,
          message:
            "Keep the API independent of the application shell, navigation and UI.",
        },
        {
          regex: /(^|\/)(react(-router)?(-dom)?)(\/|$)|^@(mui|emotion)\//
            .source,
          message: "Rendering and navigation belong outside the API.",
        },
      ),
    ),
  },
  {
    files: ["src/shared/**"],
    ignores: ["src/shared/SelectField.tsx"],
    rules: withColorRestriction(
      withBlockerRestriction(
        restrictImports(transport, {
          regex:
            /(^|\/)(api|loaders|reads|resources|scopedReads|snapshotReads)(\/|$)|(^|\/)features\/.+/
              .source,
          message:
            "Keep shared controls independent of the API, features and registry reads.",
        }),
      ),
    ),
  },
  {
    files: ["src/shared/SelectField.tsx"],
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
      ...withColorRestriction(
        withBlockerRestriction(
          restrictImports(transport, {
            regex:
              /(^|\/)(api|loaders|reads|resources|scopedReads|snapshotReads)(\/|$)|(^|\/)features\/.+/
                .source,
            message:
              "Keep shared controls independent of the API, features and registry reads.",
          }),
        ),
        { includeSelect: false },
      ),
    },
  },
  {
    files: ["browser/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": ["error", ...colorSyntax],
    },
  },
];
