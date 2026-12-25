import { expect, it } from "vitest";
import {
  activeJobspec,
  buildRegistrationPayload,
  draftReducer,
  incompleteDependency,
  initialDraft,
  inspectionTargetFor,
  isDraftDirty,
  type JobSummary,
  type JobTarget,
  type VersionSummary,
} from "./draft";
import type { Failure } from "./failures";

const target: JobTarget = {
  namespace: "dev",
  job_id: "catalog-api",
  region: "east",
};

function job(
  job_id: string,
  namespace = "dev",
  default_version = 1,
  version_count = 1,
  modify_index = 1,
): JobSummary {
  return {
    job_id,
    namespace,
    default_version,
    version_count,
    modify_index,
  };
}

function summary(version: number, is_default = false): VersionSummary {
  return {
    version,
    label: null,
    registered_at: "2026-12-18T14:30:00Z",
    is_default,
  };
}

function evaluatedState() {
  let state = initialDraft();
  state = draftReducer(state, {
    type: "uploadSucceeded",
    filename: "catalog.hcl",
    text: 'job "catalog-api" {}',
  });
  state = draftReducer(state, { type: "evaluationStarted" });
  state = draftReducer(state, {
    type: "evaluationSucceeded",
    revision: state.revision,
    target,
  });
  return state;
}

it("tracks inputs without losing the uploaded or pasted drafts", () => {
  let state = initialDraft();
  expect(state.mode).toBe("upload");
  expect(activeJobspec(state)).toBeNull();
  expect(isDraftDirty(state)).toBe(false);

  state = draftReducer(state, {
    type: "uploadSucceeded",
    filename: "original.hcl",
    text: '\uFEFFjob "one" {}\r\n',
  });
  expect(activeJobspec(state)).toBe('\uFEFFjob "one" {}\r\n');
  expect(isDraftDirty(state)).toBe(true);

  state = draftReducer(state, { type: "modeChanged", mode: "paste" });
  state = draftReducer(state, { type: "pastedChanged", text: 'job "two" {}' });
  expect(state.upload?.text).toBe('\uFEFFjob "one" {}\r\n');
  expect(activeJobspec(state)).toBe('job "two" {}');
  state = draftReducer(state, { type: "modeChanged", mode: "upload" });
  expect(activeJobspec(state)).toBe('\uFEFFjob "one" {}\r\n');
  expect(state.pasted).toBe('job "two" {}');
});

it("ignores late evaluations and invalidates results when inputs change", () => {
  let state = initialDraft();
  state = draftReducer(state, {
    type: "uploadSucceeded",
    filename: "a.hcl",
    text: 'job "a" {}',
  });
  state = draftReducer(state, { type: "evaluationStarted" });
  const staleRevision = state.revision;
  state = draftReducer(state, {
    type: "variablesChanged",
    text: '{"replicas":9007199254740993123}',
  });
  expect(state.evaluation).toEqual({ status: "idle" });
  const ignored = draftReducer(state, {
    type: "evaluationSucceeded",
    revision: staleRevision,
    target,
  });
  expect(ignored).toBe(state);
  const ignoredFailure = draftReducer(state, {
    type: "evaluationFailed",
    revision: staleRevision,
    failure: {
      category: "validation",
      status: 400,
      code: "invalid_jobspec",
      message: "bad",
    },
  });
  expect(ignoredFailure).toBe(state);
});

it("invalidates uploads atomically and forces review back to definition", () => {
  let state = evaluatedState();
  state = draftReducer(state, {
    type: "jobLookupSucceeded",
    target,
    job: null,
  });
  expect(state.step).toBe("review");
  expect(buildRegistrationPayload(state)).not.toBeNull();

  state = draftReducer(state, { type: "uploadStarted" });
  expect(state.step).toBe("definition");
  expect(state.evaluation).toEqual({ status: "idle" });
  expect(state.uploadPending).toBe(true);
  expect(isDraftDirty(state)).toBe(true);
  expect(buildRegistrationPayload(state)).toBeNull();

  state = draftReducer(state, {
    type: "uploadRejected",
    message: "invalid file",
  });
  expect(state.step).toBe("definition");
  expect(state.evaluation).toEqual({ status: "idle" });
  expect(state.uploadPending).toBe(false);
  expect(state.uploadError).toBe("invalid file");
  expect(state.upload?.text).toBe('job "catalog-api" {}');
  const settledRevision = state.revision;
  state = draftReducer(state, { type: "uploadErrorCleared" });
  expect(state.uploadError).toBeNull();
  expect(state.revision).toBe(settledRevision);

  state = draftReducer(state, { type: "uploadStarted" });
  state = draftReducer(state, { type: "modeChanged", mode: "paste" });
  expect(state.uploadPending).toBe(false);
  expect(state.step).toBe("definition");

  let reviewed = evaluatedState();
  reviewed = draftReducer(reviewed, {
    type: "jobLookupSucceeded",
    target,
    job: null,
  });
  reviewed = draftReducer(reviewed, {
    type: "uploadSucceeded",
    filename: "new.hcl",
    text: 'job "new" {}',
  });
  expect(reviewed.step).toBe("definition");
  expect(reviewed.evaluation).toEqual({ status: "idle" });
  expect(reviewed.uploadPending).toBe(false);
  expect(buildRegistrationPayload(reviewed)).toBeNull();
});

it("refuses to build a payload without a current matching evaluation", () => {
  let state = evaluatedState();
  state = draftReducer(state, {
    type: "jobLookupSucceeded",
    target,
    job: null,
  });
  expect(buildRegistrationPayload(state)).not.toBeNull();
  if (state.evaluation.status !== "ready") throw new Error("not ready");
  const evaluation = state.evaluation;
  expect(
    buildRegistrationPayload({
      ...state,
      evaluation: { ...evaluation, revision: evaluation.revision - 1 },
    }),
  ).toBeNull();
  expect(
    buildRegistrationPayload({
      ...state,
      evaluation: {
        ...evaluation,
        target: { ...target, job_id: "other" },
      },
    }),
  ).toBeNull();
  expect(buildRegistrationPayload({ ...state, step: "definition" })).toBeNull();
  expect(
    buildRegistrationPayload({ ...state, uploadPending: true }),
  ).toBeNull();
});

it("retains labels and pins for the same target and clears pins when the target changes", () => {
  let state = evaluatedState();
  state = draftReducer(state, {
    type: "jobLookupSucceeded",
    target,
    job: null,
  });
  state = draftReducer(state, { type: "labelChanged", label: "stable" });
  state = draftReducer(state, { type: "addDependency" });
  const row = state.review!.dependencies[0];
  state = draftReducer(state, {
    type: "dependencyJobChanged",
    rowId: row.rowId,
    jobId: "postgres",
    defaultVersion: 2,
  });
  state = draftReducer(state, {
    type: "dependencyVersionsSucceeded",
    rowId: row.rowId,
    jobId: "postgres",
    versions: [summary(2, true), summary(1)],
  });
  state = draftReducer(state, { type: "backToEdit" });
  expect(state.step).toBe("definition");
  expect(state.evaluation.status).toBe("ready");
  state = draftReducer(state, { type: "continueToReview" });
  expect(state.review?.label).toBe("stable");
  expect(state.review?.dependencies[0].version).toBe(2);

  state = draftReducer(state, { type: "backToEdit" });
  state = draftReducer(state, {
    type: "variablesChanged",
    text: '{"environment":"production"}',
  });
  state = draftReducer(state, { type: "evaluationStarted" });
  state = draftReducer(state, {
    type: "evaluationSucceeded",
    revision: state.revision,
    target: { ...target, namespace: "production" },
  });
  expect(state.review?.label).toBe("stable");
  expect(state.review?.dependencies).toEqual([]);
  expect(state.review?.pinsResetNotice).toContain(
    "Prerequisites were cleared because the evaluated namespace, job ID or region changed.",
  );
});

it("requires a ready job lookup before promotion and builds exact registration payloads", () => {
  let state = evaluatedState();
  state = draftReducer(state, { type: "labelChanged", label: " stable " });
  state = draftReducer(state, { type: "addDependency" });
  const row = state.review!.dependencies[0];
  state = draftReducer(state, {
    type: "dependencyJobChanged",
    rowId: row.rowId,
    jobId: "postgres",
    defaultVersion: 2,
  });
  state = draftReducer(state, {
    type: "dependencyVersionsSucceeded",
    rowId: row.rowId,
    jobId: "postgres",
    versions: [summary(2, true), summary(1)],
  });
  expect(buildRegistrationPayload(state)).toBeNull();

  state = draftReducer(state, {
    type: "jobLookupSucceeded",
    target,
    job: null,
  });
  expect(buildRegistrationPayload(state)).toEqual({
    jobspec: 'job "catalog-api" {}',
    dependencies: [{ job_id: "postgres", version: 2 }],
    label: "stable",
    reviewed_target: target,
  });

  const withVariables = '{"n":9007199254740993123}';
  state = draftReducer(evaluatedState(), {
    type: "jobLookupSucceeded",
    target,
    job: null,
  });
  state = draftReducer(state, {
    type: "variablesChanged",
    text: withVariables,
  });
  state = draftReducer(state, { type: "evaluationStarted" });
  state = draftReducer(state, {
    type: "evaluationSucceeded",
    revision: state.revision,
    target,
  });
  state = draftReducer(state, {
    type: "labelChanged",
    label: "stable",
  });
  state = draftReducer(state, {
    type: "jobLookupSucceeded",
    target,
    job: null,
  });
  expect(buildRegistrationPayload(state)?.variables).toBe(withVariables);

  state = draftReducer(evaluatedState(), {
    type: "jobLookupSucceeded",
    target,
    job: { ...job("catalog-api", "dev", 1, 2, 4) },
  });
  expect(buildRegistrationPayload(state)).toEqual({
    jobspec: 'job "catalog-api" {}',
    dependencies: [],
    reviewed_target: target,
  });
  state = draftReducer(state, { type: "promotionChanged", promotion: true });
  expect(buildRegistrationPayload(state)).toEqual({
    jobspec: 'job "catalog-api" {}',
    dependencies: [],
    reviewed_target: target,
    set_default: true,
    modify_index: 4,
  });
});

it("loads dependency choices, marks duplicates unavailable and preserves exact selections", () => {
  let state = evaluatedState();
  state = draftReducer(state, {
    type: "jobLookupSucceeded",
    target,
    job: null,
  });
  state = draftReducer(state, {
    type: "candidatesSucceeded",
    target,
    jobs: [job("worker"), job("catalog-api"), job("postgres", "dev", 2, 2, 2)],
  });
  expect(state.review?.candidates.status).toBe("ready");
  if (state.review?.candidates.status === "ready")
    expect(state.review.candidates.value.map((item) => item.job_id)).toEqual([
      "postgres",
      "worker",
    ]);

  state = draftReducer(state, { type: "addDependency" });
  state = draftReducer(state, { type: "addDependency" });
  const [first, second] = state.review!.dependencies;
  state = draftReducer(state, {
    type: "dependencyJobChanged",
    rowId: first.rowId,
    jobId: "postgres",
    defaultVersion: 2,
  });
  expect(state.review?.dependencies[0].version).toBe(2);
  state = draftReducer(state, {
    type: "dependencyVersionsStarted",
    rowId: first.rowId,
    jobId: "postgres",
  });
  state = draftReducer(state, {
    type: "dependencyVersionsSucceeded",
    rowId: first.rowId,
    jobId: "postgres",
    versions: [summary(2, true), summary(1)],
  });
  state = draftReducer(state, {
    type: "dependencyVersionChanged",
    rowId: first.rowId,
    version: 1,
  });
  expect(state.review?.dependencies[0].version).toBe(1);
  expect(state.review?.dependencies[0].versionSource).toBe("explicit");
  state = draftReducer(state, {
    type: "dependencyVersionsSucceeded",
    rowId: first.rowId,
    jobId: "postgres",
    versions: [summary(2, true)],
  });
  expect(state.review?.dependencies[0].missingVersion).toBe(true);
  expect(incompleteDependency(state.review!)?.rowId).toBe(first.rowId);
  state = draftReducer(state, {
    type: "dependencyVersionChanged",
    rowId: first.rowId,
    version: 2,
  });

  state = draftReducer(state, {
    type: "dependencyJobChanged",
    rowId: second.rowId,
    jobId: "",
    defaultVersion: null,
  });
  expect(incompleteDependency(state.review!)?.rowId).toBe(second.rowId);
  state = draftReducer(state, {
    type: "removeDependency",
    rowId: second.rowId,
  });
  expect(state.review?.dependencies).toHaveLength(1);
});

it("aligns an auto-selected dependency with the fresh default and preserves an explicit choice", () => {
  let state = evaluatedState();
  state = draftReducer(state, {
    type: "jobLookupSucceeded",
    target,
    job: null,
  });
  state = draftReducer(state, { type: "addDependency" });
  const row = state.review!.dependencies[0];
  state = draftReducer(state, {
    type: "dependencyJobChanged",
    rowId: row.rowId,
    jobId: "postgres",
    defaultVersion: 1,
  });
  expect(state.review?.dependencies[0]).toMatchObject({
    version: 1,
    versionSource: "auto",
    versions: { status: "pending" },
  });
  expect(incompleteDependency(state.review!)?.rowId).toBe(row.rowId);
  expect(buildRegistrationPayload(state)).toBeNull();
  state = draftReducer(state, {
    type: "dependencyVersionsSucceeded",
    rowId: row.rowId,
    jobId: "postgres",
    versions: [summary(2, true), summary(1)],
  });
  expect(state.review?.dependencies[0]).toMatchObject({
    version: 2,
    versionSource: "auto",
    missingVersion: false,
    missingJob: false,
  });
  expect(incompleteDependency(state.review!)).toBeNull();
  expect(buildRegistrationPayload(state)).toEqual({
    jobspec: 'job "catalog-api" {}',
    dependencies: [{ job_id: "postgres", version: 2 }],
    reviewed_target: target,
  });

  state = draftReducer(state, {
    type: "dependencyVersionChanged",
    rowId: row.rowId,
    version: 1,
  });
  state = draftReducer(state, {
    type: "dependencyVersionsSucceeded",
    rowId: row.rowId,
    jobId: "postgres",
    versions: [summary(3, true), summary(2), summary(1)],
  });
  expect(state.review?.dependencies[0]).toMatchObject({
    version: 1,
    versionSource: "explicit",
    missingVersion: false,
  });

  state = draftReducer(state, {
    type: "dependencyVersionsSucceeded",
    rowId: row.rowId,
    jobId: "postgres",
    versions: [summary(3, true), summary(2)],
  });
  expect(state.review?.dependencies[0]).toMatchObject({
    version: 1,
    versionSource: "explicit",
    missingVersion: true,
  });
  expect(incompleteDependency(state.review!)?.rowId).toBe(row.rowId);
});

it("blocks submission while dependency versions are pending or failed", () => {
  let state = evaluatedState();
  state = draftReducer(state, {
    type: "jobLookupSucceeded",
    target,
    job: null,
  });
  state = draftReducer(state, { type: "addDependency" });
  const row = state.review!.dependencies[0];
  state = draftReducer(state, {
    type: "dependencyJobChanged",
    rowId: row.rowId,
    jobId: "postgres",
    defaultVersion: 1,
  });
  state = draftReducer(state, {
    type: "incompleteDependency",
    rowId: row.rowId,
  });
  expect(state.review?.incompleteRow).toBe(row.rowId);
  expect(incompleteDependency(state.review!)?.rowId).toBe(row.rowId);
  expect(buildRegistrationPayload(state)).toBeNull();

  state = draftReducer(state, {
    type: "dependencyVersionsFailed",
    rowId: row.rowId,
    jobId: "postgres",
    message: "Lookup failed.",
  });
  expect(incompleteDependency(state.review!)?.rowId).toBe(row.rowId);
  expect(buildRegistrationPayload(state)).toBeNull();

  state = draftReducer(state, {
    type: "dependencyVersionsSucceeded",
    rowId: row.rowId,
    jobId: "postgres",
    versions: [summary(2, true), summary(1)],
  });
  expect(state.review?.dependencies[0]).toMatchObject({
    version: 2,
    versionSource: "auto",
    missingVersion: false,
  });
  expect(state.review?.incompleteRow).toBeNull();
  expect(incompleteDependency(state.review!)).toBeNull();
  expect(buildRegistrationPayload(state)).toEqual({
    jobspec: 'job "catalog-api" {}',
    dependencies: [{ job_id: "postgres", version: 2 }],
    reviewed_target: target,
  });
});

it("aligns only auto-selected dependency rows on prerequisite refresh", () => {
  let state = evaluatedState();
  state = draftReducer(state, {
    type: "jobLookupSucceeded",
    target,
    job: null,
  });
  state = draftReducer(state, {
    type: "candidatesSucceeded",
    target,
    jobs: [job("postgres"), job("worker")],
  });
  state = draftReducer(state, { type: "addDependency" });
  state = draftReducer(state, { type: "addDependency" });
  const [autoRow, explicitRow] = state.review!.dependencies;
  state = draftReducer(state, {
    type: "dependencyJobChanged",
    rowId: autoRow.rowId,
    jobId: "postgres",
    defaultVersion: 1,
  });
  state = draftReducer(state, {
    type: "dependencyVersionsSucceeded",
    rowId: autoRow.rowId,
    jobId: "postgres",
    versions: [summary(2, true), summary(1)],
  });
  state = draftReducer(state, {
    type: "dependencyJobChanged",
    rowId: explicitRow.rowId,
    jobId: "worker",
    defaultVersion: 2,
  });
  state = draftReducer(state, {
    type: "dependencyVersionsSucceeded",
    rowId: explicitRow.rowId,
    jobId: "worker",
    versions: [summary(2, true), summary(1)],
  });
  state = draftReducer(state, {
    type: "dependencyVersionChanged",
    rowId: explicitRow.rowId,
    version: 1,
  });
  expect(state.review?.dependencies[0]).toMatchObject({
    version: 2,
    versionSource: "auto",
  });
  expect(state.review?.dependencies[1]).toMatchObject({
    version: 1,
    versionSource: "explicit",
  });

  state = draftReducer(state, { type: "prerequisiteRefreshStarted" });
  state = draftReducer(state, {
    type: "prerequisiteRefreshSucceeded",
    target,
    jobs: [job("postgres", "dev", 3, 3, 4), job("worker", "dev", 2, 2, 3)],
    versions: {
      postgres: [summary(3, true), summary(2), summary(1)],
      worker: [summary(2, true), summary(1)],
    },
  });
  expect(state.review?.dependencies[0]).toMatchObject({
    version: 3,
    versionSource: "auto",
    missingVersion: false,
  });
  expect(state.review?.dependencies[1]).toMatchObject({
    version: 1,
    versionSource: "explicit",
    missingVersion: false,
  });

  state = draftReducer(state, { type: "prerequisiteRefreshStarted" });
  state = draftReducer(state, {
    type: "prerequisiteRefreshSucceeded",
    target,
    jobs: [job("postgres", "dev", 3, 3, 4), job("worker", "dev", 2, 2, 3)],
    versions: {
      postgres: [summary(3, true)],
      worker: [summary(2, true)],
    },
  });
  expect(state.review?.dependencies[1]).toMatchObject({
    version: 1,
    versionSource: "explicit",
    missingVersion: true,
  });
  expect(incompleteDependency(state.review!)?.rowId).toBe(explicitRow.rowId);
});

it("refreshes auto-selected dependency metadata when candidates report a changed default", () => {
  let state = evaluatedState();
  state = draftReducer(state, {
    type: "jobLookupSucceeded",
    target,
    job: null,
  });
  state = draftReducer(state, {
    type: "candidatesSucceeded",
    target,
    jobs: [job("postgres"), job("worker")],
  });
  state = draftReducer(state, { type: "addDependency" });
  state = draftReducer(state, { type: "addDependency" });
  const [autoRow, explicitRow] = state.review!.dependencies;
  state = draftReducer(state, {
    type: "dependencyJobChanged",
    rowId: autoRow.rowId,
    jobId: "postgres",
    defaultVersion: 1,
  });
  state = draftReducer(state, {
    type: "dependencyVersionsSucceeded",
    rowId: autoRow.rowId,
    jobId: "postgres",
    versions: [summary(1, true)],
  });
  state = draftReducer(state, {
    type: "dependencyJobChanged",
    rowId: explicitRow.rowId,
    jobId: "worker",
    defaultVersion: 1,
  });
  state = draftReducer(state, {
    type: "dependencyVersionsSucceeded",
    rowId: explicitRow.rowId,
    jobId: "worker",
    versions: [summary(1, true)],
  });
  state = draftReducer(state, {
    type: "dependencyVersionChanged",
    rowId: explicitRow.rowId,
    version: 1,
  });

  state = draftReducer(state, {
    type: "candidatesSucceeded",
    target,
    jobs: [job("postgres", "dev", 2, 2, 2), job("worker", "dev", 2, 2, 2)],
  });
  expect(state.review?.dependencies[0]).toMatchObject({
    version: 1,
    versionSource: "auto",
    versions: { status: "pending" },
  });
  expect(state.review?.dependencies[1]).toMatchObject({
    version: 1,
    versionSource: "explicit",
    versions: { status: "ready", value: [summary(1, true)] },
  });
  expect(incompleteDependency(state.review!)?.rowId).toBe(autoRow.rowId);
  expect(buildRegistrationPayload(state)).toBeNull();

  state = draftReducer(state, {
    type: "dependencyVersionsSucceeded",
    rowId: autoRow.rowId,
    jobId: "postgres",
    versions: [summary(2, true), summary(1)],
  });
  expect(state.review?.dependencies[0]).toMatchObject({
    version: 2,
    versionSource: "auto",
    missingVersion: false,
  });
  expect(state.review?.dependencies[1]).toMatchObject({
    version: 1,
    versionSource: "explicit",
  });
  expect(buildRegistrationPayload(state)).toEqual({
    jobspec: 'job "catalog-api" {}',
    dependencies: [
      { job_id: "postgres", version: 2 },
      { job_id: "worker", version: 1 },
    ],
    reviewed_target: target,
  });

  state = draftReducer(state, {
    type: "candidatesSucceeded",
    target,
    jobs: [job("postgres", "dev", 2, 2, 2), job("worker", "dev", 2, 2, 2)],
  });
  expect(state.review?.dependencies[0]).toMatchObject({
    version: 2,
    versions: { status: "ready", value: [summary(2, true), summary(1)] },
  });
});

it("refreshes auto-selected metadata after re-evaluation and conflict recovery", () => {
  let state = evaluatedState();
  state = draftReducer(state, {
    type: "jobLookupSucceeded",
    target,
    job: null,
  });
  state = draftReducer(state, {
    type: "candidatesSucceeded",
    target,
    jobs: [job("postgres"), job("worker")],
  });
  state = draftReducer(state, { type: "addDependency" });
  state = draftReducer(state, { type: "addDependency" });
  const [autoRow, explicitRow] = state.review!.dependencies;
  state = draftReducer(state, {
    type: "dependencyJobChanged",
    rowId: autoRow.rowId,
    jobId: "postgres",
    defaultVersion: 1,
  });
  state = draftReducer(state, {
    type: "dependencyVersionsSucceeded",
    rowId: autoRow.rowId,
    jobId: "postgres",
    versions: [summary(1, true)],
  });
  state = draftReducer(state, {
    type: "dependencyJobChanged",
    rowId: explicitRow.rowId,
    jobId: "worker",
    defaultVersion: 1,
  });
  state = draftReducer(state, {
    type: "dependencyVersionsSucceeded",
    rowId: explicitRow.rowId,
    jobId: "worker",
    versions: [summary(1, true)],
  });
  state = draftReducer(state, {
    type: "dependencyVersionChanged",
    rowId: explicitRow.rowId,
    version: 1,
  });

  state = draftReducer(state, { type: "backToEdit" });
  state = draftReducer(state, { type: "variablesChanged", text: "{}" });
  state = draftReducer(state, { type: "evaluationStarted" });
  state = draftReducer(state, {
    type: "evaluationSucceeded",
    revision: state.revision,
    target,
  });
  state = draftReducer(state, {
    type: "jobLookupSucceeded",
    target,
    job: null,
  });
  expect(state.review?.dependencies[0]).toMatchObject({
    version: 1,
    versionSource: "auto",
    versions: { status: "pending" },
  });
  expect(state.review?.dependencies[1]).toMatchObject({
    version: 1,
    versionSource: "explicit",
    versions: { status: "ready", value: [summary(1, true)] },
  });
  expect(incompleteDependency(state.review!)?.rowId).toBe(autoRow.rowId);
  expect(buildRegistrationPayload(state)).toBeNull();

  state = draftReducer(state, {
    type: "dependencyVersionsSucceeded",
    rowId: autoRow.rowId,
    jobId: "postgres",
    versions: [summary(2, true), summary(1)],
  });
  expect(state.review?.dependencies[0]).toMatchObject({
    version: 2,
    versionSource: "auto",
    missingVersion: false,
  });

  state = draftReducer(state, {
    type: "jobLookupSucceeded",
    target,
    job: job("catalog-api", "dev", 2, 2, 4),
  });
  state = draftReducer(state, { type: "conflictRefreshStarted" });
  state = draftReducer(state, {
    type: "conflictRefreshSucceeded",
    target,
    job: job("catalog-api", "dev", 2, 2, 4),
  });
  expect(state.review?.dependencies[0]).toMatchObject({
    version: 2,
    versionSource: "auto",
    versions: { status: "pending" },
  });
  expect(state.review?.dependencies[1]).toMatchObject({
    version: 1,
    versionSource: "explicit",
    versions: { status: "ready", value: [summary(1, true)] },
  });
  expect(incompleteDependency(state.review!)?.rowId).toBe(autoRow.rowId);
  expect(buildRegistrationPayload(state)).toBeNull();

  state = draftReducer(state, {
    type: "dependencyVersionsSucceeded",
    rowId: autoRow.rowId,
    jobId: "postgres",
    versions: [summary(3, true), summary(2), summary(1)],
  });
  expect(state.review?.dependencies[0]).toMatchObject({
    version: 3,
    versionSource: "auto",
    missingVersion: false,
  });
  expect(buildRegistrationPayload(state)).toEqual({
    jobspec: 'job "catalog-api" {}',
    variables: "{}",
    dependencies: [
      { job_id: "postgres", version: 3 },
      { job_id: "worker", version: 1 },
    ],
    reviewed_target: target,
  });
});

it("preserves failed prerequisite refresh state across row edits and removal", () => {
  let state = evaluatedState();
  state = draftReducer(state, {
    type: "jobLookupSucceeded",
    target,
    job: null,
  });
  state = draftReducer(state, {
    type: "candidatesSucceeded",
    target,
    jobs: [job("postgres"), job("worker")],
  });
  state = draftReducer(state, { type: "addDependency" });
  state = draftReducer(state, { type: "addDependency" });
  const [first, second] = state.review!.dependencies;
  for (const [row, jobId] of [
    [first, "postgres"],
    [second, "worker"],
  ] as const) {
    state = draftReducer(state, {
      type: "dependencyJobChanged",
      rowId: row.rowId,
      jobId,
      defaultVersion: 1,
    });
    state = draftReducer(state, {
      type: "dependencyVersionsSucceeded",
      rowId: row.rowId,
      jobId,
      versions: [summary(1, true)],
    });
  }
  state = draftReducer(state, { type: "prerequisiteRefreshStarted" });
  state = draftReducer(state, {
    type: "prerequisiteRefreshFailed",
    message: "Lookup unavailable.",
  });
  expect(state.review?.dependencyRefresh).toEqual({
    status: "failed",
    message: "Lookup unavailable.",
  });
  expect(buildRegistrationPayload(state)).toBeNull();

  state = draftReducer(state, {
    type: "dependencyVersionChanged",
    rowId: second.rowId,
    version: 1,
  });
  expect(state.review?.dependencyRefresh).toEqual({
    status: "failed",
    message: "Lookup unavailable.",
  });
  expect(buildRegistrationPayload(state)).toBeNull();

  state = draftReducer(state, {
    type: "dependencyJobChanged",
    rowId: second.rowId,
    jobId: "worker",
    defaultVersion: 1,
  });
  expect(state.review?.dependencyRefresh).toEqual({
    status: "failed",
    message: "Lookup unavailable.",
  });
  expect(buildRegistrationPayload(state)).toBeNull();

  state = draftReducer(state, {
    type: "dependencyVersionsSucceeded",
    rowId: second.rowId,
    jobId: "worker",
    versions: [summary(1, true)],
  });
  expect(state.review?.dependencyRefresh).toEqual({
    status: "failed",
    message: "Lookup unavailable.",
  });
  expect(buildRegistrationPayload(state)).toBeNull();

  state = draftReducer(state, {
    type: "removeDependency",
    rowId: first.rowId,
  });
  expect(state.review?.dependencyRefresh).toEqual({
    status: "failed",
    message: "Lookup unavailable.",
  });
  expect(buildRegistrationPayload(state)).toBeNull();

  state = draftReducer(state, { type: "prerequisiteRefreshStarted" });
  state = draftReducer(state, {
    type: "prerequisiteRefreshSucceeded",
    target,
    jobs: [job("worker")],
    versions: { worker: [summary(1, true)] },
  });
  expect(state.review?.dependencyRefresh).toEqual({ status: "idle" });
  expect(buildRegistrationPayload(state)).toEqual({
    jobspec: 'job "catalog-api" {}',
    dependencies: [{ job_id: "worker", version: 1 }],
    reviewed_target: target,
  });
});

it("refreshes missing prerequisites but keeps pins when lookup fails", () => {
  let state = evaluatedState();
  state = draftReducer(state, {
    type: "jobLookupSucceeded",
    target,
    job: null,
  });
  state = draftReducer(state, {
    type: "candidatesSucceeded",
    target,
    jobs: [job("postgres", "dev", 2, 2, 2)],
  });
  state = draftReducer(state, { type: "addDependency" });
  const row = state.review!.dependencies[0];
  state = draftReducer(state, {
    type: "dependencyJobChanged",
    rowId: row.rowId,
    jobId: "postgres",
    defaultVersion: 2,
  });
  state = draftReducer(state, {
    type: "dependencyVersionsSucceeded",
    rowId: row.rowId,
    jobId: "postgres",
    versions: [summary(2, true), summary(1)],
  });
  state = draftReducer(state, {
    type: "dependencyVersionChanged",
    rowId: row.rowId,
    version: 2,
  });
  expect(state.review?.dependencies[0].versionSource).toBe("explicit");
  const before = state;
  state = draftReducer(state, { type: "prerequisiteRefreshStarted" });
  expect(buildRegistrationPayload(state)).toBeNull();
  const failed = draftReducer(state, {
    type: "prerequisiteRefreshFailed",
    message: "Lookup unavailable.",
  });
  expect(buildRegistrationPayload(failed)).toBeNull();
  expect(failed.review?.dependencies[0].missingVersion).toBe(false);
  expect(failed.review?.dependencies[0].version).toBe(2);
  expect(failed.review?.dependencyRefresh).toEqual({
    status: "failed",
    message: "Lookup unavailable.",
  });
  expect(before.review?.dependencies[0].version).toBe(2);

  const refreshed = draftReducer(state, {
    type: "prerequisiteRefreshSucceeded",
    target,
    jobs: [job("postgres", "dev", 1, 1, 3)],
    versions: { postgres: [summary(1, true)] },
  });
  expect(refreshed.review?.dependencies[0]).toMatchObject({
    version: 2,
    versionSource: "explicit",
    missingVersion: true,
    missingJob: false,
  });
  expect(refreshed.review?.candidates).toMatchObject({ status: "ready" });
});

it("fails pending row version loads when prerequisite refresh fails", () => {
  let state = evaluatedState();
  state = draftReducer(state, {
    type: "jobLookupSucceeded",
    target,
    job: null,
  });
  state = draftReducer(state, {
    type: "candidatesSucceeded",
    target,
    jobs: [job("postgres"), job("worker")],
  });
  state = draftReducer(state, { type: "addDependency" });
  state = draftReducer(state, { type: "addDependency" });
  const [pendingRow, readyRow] = state.review!.dependencies;
  state = draftReducer(state, {
    type: "dependencyJobChanged",
    rowId: pendingRow.rowId,
    jobId: "postgres",
    defaultVersion: 1,
  });
  state = draftReducer(state, {
    type: "dependencyJobChanged",
    rowId: readyRow.rowId,
    jobId: "worker",
    defaultVersion: 1,
  });
  state = draftReducer(state, {
    type: "dependencyVersionsSucceeded",
    rowId: readyRow.rowId,
    jobId: "worker",
    versions: [summary(1, true)],
  });
  state = draftReducer(state, { type: "prerequisiteRefreshStarted" });
  const failed = draftReducer(state, {
    type: "prerequisiteRefreshFailed",
    message: "Lookup unavailable.",
  });
  expect(failed.review?.dependencies[0].versions).toEqual({
    status: "failed",
    message: "Lookup unavailable.",
  });
  expect(failed.review?.dependencies[1].versions).toEqual({
    status: "ready",
    value: [summary(1, true)],
  });
});

it("refreshes a concurrent edit, reports default changes and resets promotion", () => {
  let state = evaluatedState();
  state = draftReducer(state, {
    type: "jobLookupSucceeded",
    target,
    job: job("catalog-api", "dev", 1, 2, 4),
  });
  state = draftReducer(state, { type: "promotionChanged", promotion: true });
  expect(state.review?.promotion).toBe(true);
  state = draftReducer(state, { type: "conflictRefreshStarted" });
  expect(state.review?.promotion).toBe(false);
  expect(state.review?.conflictRefresh.status).toBe("pending");
  state = draftReducer(state, {
    type: "conflictRefreshFailed",
    message: "down",
  });
  expect(state.review?.conflictRefresh).toMatchObject({
    status: "failed",
    message: "down",
    previousDefault: 1,
  });
  state = draftReducer(state, {
    type: "conflictRefreshStarted",
    retry: true,
  });
  expect(state.review?.conflictRefresh).toEqual({
    status: "pending",
    previousDefault: 1,
  });
  state = draftReducer(state, {
    type: "conflictRefreshSucceeded",
    target,
    job: job("catalog-api", "dev", 2, 3, 5),
  });
  expect(state.review?.promotion).toBe(false);
  expect(state.review?.staleNotice).toContain(
    "Its default changed from v1 to v2.",
  );
  expect(state.review?.staleNotice).toContain(
    "Promotion was cleared; review the details and choose again.",
  );

  state = draftReducer(state, { type: "conflictRefreshStarted" });
  state = draftReducer(state, {
    type: "conflictRefreshSucceeded",
    target,
    job: null,
  });
  expect(state.review?.staleNotice).toContain("no longer registered");
  expect(state.review?.job).toEqual({ status: "ready", value: null });
});

it("keeps unknown outcomes until success or discard and records inspection targets", () => {
  let state = evaluatedState();
  state = draftReducer(state, {
    type: "jobLookupSucceeded",
    target,
    job: job("catalog-api", "dev", 2, 3, 4),
  });
  const review = state.review!;
  expect(inspectionTargetFor(review)).toEqual({
    namespace: "dev",
    id: "catalog-api",
    version: 2,
  });
  state = draftReducer(state, {
    type: "submissionUncertain",
    inspection: inspectionTargetFor(review),
  });
  expect(state.uncertain).toEqual({
    inspection: { namespace: "dev", id: "catalog-api", version: 2 },
  });
  state = draftReducer(state, {
    type: "variablesChanged",
    text: '{"n":1}',
  });
  expect(state.uncertain).not.toBeNull();
  state = draftReducer(state, { type: "discardDraft" });
  expect(state).toEqual(initialDraft());
  expect(state.uncertain).toBeNull();
});

it("returns rejected input to the definition step and preserves the draft", () => {
  let state = evaluatedState();
  state = draftReducer(state, {
    type: "jobLookupSucceeded",
    target,
    job: null,
  });
  state = draftReducer(state, { type: "labelChanged", label: "keep me" });
  const failure: Failure = {
    category: "validation",
    status: 400,
    code: "invalid_jobspec",
    message: "Check the jobspec.",
    diagnostic: { input: "variables", line: 2, column: 4 },
  };
  state = draftReducer(state, { type: "registrationInputRejected", failure });
  expect(state.step).toBe("definition");
  expect(state.evaluation).toEqual({
    status: "failed",
    revision: state.revision,
    failure,
  });
  expect(state.upload?.text).toBe('job "catalog-api" {}');
  expect(state.review?.label).toBe("keep me");
});
