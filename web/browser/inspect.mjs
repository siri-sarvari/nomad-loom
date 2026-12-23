import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

/* global process */

const require = createRequire(import.meta.url);
const mode = process.argv[2];

function packageVersion(name) {
  let directory = dirname(require.resolve(name));
  for (;;) {
    const file = join(directory, "package.json");
    if (existsSync(file)) {
      const pkg = JSON.parse(readFileSync(file, "utf8"));
      if (pkg.name === name && pkg.version) return pkg.version;
    }
    const parent = dirname(directory);
    if (parent === directory) throw new Error(`missing package ${name}`);
    directory = parent;
  }
}

if (mode === "packages") {
  const versions = {};
  for (const name of ["@playwright/test", "@axe-core/playwright", "axe-core"]) {
    versions[name] = packageVersion(name);
  }
  process.stdout.write(JSON.stringify(versions) + "\n");
} else if (mode === "binaries") {
  const { chromium, firefox, webkit } = require("playwright");
  const binaries = {};
  for (const [name, type] of Object.entries({ chromium, firefox, webkit })) {
    const path = type.executablePath();
    binaries[name] = { path, installed: existsSync(path) };
  }
  process.stdout.write(JSON.stringify(binaries) + "\n");
} else {
  process.exitCode = 2;
}
