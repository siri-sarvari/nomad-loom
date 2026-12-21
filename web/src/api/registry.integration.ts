import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { it, expect, vi } from "vitest";
import * as registry from "./index";

it("targets distinct registrations and preserves source through Loom", async ({
  onTestFinished,
}) => {
  const cwd = mkdtempSync(join(tmpdir(), "loom-web-"));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const binary = join(cwd, "nomad-loom");
  execFileSync("go", ["build", "-o", binary, "."], { cwd: ".." });
  writeFileSync(join(cwd, "nomad-loom.hcl"), "http { port = 0 }\n");
  const server = spawn(binary, [], { cwd });
  onTestFinished(async () => {
    vi.unstubAllGlobals();
    if (server.kill()) await once(server, "exit");
  });
  let origin = "";
  for await (const line of createInterface({ input: server.stderr })) {
    const port = JSON.parse(line).http_port;
    if (port) {
      origin = "http://127.0.0.1:" + port;
      break;
    }
  }
  expect(origin).toBeTruthy();
  const send = fetch;
  vi.stubGlobal("fetch", (url: string, options: RequestInit) =>
    send(origin + url, options),
  );
  const namespace = "dev";
  const variables = '{"n":9007199254740993123}';
  for (const id of ["a/versions", "a%2Fversions", "雪?#"]) {
    const jobspec =
      'variable "n" { type = number }\r\njob "' +
      id +
      '" {\r\n namespace = "dev"\r\n type = "service"\r\n task "app" { driver = "docker" }\r\n}\r\n';
    const target = { namespace, id, version: 1 };
    expect(await registry.registerJob({ jobspec, variables })).toEqual({
      namespace,
      job_id: id,
      version: 1,
    });
    expect((await registry.getJob(target)).job_id).toBe(id);
    expect(await registry.getSource(target)).toEqual({ jobspec, variables });
    await registry.setLabel(target, { modify_index: 1, label: "first" });
    expect(await registry.getVersion(target)).toMatchObject({
      job_id: id,
      label: "first",
    });
    expect(await registry.listVersions(target)).toHaveLength(1);
    await registry.setDefault(target, { modify_index: 2, version: 1 });
    await expect(registry.unregisterJob(target, 1)).rejects.toMatchObject({
      status: 409,
      code: "modify_index_conflict",
      outcome: "rejected",
    });
  }
  const jobs = await registry.listJobs(namespace);
  expect(jobs).toHaveLength(3);
  for (const job of jobs)
    await registry.unregisterJob(
      { namespace, id: job.job_id },
      job.modify_index,
    );
  expect(await registry.listJobs(namespace)).toEqual([]);
});
