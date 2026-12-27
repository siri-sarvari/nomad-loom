import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { it, expect, vi, onTestFinished } from "vitest";
import * as registry from "./index";

async function startLoom() {
  const cwd = mkdtempSync(join(tmpdir(), "loom-web-"));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const binary = join(cwd, "nomad-loom");
  execFileSync("go", ["build", "-tags", "embedded", "-o", binary, "."], {
    cwd: "..",
  });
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
}

it("serves direct visits, reloads and versioned assets from Loom", async () => {
  await startLoom();
  for (const path of ["/", "/ui"]) {
    const redirect = await fetch(path, { redirect: "manual" });
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("location")).toBe("/ui/jobs?namespace=default");
  }
  const link = "/ui/jobs/a%252F%E9%9B%AA%252F%3F%23/versions/2?namespace=dev";
  const page = await fetch(link);
  expect(page.status).toBe(200);
  expect(page.headers.get("content-type")).toContain("text/html");
  expect(page.headers.get("cache-control")).toBe("no-cache");
  const html = await page.text();
  for (const path of [
    "/ui/jobs?namespace=default",
    "/ui/jobs/register?namespace=dev",
    "/ui/register",
    link,
  ]) {
    const response = await fetch(path, { redirect: "error" });
    expect(await response.text()).toBe(html);
  }
  const reload = await fetch(link, {
    headers: { "If-None-Match": page.headers.get("etag")! },
  });
  expect(reload.status).toBe(304);
  const script = html.match(/<script[^>]+src="(\/ui\/assets\/[^"]+\.js)"/)?.[1];
  expect(script).toBeDefined();
  const asset = await fetch(script!);
  expect(asset.status).toBe(200);
  expect(asset.headers.get("content-type")).toContain("javascript");
  expect(asset.headers.get("cache-control")).toBe(
    "public, max-age=31536000, immutable",
  );
  expect((await asset.text()).length).toBeGreaterThan(0);
  for (const path of [link, script!]) {
    const head = await fetch(path, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  }
});

it("keeps health, API and routing errors outside the HTML fallback", async () => {
  await startLoom();
  for (const path of ["/health/live", "/health/ready"]) {
    const res = await fetch(path);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
  }
  for (const path of [
    "/unknown",
    "/health/missing",
    "/v1/missing",
    "/ui/missing",
    "/ui/assets/missing.js",
    "/ui/jobs/a/extra",
    "/ui/jobs/a/versions/0",
    "/ui/jobs/a/versions/9007199254740992",
    "/ui/jobs/...",
    "/ui/jobs/a%2Fb",
    "/ui/jobs/a%2Fb/versions/2",
    "/ui/jobs//versions/2",
  ]) {
    const res = await fetch(path, { redirect: "error" });
    expect(res.status, path).toBe(404);
    expect(res.headers.get("content-type")).toContain("text/plain");
  }
  for (const path of ["/health/live", "/v1/jobs", "/ui/jobs"]) {
    const res = await fetch(path, { method: "PATCH" });
    expect(res.status, path).toBe(405);
    expect(res.headers.get("allow")).toContain("GET");
    expect(res.headers.get("content-type")).toContain("text/plain");
  }
});

it("targets distinct registrations and preserves source through Loom", async () => {
  await startLoom();
  const namespace = "dev";
  const variables = '{"n":9007199254740993123}';
  for (const id of ["a%2Fversions", "catalog%2Eapi", "catalog.api", "雪?#"]) {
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
  expect(jobs).toHaveLength(4);
  expect(await registry.listNamespaces()).toEqual(["dev"]);
  for (const job of jobs)
    await registry.unregisterJob(
      { namespace, id: job.job_id },
      job.modify_index,
    );
  expect(await registry.listJobs(namespace)).toEqual([]);
  expect(await registry.listNamespaces()).toEqual([]);
});

it("rejects slash job IDs through evaluation and registration without writing", async () => {
  await startLoom();
  const jobspec =
    'variable "target" { type = string }\njob "catalog" {\n  id = var.target\n  namespace = "dev"\n  type = "service"\n  task "app" { driver = "docker" }\n}\n';
  const variables = '{"target":"catalog/worker"}';
  await expect(
    registry.evaluateJob({ jobspec, variables }),
  ).rejects.toMatchObject({
    status: 400,
    code: "invalid_jobspec",
    outcome: "failed",
  });
  await expect(
    registry.registerJob({ jobspec, variables }),
  ).rejects.toMatchObject({
    status: 400,
    code: "invalid_jobspec",
    outcome: "rejected",
  });
  expect(await registry.listJobs("dev")).toEqual([]);
  expect(await registry.listNamespaces()).toEqual([]);
});

it("evaluates and registers a reviewed target while preserving large variable values", async () => {
  await startLoom();
  const namespace = "dev";
  const variables =
    '{"environment":"dev","n":9007199254740993123,"ratio":0.10000000000000001}';
  const jobspec =
    'variable "environment" { type = string }\r\nvariable "n" { type = number }\r\nvariable "ratio" { type = number }\r\njob "catalog-api" {\r\n  namespace = var.environment\r\n  type = "service"\r\n  task "app" { driver = "docker" }\r\n}\r\n';
  const target = await registry.evaluateJob({ jobspec, variables });
  expect(target).toEqual({
    namespace,
    job_id: "catalog-api",
    region: "global",
  });
  await expect(
    registry.registerJob({
      jobspec,
      variables,
      reviewed_target: { ...target, job_id: "other" },
    }),
  ).rejects.toMatchObject({
    status: 409,
    code: "target_mismatch",
    outcome: "rejected",
  });
  const registered = await registry.registerJob({
    jobspec,
    variables,
    reviewed_target: target,
    label: "reviewed",
    dependencies: [],
  });
  expect(registered).toEqual({
    namespace,
    job_id: "catalog-api",
    version: 1,
  });
  const exact = { namespace, id: "catalog-api", version: 1 };
  expect(await registry.getSource(exact)).toEqual({ jobspec, variables });
  expect(await registry.getVersion(exact)).toMatchObject({
    label: "reviewed",
    is_default: true,
    dependencies: [],
  });
});
