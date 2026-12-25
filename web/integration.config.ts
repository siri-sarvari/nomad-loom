import { defineConfig } from "vitest/config";
const report = process.env.LOOMDEV_REPORT;
export default defineConfig({
  test: {
    ...(report && { reporters: ["json"], outputFile: report }),
    setupFiles: ["./src/testSetup.ts"],
    include: ["src/**/*.integration.ts"],
    testTimeout: 120000,
  },
});
