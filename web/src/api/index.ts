import { isLosslessNumber, parse, stringify } from "lossless-json";
import { validNamespace } from "../namespace";
import { writes, writeOutcome, type WriteOperation } from "./writeOutcomes";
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
export type RegistrationInput = Omit<Schema["Registration"], "variables"> & {
  variables?: string;
};
export type EvaluationInput = {
  jobspec: string;
  variables?: string;
};

export class RegistryError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly outcome: "failed" | "rejected" | "unknown",
    readonly diagnostic?: Schema["InputDiagnostic"],
  ) {
    super(message);
  }
}

type Operation = "GET" | "evaluateJob" | WriteOperation;

const readOnlyOperation = (operation: Operation) =>
  operation === "GET" || operation === "evaluateJob";

function failure(operation: Operation, status = 0, error?: Schema["Error"]) {
  const outcome = readOnlyOperation(operation)
    ? "failed"
    : writeOutcome(operation as WriteOperation, status, error?.code);
  return new RegistryError(
    status,
    error?.code ?? "invalid_response",
    outcome === "unknown"
      ? "The change may have succeeded. Check the registry before trying again."
      : (error?.message ?? "Registry request failed."),
    outcome,
    error?.diagnostic,
  );
}

function isCounter(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

function isDiagnostic(value: unknown): value is Schema["InputDiagnostic"] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const diagnostic = value as Record<string, unknown>;
  if (
    Object.keys(diagnostic).some(
      (key) => key !== "input" && key !== "line" && key !== "column",
    ) ||
    (diagnostic.input !== "jobspec" && diagnostic.input !== "variables")
  ) {
    return false;
  }
  const hasLine = diagnostic.line !== undefined;
  const hasColumn = diagnostic.column !== undefined;
  return (
    hasLine === hasColumn &&
    (!hasLine || (isCounter(diagnostic.line) && isCounter(diagnostic.column)))
  );
}

function registryError(value: unknown): Schema["Error"] | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const error = value as Record<string, unknown>;
  if (
    Object.keys(error).some(
      (key) => key !== "code" && key !== "message" && key !== "diagnostic",
    ) ||
    typeof error.code !== "string" ||
    typeof error.message !== "string" ||
    !error.message.length ||
    (error.diagnostic !== undefined && !isDiagnostic(error.diagnostic))
  ) {
    return undefined;
  }
  return {
    code: error.code,
    message: error.message,
    ...(error.diagnostic === undefined ? {} : { diagnostic: error.diagnostic }),
  };
}

async function readUtf8(response: Response) {
  return new TextDecoder("utf-8", { fatal: true }).decode(
    await response.arrayBuffer(),
  );
}

// Bound browser waits so a stalled request enters recovery instead of hanging
// the registration workflow indefinitely.
export const REQUEST_TIMEOUT_MS = 30_000;

type Deadline = {
  signal: AbortSignal;
  timedOut: () => boolean;
  cleanup: () => void;
};

function requestDeadline(
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Deadline {
  const controller = new AbortController();
  let timedOut = false;
  const abortFromCaller = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) abortFromCaller();
    else signal.addEventListener("abort", abortFromCaller, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abortFromCaller);
    },
  };
}

async function request<T>(
  url: string,
  operation: Operation,
  body?: string,
  decode: (response: Response) => Promise<unknown> = (response) =>
    response.json(),
  signal?: AbortSignal,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<T> {
  const method =
    operation === "GET"
      ? "GET"
      : operation === "evaluateJob"
        ? "POST"
        : writes[operation].method;
  const deadline = requestDeadline(signal, timeoutMs);
  let status = 0;
  try {
    const response = await fetch(url, {
      method,
      body,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      cache: "no-store",
      redirect: "error",
      signal: deadline.signal,
    });
    status = response.status;
    if (!response.ok) {
      const mediaType = response.headers
        .get("content-type")
        ?.split(";", 1)[0]
        .trim()
        .toLowerCase();
      if (mediaType !== "application/json") throw failure(operation, status);
      const error = registryError(JSON.parse(await readUtf8(response)));
      if (error) throw failure(operation, status, error);
      throw failure(operation, status);
    }
    const expected = readOnlyOperation(operation)
      ? 200
      : method === "POST"
        ? 201
        : 204;
    if (status !== expected) throw failure(operation, status);
    if (status === 204) return undefined as T;
    const value = await decode(response);
    if (!value || typeof value !== "object") throw failure(operation, status);
    return value as T;
  } catch (error) {
    if (error instanceof RegistryError) throw error;
    if (deadline.timedOut()) {
      throw failure(operation, status, {
        code: "request_timeout",
        message: "The request timed out.",
      });
    }
    throw failure(operation, status);
  } finally {
    deadline.cleanup();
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
function get<P extends keyof paths>(
  path: P,
  target: Target,
  signal?: AbortSignal,
  timeoutMs?: number,
) {
  return request<Read<P>>(
    resource(path, target),
    "GET",
    undefined,
    undefined,
    signal,
    timeoutMs,
  );
}
export async function listNamespaces(signal?: AbortSignal) {
  const result = await request<Read<"/v1/namespaces">>(
    "/v1/namespaces",
    "GET",
    undefined,
    undefined,
    signal,
  );
  if (
    !Array.isArray(result) ||
    result.some(
      (namespace) =>
        typeof namespace !== "string" || !validNamespace(namespace),
    ) ||
    new Set(result).size !== result.length
  )
    throw failure("GET", 200);
  return result;
}
export async function listJobs(namespace: string, signal?: AbortSignal) {
  const result = await request<Read<typeof jobs>>(
    jobs + "?" + new URLSearchParams({ namespace }),
    "GET",
    undefined,
    undefined,
    signal,
  );
  if (
    !Array.isArray(result) ||
    result.some((job) => job?.namespace !== namespace)
  )
    throw failure("GET", 200);
  return result;
}

export async function getJob(
  target: Target,
  signal?: AbortSignal,
  timeoutMs?: number,
) {
  const { namespace, id } = target;
  const job = await get("/v1/jobs/{job_id}", target, signal, timeoutMs);
  if (job.namespace !== namespace || job.job_id !== id)
    throw failure("GET", 200);
  return job;
}

export async function listVersions(target: Target, signal?: AbortSignal) {
  const versions = await get("/v1/jobs/{job_id}/versions", target, signal);
  if (!Array.isArray(versions)) throw failure("GET", 200);
  return versions;
}

function isJobId(value: unknown): value is string {
  return (
    typeof value === "string" && value.length > 0 && !/^\.{1,3}$/.test(value)
  );
}

type Dependency = Schema["Dependencies"][number];

const dependencyKeys = ["job_id", "version"] as const;
const dependentKeys = ["job_id", "version", "required_version"] as const;

function hasOnlyKeys(
  entry: Record<string, unknown>,
  allowed: readonly string[],
) {
  return Object.keys(entry).every((key) => allowed.includes(key));
}

function isDependency(value: unknown): value is Dependency {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const entry = value as Record<string, unknown>;
  return (
    hasOnlyKeys(entry, dependencyKeys) &&
    isJobId(entry.job_id) &&
    isCounter(entry.version)
  );
}

function isDependent(value: unknown): value is Schema["Dependent"] {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const entry = value as Record<string, unknown>;
  return (
    hasOnlyKeys(entry, dependentKeys) &&
    isJobId(entry.job_id) &&
    isCounter(entry.version) &&
    isCounter(entry.required_version)
  );
}

export async function listDependents(target: Target, signal?: AbortSignal) {
  const dependents = await get("/v1/jobs/{job_id}/dependents", target, signal);
  if (!Array.isArray(dependents) || !dependents.every(isDependent))
    throw failure("GET", 200);
  const seen = new Set<string>();
  for (const entry of dependents) {
    const reference = JSON.stringify([
      entry.job_id,
      entry.version,
      entry.required_version,
    ]);
    if (seen.has(reference)) throw failure("GET", 200);
    seen.add(reference);
  }
  return dependents;
}

export async function getVersion(target: Exact, signal?: AbortSignal) {
  const { namespace, id, version } = target;
  const detail = await get(
    "/v1/jobs/{job_id}/versions/{version}",
    target,
    signal,
  );
  if (
    detail.namespace !== namespace ||
    detail.job_id !== id ||
    detail.version !== version ||
    !Array.isArray(detail.dependencies) ||
    !detail.dependencies.every(isDependency)
  )
    throw failure("GET", 200);
  const seen = new Set<string>();
  for (const dependency of detail.dependencies) {
    const key = JSON.stringify([dependency.job_id, dependency.version]);
    if (seen.has(key)) throw failure("GET", 200);
    seen.add(key);
  }
  return detail;
}

export async function getSource(target: Exact, signal?: AbortSignal) {
  const url = resource("/v1/jobs/{job_id}/versions/{version}/source", target);
  const source = await request<Schema["Source"]>(
    url,
    "GET",
    undefined,
    async (response) => parse(await readUtf8(response)),
    signal,
  );
  if (
    typeof source.jobspec !== "string" ||
    !source.jobspec ||
    !isVariablesObject(source.variables)
  )
    throw failure("GET", 200);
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

export type VariablesValidation =
  { ok: true } | { ok: false; message: string; line?: number; column?: number };

const graphemeSegmenter = new Intl.Segmenter(undefined, {
  granularity: "grapheme",
});

function lineAndColumn(text: string, position: number) {
  const before = text.slice(0, Math.max(0, Math.min(position, text.length)));
  const lines = before.split(/\r\n|\r|\n/);
  const currentLine = lines[lines.length - 1];
  let column = 1;
  for (const { segment } of graphemeSegmenter.segment(currentLine)) {
    if (segment.length > 0) column += 1;
  }
  return { line: lines.length, column };
}

export function validateVariables(text: string): VariablesValidation {
  if (!text.trim()) return { ok: true };
  try {
    const value = parse(text);
    if (isVariablesObject(value)) return { ok: true };
    return { ok: false, message: "Variables must be a JSON object." };
  } catch (error) {
    const raw = error instanceof SyntaxError ? error.message : "";
    const position = /at position (\d+)/.exec(raw)?.[1];
    const location =
      position === undefined
        ? undefined
        : lineAndColumn(text, Number(position));
    const message = raw.startsWith("Duplicate key")
      ? "Variables must not repeat object keys."
      : "Variables must be valid JSON.";
    return { ok: false, message, ...location };
  }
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

export async function evaluateJob(
  { jobspec, variables }: EvaluationInput,
  signal?: AbortSignal,
) {
  const payload: Schema["Evaluation"] = { jobspec };
  if (variables?.trim()) payload.variables = variablesObject(variables);
  const result = await request<
    ResponseBody<operations["evaluateJob"]["responses"][200]>
  >("/v1/jobs/evaluate", "evaluateJob", stringify(payload), undefined, signal);
  if (
    typeof result.job_id !== "string" ||
    !result.job_id ||
    /^\.{1,3}$/.test(result.job_id) ||
    typeof result.namespace !== "string" ||
    !validNamespace(result.namespace) ||
    typeof result.region !== "string" ||
    !result.region
  )
    throw failure("evaluateJob", 200);
  return result;
}

export async function registerJob({ variables, ...fields }: RegistrationInput) {
  const payload: Schema["Registration"] = { ...fields };
  if (variables?.trim()) payload.variables = variablesObject(variables);
  const result = await request<
    ResponseBody<operations["registerJob"]["responses"][201]>
  >(jobs, "registerJob", stringify(payload));
  if (
    typeof result.job_id !== "string" ||
    !result.job_id ||
    /^\.{1,3}$/.test(result.job_id) ||
    typeof result.namespace !== "string" ||
    !validNamespace(result.namespace) ||
    !Number.isSafeInteger(result.version) ||
    result.version < 1
  )
    throw failure("registerJob", 201);
  return result;
}
export function setDefault(target: Target, update: Schema["DefaultUpdate"]) {
  return request<void>(
    resource("/v1/jobs/{job_id}/default", target),
    "setDefaultVersion",
    JSON.stringify(update),
  );
}
export function setLabel(target: Exact, update: Schema["LabelUpdate"]) {
  return request<void>(
    resource("/v1/jobs/{job_id}/versions/{version}/label", target),
    "setVersionLabel",
    JSON.stringify(update),
  );
}
export function unregisterJob(target: Target, index: number) {
  return request<void>(
    resource("/v1/jobs/{job_id}", target, index),
    "unregisterJob",
  );
}
