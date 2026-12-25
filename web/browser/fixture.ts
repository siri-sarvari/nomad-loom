import { test as base, type ConsoleMessage, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import {
  accessSync,
  constants,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const defaultBinary = fileURLToPath(
  new URL("../../nomad-loom", import.meta.url),
);

export interface RunningLoom {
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

export function resolveExecutable(binary: string): string {
  const absolute = resolve(binary);
  try {
    if (!statSync(absolute).isFile()) throw new Error("not a regular file");
    accessSync(absolute, constants.X_OK);
  } catch {
    throw new Error(
      `production executable ${binary} is missing or not executable; run \`go run ./tools/loomdev build\` first`,
    );
  }
  return absolute;
}

function executable(): string {
  return resolveExecutable(
    process.env.LOOM_BROWSER_EXECUTABLE ?? defaultBinary,
  );
}

export async function startLoom(
  binary: string,
  directory: string,
  startupTimeoutMs = 10_000,
): Promise<RunningLoom> {
  const child = spawn(resolve(binary), [], {
    cwd: directory,
    stdio: ["ignore", "ignore", "pipe"],
  });
  let spawnError: Error | undefined;
  let exited = false;
  let exitResult:
    { code: number | null; signal: NodeJS.Signals | null } | undefined;
  let exitResolve: () => void = () => undefined;
  const exitPromise = new Promise<void>((resolve) => {
    exitResolve = resolve;
  });
  const recordExit = (code: number | null, signal: NodeJS.Signals | null) => {
    if (exited) return;
    exited = true;
    exitResult = { code, signal };
    exitResolve();
  };
  child.once("exit", recordExit);
  child.once("error", (error) => {
    spawnError = error;
    if (child.pid === undefined) recordExit(null, null);
  });
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    if (spawnError && child.pid === undefined) return;
    if (exited) {
      if (exitResult?.code === 0 && exitResult.signal === null) return;
      throw new Error(
        `Loom exited before teardown (${exitResult?.code ?? exitResult?.signal ?? "unknown"})`,
      );
    }
    if (child.pid === undefined) return;
    child.kill("SIGTERM");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), 5_000);
    });
    const result = await Promise.race([
      exitPromise.then(() => "exited" as const),
      timeout,
    ]);
    clearTimeout(timer);
    if (result === "timeout") {
      child.kill("SIGKILL");
      await Promise.race([
        exitPromise,
        new Promise<void>((resolve) => setTimeout(resolve, 1_000)),
      ]);
      throw new Error("Loom did not stop after SIGTERM");
    }
    if (exitResult?.code !== 0 || exitResult?.signal !== null) {
      throw new Error(
        `Loom failed to stop cleanly (${exitResult?.code ?? exitResult?.signal ?? "unknown"})`,
      );
    }
  };
  try {
    const origin = await new Promise<string>((resolve, reject) => {
      let settled = false;
      const lines = createInterface({ input: child.stderr });
      const fail = (reason: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        lines.close();
        reject(new Error(reason));
      };
      const timer = setTimeout(
        () =>
          fail(
            `Loom did not report its listening port within ${startupTimeoutMs}ms`,
          ),
        startupTimeoutMs,
      );
      lines.on("line", (line) => {
        if (settled) return;
        try {
          const record: { http_port?: number } = JSON.parse(line);
          if (!record.http_port) return;
          settled = true;
          clearTimeout(timer);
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

type AllowedConsoleError = {
  pattern: string | RegExp;
  remaining: number;
};

type UnexpectedConsoleError = {
  channel: "error" | "pageerror";
  message: string;
};

export interface ConsoleGuard {
  allowError(pattern: string | RegExp, times?: number): void;
}

function matchesConsolePattern(pattern: string | RegExp, text: string) {
  return typeof pattern === "string"
    ? text.includes(pattern)
    : pattern.test(text);
}

function addConsoleAllowance(
  allowed: AllowedConsoleError[],
  pattern: string | RegExp,
  times: number,
) {
  if (typeof pattern === "string" && pattern.length === 0)
    throw new Error("Console allowances require a non-empty pattern.");
  if (typeof pattern !== "string" && pattern.source.length === 0)
    throw new Error("Console allowances require a non-empty pattern.");
  if (!Number.isInteger(times) || times < 1)
    throw new Error("Console allowance count must be a positive integer.");
  allowed.push({ pattern, remaining: times });
}

export const test = base.extend<{
  loom: Loom;
  consoleGuard: ConsoleGuard;
}>({
  // eslint-disable-next-line no-empty-pattern
  loom: async ({}, use) => {
    const binary = executable();
    const directory = mkdtempSync(join(tmpdir(), "loom-browser-"));
    const store = join(directory, "nomad-loom.db");
    let server: RunningLoom | undefined;
    try {
      writeFileSync(
        join(directory, "nomad-loom.hcl"),
        `http { port = 0 }\nstorage { path = "nomad-loom.db" }\ndrain_timeout = "100ms"\n`,
      );
      server = await startLoom(binary, directory);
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
          server = await startLoom(binary, directory);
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
  consoleGuard: [
    async ({ page, context }, use) => {
      const allowed: AllowedConsoleError[] = [];
      const unexpected: UnexpectedConsoleError[] = [];
      const attached = new Set<Page>();
      const onPageError = (error: Error) => {
        unexpected.push({ channel: "pageerror", message: error.message });
      };
      const onConsole = (message: ConsoleMessage) => {
        if (message.type() !== "error") return;
        const text = message.text();
        const allowance = allowed.find(
          (candidate) =>
            candidate.remaining > 0 &&
            matchesConsolePattern(candidate.pattern, text),
        );
        if (allowance) {
          allowance.remaining -= 1;
          return;
        }
        const location = message.location().url;
        unexpected.push({
          channel: "error",
          message: location ? `${text} (${location})` : text,
        });
      };
      const attach = (target: Page) => {
        if (attached.has(target)) return;
        attached.add(target);
        target.on("pageerror", onPageError);
        target.on("console", onConsole);
      };
      attach(page);
      const onNewPage = (newPage: Page) => attach(newPage);
      context.on("page", onNewPage);

      await use({
        allowError: (pattern, times = 1) =>
          addConsoleAllowance(allowed, pattern, times),
      });

      context.off("page", onNewPage);
      for (const target of attached) {
        target.off("pageerror", onPageError);
        target.off("console", onConsole);
      }
      if (unexpected.length > 0) {
        throw new Error(
          [
            "Browser console and uncaught page errors must be clean unless explicitly expected.",
            ...unexpected.map(
              (entry) => `  ${entry.channel}: ${entry.message}`,
            ),
          ].join("\n"),
        );
      }
    },
    { auto: true },
  ],
});
