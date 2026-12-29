import type { operations } from "./schema";

// Every new operation needs a decision about whether it can commit a change.
type ReadOperation =
  | "listNamespaces"
  | "listJobs"
  | "getJob"
  | "listVersions"
  | "listDependents"
  | "getVersion"
  | "getVersionSource"
  | "getNomadStatus"
  | "evaluateJob";
export type WriteOperation = Exclude<keyof operations, ReadOperation>;
type Outcome = "rejected" | "unknown";

type CodePolicy<Response> = Response extends {
  content: { "application/json": { code: infer Code extends string } };
}
  ? string extends Code
    ? never // An unrestricted string cannot be checked exhaustively.
    : Record<Code, Outcome>
  : never;

type ErrorPolicy<Responses> = {
  [
    Status in keyof Responses &
      (number | string) as `${Status}` extends `2${string}` ? never : Status
  ]: CodePolicy<Responses[Status]>;
};

type WritePolicy = {
  [Operation in WriteOperation]: {
    method: "POST" | "PUT" | "DELETE";
    errors: ErrorPolicy<operations[Operation]["responses"]>;
  };
};

export const writes = {
  registerJob: {
    method: "POST",
    errors: {
      400: {
        invalid_request: "rejected",
        invalid_jobspec: "rejected",
        invalid_dependencies: "rejected",
      },
      409: {
        modify_index_conflict: "rejected",
        target_mismatch: "rejected",
        dependency_not_found: "rejected",
        dependency_conflict: "rejected",
      },
      413: { request_too_large: "rejected" },
      415: { unsupported_media_type: "rejected" },
      500: { internal_error: "unknown" },
      503: { evaluation_busy: "rejected", registration_timeout: "rejected" },
    },
  },
  setDefaultVersion: {
    method: "PUT",
    errors: {
      400: { invalid_request: "rejected" },
      404: { job_not_found: "rejected", version_not_found: "rejected" },
      409: { modify_index_conflict: "rejected" },
      413: { request_too_large: "rejected" },
      415: { unsupported_media_type: "rejected" },
      500: { internal_error: "unknown" },
    },
  },
  setVersionLabel: {
    method: "PUT",
    errors: {
      400: { invalid_request: "rejected" },
      404: { job_not_found: "rejected", version_not_found: "rejected" },
      409: { modify_index_conflict: "rejected" },
      413: { request_too_large: "rejected" },
      415: { unsupported_media_type: "rejected" },
      500: { internal_error: "unknown" },
    },
  },
  unregisterJob: {
    method: "DELETE",
    errors: {
      400: { invalid_request: "rejected" },
      404: { job_not_found: "rejected" },
      409: { modify_index_conflict: "rejected", job_referenced: "rejected" },
      500: { internal_error: "unknown" },
    },
  },
} satisfies WritePolicy;

export function writeOutcome(
  operation: WriteOperation,
  status: number,
  code?: string,
): Outcome {
  const errors: Record<number, Record<string, Outcome>> = writes[operation]
    .errors;
  const codes = errors[status];
  return codes && code && Object.hasOwn(codes, code) ? codes[code] : "unknown";
}
