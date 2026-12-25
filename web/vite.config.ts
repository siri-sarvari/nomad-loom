import { defineConfig } from "vitest/config";
const report = process.env.LOOMDEV_REPORT;
export default defineConfig({
  server: { proxy: { "/v1/": "http://127.0.0.1:8080" } },
  build: {
    assetsDir: "ui/assets",
    rolldownOptions: {
      // This bundle runs entirely in the browser.
      onwarn(warning, warn) {
        if (
          warning.code === "MODULE_LEVEL_DIRECTIVE" &&
          warning.message.includes('"use client"')
        )
          return;
        warn(warning);
      },
    },
  },
  test: {
    ...(report && { reporters: ["json"], outputFile: report }),
    setupFiles: ["./src/testSetup.ts"],
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/*.integration.ts",
      "browser/**",
    ],
  },
});
