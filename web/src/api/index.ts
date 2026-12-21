import { isLosslessNumber, parse, stringify } from "lossless-json";
import type { components, operations, paths } from "./schema";

type Schema = components["schemas"];
type ResponseBody<T> = T extends { content: { "application/json": infer Body } }
  ? Body
  : void;
type Read<Path extends keyof paths> = paths[Path] extends {
  get: { responses: { 200: infer R } };
}
  ? ResponseBody<R>
  : never;
type Target = { namespace: string; id: string };
type Exact = Target & { version: number };
type Registration = Omit<Schema["Registration"], "variables"> & {
  variables?: string;
};

export class RegistryError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly outcome: "failed" | "rejected" | "unknown",
  ) {
    super(message);
  }
}

function failure(write: boolean, status = 0, error?: Schema["Error"]) {
  const rejected =
    status === 400 ||
    status === 404 ||
    status === 409 ||
    status === 413 ||
    status === 415 ||
    (status === 503 &&
      (error?.code === "evaluation_busy" ||
        error?.code === "registration_timeout"));
  const outcome = !write ? "failed" : rejected ? "rejected" : "unknown";
  return new RegistryError(
    status,
    error?.code ?? "invalid_response",
    error?.message ??
      (outcome === "unknown"
        ? "The change may have succeeded. Check the registry before trying again."
        : "Registry request failed."),
    outcome,
  );
}

async function request<T>(
  url: string,
  method: "GET" | "POST" | "PUT" | "DELETE",
  body?: string,
  decode: (text: string) => unknown = JSON.parse,
): Promise<T> {
  const write = method !== "GET";
  let status = 0;
  try {
    const response = await fetch(url, {
      method,
      body,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      cache: "no-store",
      redirect: "error",
    });
    status = response.status;
    if (!response.ok) {
      const error = await response.json();
      if (typeof error?.code === "string" && typeof error.message === "string")
        throw failure(write, status, error);
      throw failure(write, status);
    }
    const expected = method === "GET" ? 200 : method === "POST" ? 201 : 204;
    if (status !== expected) throw failure(write, status);
    if (status === 204) return undefined as T;
    const value = decode(await response.text());
    if (!value || typeof value !== "object") throw failure(write, status);
    return value as T;
  } catch (error) {
    if (error instanceof RegistryError) throw error;
    throw failure(write, status);
  }
}

const jobs = "/v1/jobs";
function resource(
  path: keyof paths,
  target: Target & { version?: number },
  index?: number,
) {
  const { id, namespace, version } = target;
  if (!id || /^\.{1,3}$/.test(id)) throw new Error("Invalid job ID");
  if (
    path.includes("{version}") &&
    (!Number.isSafeInteger(version) || !version || version < 1)
  )
    throw new Error("Invalid version");
  const query = new URLSearchParams({ namespace });
  if (index !== undefined) query.set("modify_index", String(index));
  return (
    path
      .replace("{job_id}", encodeURIComponent(id))
      .replace("{version}", String(version)) +
    "?" +
    query
  );
}
function get<P extends keyof paths>(path: P, target: Target) {
  return request<Read<P>>(resource(path, target), "GET");
}
export function listJobs(namespace: string) {
  return request<Read<typeof jobs>>(
    jobs + "?" + new URLSearchParams({ namespace }),
    "GET",
  );
}
export const getJob = (target: Target) => get("/v1/jobs/{job_id}", target);
export const listVersions = (target: Target) =>
  get("/v1/jobs/{job_id}/versions", target);
export const getVersion = (target: Exact) =>
  get("/v1/jobs/{job_id}/versions/{version}", target);
export async function getSource(target: Exact) {
  const url = resource("/v1/jobs/{job_id}/versions/{version}/source", target);
  const source = await request<Schema["Source"]>(url, "GET", undefined, parse);
  if (
    typeof source.jobspec !== "string" ||
    !source.jobspec ||
    !isVariablesObject(source.variables)
  )
    throw failure(false, 200);
  return { jobspec: source.jobspec, variables: stringify(source.variables)! };
}

function isVariablesObject(value: unknown): value is Schema["Variables"] {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !isLosslessNumber(value)
  );
}

function variablesObject(text: string) {
  try {
    const value = parse(text);
    if (isVariablesObject(value)) return value;
  } catch {
    // Parser diagnostics may contain developer inputs.
  }
  throw new RegistryError(
    0,
    "invalid_variables",
    "Enter a JSON object.",
    "rejected",
  );
}

export async function registerJob({ variables, ...fields }: Registration) {
  const payload: Schema["Registration"] = { ...fields };
  if (variables?.trim()) payload.variables = variablesObject(variables);
  const result = await request<
    ResponseBody<operations["registerJob"]["responses"][201]>
  >(jobs, "POST", stringify(payload));
  if (
    typeof result.job_id !== "string" ||
    !result.job_id ||
    /^\.{1,3}$/.test(result.job_id) ||
    typeof result.namespace !== "string" ||
    !/^[a-zA-Z0-9-]{1,128}$/.test(result.namespace) ||
    !Number.isSafeInteger(result.version) ||
    result.version < 1
  )
    throw failure(true, 201);
  return result;
}
export function setDefault(target: Target, update: Schema["DefaultUpdate"]) {
  return request<void>(
    resource("/v1/jobs/{job_id}/default", target),
    "PUT",
    JSON.stringify(update),
  );
}
export function setLabel(target: Exact, update: Schema["LabelUpdate"]) {
  return request<void>(
    resource("/v1/jobs/{job_id}/versions/{version}/label", target),
    "PUT",
    JSON.stringify(update),
  );
}
export function unregisterJob(target: Target, index: number) {
  return request<void>(resource("/v1/jobs/{job_id}", target, index), "DELETE");
}
