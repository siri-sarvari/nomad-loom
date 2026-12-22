import { test as base } from "@playwright/test";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const defaultBinary = fileURLToPath(
  new URL("../../nomad-loom", import.meta.url),
);

interface RunningLoom {
  origin: string;
  stop(): Promise<void>;
}

export interface Loom {
  readonly binary: string;
  readonly directory: string;
  readonly store: string;
  readonly origin: string;
  restart(): Promise<void>;
}

function executable(): string {
  const binary = process.env.LOOM_BROWSER_EXECUTABLE ?? defaultBinary;
  if (!existsSync(binary)) {
    throw new Error(
      "missing production executable; run `go run ./tools/loomdev build` first",
    );
  }
  return binary;
}

async function start(binary: string, directory: string): Promise<RunningLoom> {
  const child = spawn(binary, [], {
    cwd: directory,
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    if (child.exitCode !== null || child.signalCode !== null) {
      if (child.exitCode !== 0 || child.signalCode !== null) {
        throw new Error(
          `Loom exited before teardown (${child.exitCode ?? child.signalCode})`,
        );
      }
      return;
    }
    const exited = new Promise<{
      code: number | null;
      signal: NodeJS.Signals | null;
    }>((resolve) => {
      child.once("exit", (code, signal) => resolve({ code, signal }));
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), 10_000);
    });
    child.kill("SIGTERM");
    const result = await Promise.race([exited, timeout]);
    clearTimeout(timer);
    if (result === "timeout") {
      child.kill("SIGKILL");
      await exited;
      throw new Error("Loom did not stop after SIGTERM");
    }
    if (result.code !== 0 || result.signal !== null) {
      throw new Error(
        `Loom failed to stop cleanly (${result.code ?? result.signal})`,
      );
    }
  };
  try {
    const origin = await new Promise<string>((resolve, reject) => {
      let settled = false;
      const fail = (reason: string) => {
        if (settled) return;
        settled = true;
        reject(new Error(reason));
      };
      const lines = createInterface({ input: child.stderr });
      lines.on("line", (line) => {
        if (settled) return;
        try {
          const record: { http_port?: number } = JSON.parse(line);
          if (!record.http_port) return;
          settled = true;
          lines.close();
          resolve(`http://127.0.0.1:${record.http_port}`);
        } catch {
          // Ignore non-JSON diagnostic lines.
        }
      });
      child.once("error", (error) =>
        fail(`cannot start Loom: ${error.message}`),
      );
      child.once("exit", (code, signal) =>
        fail(`Loom exited before listening (${code ?? signal})`),
      );
    });
    return { origin, stop };
  } catch (error) {
    await stop().catch(() => undefined);
    throw error;
  }
}

export const test = base.extend<{ loom: Loom }>({
  // eslint-disable-next-line no-empty-pattern
  loom: async ({}, use) => {
    const binary = executable();
    const directory = mkdtempSync(join(tmpdir(), "loom-browser-"));
    const store = join(directory, "nomad-loom.db");
    writeFileSync(
      join(directory, "nomad-loom.hcl"),
      `http { port = 0 }\nstorage { path = "nomad-loom.db" }\n`,
    );
    let server: RunningLoom | undefined;
    try {
      server = await start(binary, directory);
      const loom: Loom = {
        binary,
        directory,
        store,
        get origin() {
          return server?.origin ?? "";
        },
        async restart() {
          if (!server) throw new Error("Loom is not running");
          const previous = server;
          server = undefined;
          await previous.stop();
          server = await start(binary, directory);
        },
      };
      await use(loom);
    } finally {
      try {
        if (server) await server.stop();
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    }
  },
});
