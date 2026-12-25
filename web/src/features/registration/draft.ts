import type {
  evaluateJob,
  getJob,
  listJobs,
  listVersions,
  RegistrationInput,
} from "../../api";
import type { Failure } from "./failures";

export type JobTarget = Awaited<ReturnType<typeof evaluateJob>>;
export type JobDetail = Awaited<ReturnType<typeof getJob>>;
export type JobSummary = Awaited<ReturnType<typeof listJobs>>[number];
export type VersionSummary = Awaited<ReturnType<typeof listVersions>>[number];

export type LoadState<T> =
  | { status: "idle" }
  | { status: "pending" }
  | { status: "ready"; value: T }
  | { status: "failed"; message: string };

export type DependencyVersionSource = "auto" | "explicit";

export type DependencyRow = {
  rowId: number;
  jobId: string;
  version: number | null;
  versionSource: DependencyVersionSource;
  versions: LoadState<VersionSummary[]>;
  missingJob: boolean;
  missingVersion: boolean;
};

export type InspectionTarget = {
  namespace: string;
  id: string;
  version?: number;
};

export type ReviewState = {
  target: JobTarget;
  job: LoadState<JobDetail | null>;
  candidates: LoadState<JobSummary[]>;
  label: string;
  labelError: string | null;
  promotion: boolean;
  dependencies: DependencyRow[];
  nextRowId: number;
  incompleteRow: number | null;
  dependencyNotice: Failure | null;
  dependencyRefresh:
    | { status: "idle" }
    | { status: "pending" }
    | { status: "failed"; message: string };
  conflictRefresh:
    | { status: "idle" }
    | { status: "pending"; previousDefault?: number }
    | { status: "failed"; message: string; previousDefault?: number };
  staleNotice: string | null;
  pinsResetNotice: string | null;
  submission:
    | { status: "idle" }
    | { status: "pending" }
    | { status: "failed"; failure: Failure };
};

export type DraftState = {
  step: "definition" | "review";
  mode: "upload" | "paste";
  upload: { filename: string; text: string } | null;
  uploadError: string | null;
  uploadPending: boolean;
  pasted: string;
  variables: string;
  revision: number;
  evaluation:
    | { status: "idle" }
    | { status: "pending"; revision: number }
    | { status: "ready"; revision: number; target: JobTarget }
    | { status: "failed"; revision: number; failure: Failure };
  review: ReviewState | null;
  uncertain: { inspection: InspectionTarget } | null;
};

export function initialDraft(): DraftState {
  return {
    step: "definition",
    mode: "upload",
    upload: null,
    uploadError: null,
    uploadPending: false,
    pasted: "",
    variables: "",
    revision: 0,
    evaluation: { status: "idle" },
    review: null,
    uncertain: null,
  };
}

export function activeJobspec(state: DraftState): string | null {
  return state.mode === "upload" ? (state.upload?.text ?? null) : state.pasted;
}

export function isDraftDirty(state: DraftState): boolean {
  return Boolean(
    state.upload ||
    state.uploadPending ||
    state.pasted ||
    state.variables ||
    state.review?.label ||
    state.review?.dependencies.length ||
    state.review?.promotion,
  );
}

function invalidateEvaluation(state: DraftState): DraftState {
  return {
    ...state,
    step: "definition",
    revision: state.revision + 1,
    evaluation: { status: "idle" },
  };
}

function withReview(
  state: DraftState,
  change: (review: ReviewState) => ReviewState,
): DraftState {
  return state.review ? { ...state, review: change(state.review) } : state;
}

function targetMatches(a: JobTarget, b: JobTarget) {
  return (
    a.namespace === b.namespace &&
    a.job_id === b.job_id &&
    a.region === b.region
  );
}

function targetChanged(a: JobTarget | undefined, b: JobTarget) {
  return (
    !a ||
    a.namespace !== b.namespace ||
    a.job_id !== b.job_id ||
    a.region !== b.region
  );
}

function updateRow(
  review: ReviewState,
  rowId: number,
  change: (row: DependencyRow) => DependencyRow,
): ReviewState {
  return {
    ...review,
    incompleteRow: review.incompleteRow === rowId ? null : review.incompleteRow,
    dependencyNotice: null,
    dependencies: review.dependencies.map((row) =>
      row.rowId === rowId ? change(row) : row,
    ),
  };
}

function invalidateAutoVersions(rows: DependencyRow[]): DependencyRow[] {
  return rows.map((row) =>
    row.versionSource === "auto" && row.jobId && row.versions.status === "ready"
      ? {
          ...row,
          versions: { status: "pending" },
          missingJob: false,
          missingVersion: false,
        }
      : row,
  );
}

function refreshAutoVersionsForCandidates(
  rows: DependencyRow[],
  candidatesById: Map<string, JobSummary>,
): DependencyRow[] {
  return rows.map((row) => {
    if (
      row.versionSource !== "auto" ||
      !row.jobId ||
      row.versions.status !== "ready"
    ) {
      return row;
    }
    const candidate = candidatesById.get(row.jobId);
    const cachedDefault = row.versions.value.find(
      (version) => version.is_default,
    )?.version;
    if (
      candidate &&
      candidate.default_version === row.version &&
      cachedDefault === row.version
    ) {
      return row;
    }
    return {
      ...row,
      versions: { status: "pending" },
      missingJob: false,
      missingVersion: false,
    };
  });
}

function reconcileVersion(
  row: DependencyRow,
  versions: VersionSummary[],
): Pick<DependencyRow, "version" | "missingVersion"> {
  const version =
    row.versionSource === "auto"
      ? (versions.find((item) => item.is_default)?.version ?? row.version)
      : row.version;
  return {
    version,
    missingVersion:
      version !== null && !versions.some((item) => item.version === version),
  };
}

function isIncompleteDependency(row: DependencyRow): boolean {
  return (
    !row.jobId ||
    row.version === null ||
    row.versions.status !== "ready" ||
    row.missingJob ||
    row.missingVersion
  );
}

function withDependencies(
  review: ReviewState,
  dependencies: DependencyRow[],
): ReviewState {
  const incompleteRow =
    review.incompleteRow !== null &&
    dependencies.some(
      (row) =>
        row.rowId === review.incompleteRow && isIncompleteDependency(row),
    )
      ? review.incompleteRow
      : null;
  return { ...review, dependencies, incompleteRow };
}

export type DraftAction =
  | { type: "modeChanged"; mode: DraftState["mode"] }
  | { type: "uploadStarted" }
  | { type: "uploadSucceeded"; filename: string; text: string }
  | { type: "uploadRejected"; message: string }
  | { type: "uploadErrorCleared" }
  | { type: "uploadRemoved" }
  | { type: "pastedChanged"; text: string }
  | { type: "variablesChanged"; text: string }
  | { type: "evaluationStarted" }
  | { type: "evaluationSucceeded"; revision: number; target: JobTarget }
  | { type: "evaluationFailed"; revision: number; failure: Failure }
  | { type: "continueToReview" }
  | { type: "backToEdit" }
  | { type: "retryJobLookup" }
  | {
      type: "jobLookupSucceeded";
      target: JobTarget;
      job: JobDetail | null;
    }
  | { type: "jobLookupFailed"; target: JobTarget; message: string }
  | { type: "retryCandidates"; target: JobTarget }
  | { type: "candidatesSucceeded"; target: JobTarget; jobs: JobSummary[] }
  | { type: "candidatesFailed"; target: JobTarget; message: string }
  | { type: "labelChanged"; label: string }
  | { type: "labelInvalid"; message: string }
  | { type: "promotionChanged"; promotion: boolean }
  | { type: "addDependency" }
  | { type: "removeDependency"; rowId: number }
  | {
      type: "dependencyJobChanged";
      rowId: number;
      jobId: string;
      defaultVersion: number | null;
    }
  | { type: "dependencyVersionChanged"; rowId: number; version: number }
  | { type: "dependencyVersionsStarted"; rowId: number; jobId: string }
  | {
      type: "dependencyVersionsSucceeded";
      rowId: number;
      jobId: string;
      versions: VersionSummary[];
    }
  | {
      type: "dependencyVersionsFailed";
      rowId: number;
      jobId: string;
      message: string;
    }
  | { type: "dependencyJobMissing"; rowId: number; jobId: string }
  | { type: "prerequisiteRefreshStarted" }
  | {
      type: "prerequisiteRefreshSucceeded";
      target: JobTarget;
      jobs: JobSummary[];
      versions: Record<string, VersionSummary[] | null>;
    }
  | { type: "prerequisiteRefreshFailed"; message: string }
  | { type: "conflictRefreshStarted"; retry?: boolean }
  | {
      type: "conflictRefreshSucceeded";
      target: JobTarget;
      job: JobDetail | null;
    }
  | { type: "conflictRefreshFailed"; message: string }
  | { type: "incompleteDependency"; rowId: number }
  | { type: "submissionStarted" }
  | { type: "submissionFailed"; failure: Failure }
  | { type: "registrationInputRejected"; failure: Failure }
  | { type: "submissionUncertain"; inspection: InspectionTarget }
  | { type: "discardDraft" };

export function draftReducer(
  state: DraftState,
  action: DraftAction,
): DraftState {
  switch (action.type) {
    case "modeChanged": {
      if (action.mode === state.mode) return state;
      return {
        ...invalidateEvaluation(state),
        mode: action.mode,
        uploadError: null,
        uploadPending: false,
      };
    }
    case "uploadStarted": {
      return {
        ...invalidateEvaluation(state),
        uploadError: null,
        uploadPending: true,
      };
    }
    case "uploadSucceeded": {
      return {
        ...invalidateEvaluation(state),
        upload: { filename: action.filename, text: action.text },
        uploadError: null,
        uploadPending: false,
      };
    }
    case "uploadRejected": {
      return {
        ...invalidateEvaluation(state),
        uploadError: action.message,
        uploadPending: false,
      };
    }
    case "uploadErrorCleared": {
      if (!state.uploadError) return state;
      return { ...state, uploadError: null };
    }
    case "uploadRemoved": {
      if (!state.upload && !state.uploadError && !state.uploadPending)
        return state;
      return {
        ...invalidateEvaluation(state),
        upload: null,
        uploadError: null,
        uploadPending: false,
      };
    }
    case "pastedChanged": {
      if (action.text === state.pasted) return state;
      return { ...invalidateEvaluation(state), pasted: action.text };
    }
    case "variablesChanged": {
      if (action.text === state.variables) return state;
      return { ...invalidateEvaluation(state), variables: action.text };
    }
    case "evaluationStarted": {
      return {
        ...state,
        evaluation: { status: "pending", revision: state.revision },
      };
    }
    case "evaluationSucceeded": {
      if (
        state.evaluation.status !== "pending" ||
        state.evaluation.revision !== action.revision ||
        state.revision !== action.revision
      )
        return state;
      const previous = state.review;
      const changed = targetChanged(previous?.target, action.target);
      const hadPins = Boolean(previous?.dependencies.length);
      const target = action.target;
      const review: ReviewState = {
        target,
        job: { status: "pending" },
        candidates: { status: "pending" },
        label: previous?.label ?? "",
        labelError: null,
        promotion: false,
        dependencies: changed
          ? []
          : invalidateAutoVersions(previous?.dependencies ?? []),
        nextRowId: previous?.nextRowId ?? 1,
        incompleteRow: null,
        dependencyNotice: null,
        dependencyRefresh: { status: "idle" },
        conflictRefresh: { status: "idle" },
        staleNotice: null,
        pinsResetNotice:
          changed && hadPins
            ? "Prerequisites were cleared because the evaluated namespace, job ID or region changed."
            : null,
        submission: { status: "idle" },
      };
      return {
        ...state,
        step: "review",
        evaluation: { status: "ready", revision: action.revision, target },
        review,
      };
    }
    case "evaluationFailed": {
      if (
        state.evaluation.status !== "pending" ||
        state.evaluation.revision !== action.revision ||
        state.revision !== action.revision
      )
        return state;
      return {
        ...state,
        evaluation: {
          status: "failed",
          revision: action.revision,
          failure: action.failure,
        },
      };
    }
    case "continueToReview": {
      if (state.evaluation.status !== "ready" || !state.review) return state;
      return { ...state, step: "review" };
    }
    case "backToEdit": {
      if (state.evaluation.status !== "ready") return state;
      return { ...state, step: "definition" };
    }
    case "retryJobLookup": {
      return withReview(state, (review) => ({
        ...review,
        job: { status: "pending" },
        promotion: false,
      }));
    }
    case "jobLookupSucceeded": {
      return withReview(state, (review) =>
        targetMatches(review.target, action.target)
          ? {
              ...review,
              job: { status: "ready", value: action.job },
              promotion: false,
            }
          : review,
      );
    }
    case "jobLookupFailed": {
      return withReview(state, (review) =>
        targetMatches(review.target, action.target)
          ? {
              ...review,
              job: { status: "failed", message: action.message },
              promotion: false,
            }
          : review,
      );
    }
    case "retryCandidates": {
      return withReview(state, (review) =>
        targetMatches(review.target, action.target)
          ? {
              ...review,
              candidates: { status: "pending" },
              dependencies: invalidateAutoVersions(review.dependencies),
            }
          : review,
      );
    }
    case "candidatesSucceeded": {
      return withReview(state, (review) => {
        if (!targetMatches(review.target, action.target)) return review;
        const jobs = action.jobs
          .filter((job) => job.job_id !== review.target.job_id)
          .sort((a, b) =>
            a.job_id.localeCompare(b.job_id, undefined, {
              sensitivity: "base",
            }),
          );
        const candidatesById = new Map(jobs.map((job) => [job.job_id, job]));
        return withDependencies(
          { ...review, candidates: { status: "ready", value: jobs } },
          refreshAutoVersionsForCandidates(review.dependencies, candidatesById),
        );
      });
    }
    case "candidatesFailed": {
      return withReview(state, (review) =>
        targetMatches(review.target, action.target)
          ? {
              ...review,
              candidates: { status: "failed", message: action.message },
            }
          : review,
      );
    }
    case "labelChanged": {
      return withReview(state, (review) => ({
        ...review,
        label: action.label,
        labelError: null,
      }));
    }
    case "labelInvalid": {
      return withReview(state, (review) => ({
        ...review,
        labelError: action.message,
      }));
    }
    case "promotionChanged": {
      return withReview(state, (review) => {
        if (review.job.status !== "ready" || review.job.value === null)
          return review;
        if (review.conflictRefresh.status !== "idle") return review;
        return { ...review, promotion: action.promotion };
      });
    }
    case "addDependency": {
      return withReview(state, (review) => ({
        ...review,
        dependencyNotice: null,
        incompleteRow: null,
        nextRowId: review.nextRowId + 1,
        dependencies: [
          ...review.dependencies,
          {
            rowId: review.nextRowId,
            jobId: "",
            version: null,
            versionSource: "auto",
            versions: { status: "idle" },
            missingJob: false,
            missingVersion: false,
          },
        ],
      }));
    }
    case "removeDependency": {
      return withReview(state, (review) => ({
        ...review,
        incompleteRow:
          review.incompleteRow === action.rowId ? null : review.incompleteRow,
        dependencyNotice: null,
        dependencies: review.dependencies.filter(
          (row) => row.rowId !== action.rowId,
        ),
      }));
    }
    case "dependencyJobChanged": {
      return withReview(state, (review) =>
        updateRow(review, action.rowId, (row) => ({
          ...row,
          jobId: action.jobId,
          version: action.defaultVersion,
          versionSource: "auto",
          versions: action.jobId ? { status: "pending" } : { status: "idle" },
          missingJob: false,
          missingVersion: false,
        })),
      );
    }
    case "dependencyVersionChanged": {
      return withReview(state, (review) =>
        updateRow(review, action.rowId, (row) => ({
          ...row,
          version: action.version,
          versionSource: "explicit",
          missingVersion: false,
        })),
      );
    }
    case "dependencyVersionsStarted": {
      return withReview(state, (review) => ({
        ...review,
        dependencies: review.dependencies.map((row) =>
          row.rowId === action.rowId && row.jobId === action.jobId
            ? { ...row, versions: { status: "pending" } }
            : row,
        ),
      }));
    }
    case "dependencyVersionsSucceeded": {
      return withReview(state, (review) =>
        withDependencies(
          review,
          review.dependencies.map((row) =>
            row.rowId === action.rowId && row.jobId === action.jobId
              ? {
                  ...row,
                  ...reconcileVersion(row, action.versions),
                  versions: { status: "ready", value: action.versions },
                  missingJob: false,
                }
              : row,
          ),
        ),
      );
    }
    case "dependencyVersionsFailed": {
      return withReview(state, (review) => ({
        ...review,
        dependencies: review.dependencies.map((row) =>
          row.rowId === action.rowId && row.jobId === action.jobId
            ? {
                ...row,
                versions: { status: "failed", message: action.message },
              }
            : row,
        ),
      }));
    }
    case "dependencyJobMissing": {
      return withReview(state, (review) => ({
        ...review,
        dependencies: review.dependencies.map((row) =>
          row.rowId === action.rowId && row.jobId === action.jobId
            ? {
                ...row,
                versions: { status: "ready", value: [] },
                missingJob: true,
                missingVersion: true,
              }
            : row,
        ),
      }));
    }
    case "prerequisiteRefreshStarted": {
      return withReview(state, (review) => ({
        ...review,
        dependencyRefresh: { status: "pending" },
      }));
    }
    case "prerequisiteRefreshSucceeded": {
      return withReview(state, (review) => {
        if (!targetMatches(review.target, action.target)) return review;
        const jobs = action.jobs
          .filter((job) => job.job_id !== review.target.job_id)
          .sort((a, b) =>
            a.job_id.localeCompare(b.job_id, undefined, {
              sensitivity: "base",
            }),
          );
        const candidatesById = new Map(jobs.map((job) => [job.job_id, job]));
        return withDependencies(
          {
            ...review,
            candidates: { status: "ready", value: jobs },
            dependencyRefresh: { status: "idle" },
          },
          review.dependencies.map((row) => {
            if (!row.jobId) return row;
            const job = candidatesById.get(row.jobId);
            const versions = action.versions[row.jobId] ?? null;
            if (!job || versions === null) {
              return {
                ...row,
                versions: { status: "ready", value: [] },
                missingJob: true,
                missingVersion: true,
              };
            }
            return {
              ...row,
              ...reconcileVersion(row, versions),
              versions: { status: "ready", value: versions },
              missingJob: false,
            };
          }),
        );
      });
    }
    case "prerequisiteRefreshFailed": {
      return withReview(state, (review) => ({
        ...review,
        dependencyRefresh: { status: "failed", message: action.message },
        dependencies: review.dependencies.map((row) =>
          row.versions.status === "pending"
            ? {
                ...row,
                versions: { status: "failed", message: action.message },
              }
            : row,
        ),
      }));
    }
    case "conflictRefreshStarted": {
      return withReview(state, (review) => {
        const previous = review.conflictRefresh;
        const previousDefault =
          action.retry &&
          (previous.status === "pending" || previous.status === "failed")
            ? previous.previousDefault
            : review.job.status === "ready" && review.job.value
              ? review.job.value.default_version
              : undefined;
        return {
          ...review,
          promotion: false,
          submission: { status: "idle" },
          conflictRefresh:
            previousDefault === undefined
              ? { status: "pending" }
              : { status: "pending", previousDefault },
        };
      });
    }
    case "conflictRefreshSucceeded": {
      return withReview(state, (review) => {
        if (!targetMatches(review.target, action.target)) return review;
        const previousDefault =
          review.conflictRefresh.status === "pending" ||
          review.conflictRefresh.status === "failed"
            ? review.conflictRefresh.previousDefault
            : undefined;
        let staleNotice: string;
        if (action.job === null) {
          staleNotice =
            "The job is no longer registered. The first version will automatically become the default.";
        } else if (
          previousDefault !== undefined &&
          previousDefault !== action.job.default_version
        ) {
          staleNotice = `The job changed while you were reviewing it. Its default changed from v${previousDefault} to v${action.job.default_version}. Promotion was cleared; review the details and choose again.`;
        } else {
          staleNotice =
            "The job changed while you were reviewing it. Its details were refreshed and promotion was cleared; review the details and choose again.";
        }
        return {
          ...review,
          job: { status: "ready", value: action.job },
          promotion: false,
          conflictRefresh: { status: "idle" },
          staleNotice,
          submission: { status: "idle" },
          dependencies: invalidateAutoVersions(review.dependencies),
        };
      });
    }
    case "conflictRefreshFailed": {
      return withReview(state, (review) => {
        const previousDefault =
          review.conflictRefresh.status === "pending"
            ? review.conflictRefresh.previousDefault
            : review.conflictRefresh.status === "failed"
              ? review.conflictRefresh.previousDefault
              : undefined;
        return {
          ...review,
          promotion: false,
          conflictRefresh:
            previousDefault === undefined
              ? { status: "failed", message: action.message }
              : { status: "failed", message: action.message, previousDefault },
        };
      });
    }
    case "incompleteDependency": {
      return withReview(state, (review) => ({
        ...review,
        incompleteRow: action.rowId,
        dependencyNotice: null,
      }));
    }
    case "submissionStarted": {
      return withReview(state, (review) => ({
        ...review,
        submission: { status: "pending" },
        dependencyNotice: null,
        incompleteRow: null,
        labelError: null,
        staleNotice: null,
      }));
    }
    case "submissionFailed": {
      return withReview(state, (review) => ({
        ...review,
        submission: { status: "failed", failure: action.failure },
        ...(action.failure.category === "dependencies"
          ? { dependencyNotice: action.failure }
          : {}),
      }));
    }
    case "registrationInputRejected": {
      return {
        ...state,
        step: "definition",
        evaluation: {
          status: "failed",
          revision: state.revision,
          failure: action.failure,
        },
        review: state.review
          ? { ...state.review, submission: { status: "idle" } }
          : null,
      };
    }
    case "submissionUncertain": {
      return {
        ...state,
        uncertain: { inspection: action.inspection },
        review: state.review
          ? { ...state.review, submission: { status: "idle" } }
          : null,
      };
    }
    case "discardDraft":
      return initialDraft();
  }
}

export function incompleteDependency(
  review: ReviewState,
): DependencyRow | null {
  return review.dependencies.find(isIncompleteDependency) ?? null;
}

export function buildRegistrationPayload(
  state: DraftState,
): RegistrationInput | null {
  if (state.step !== "review" || state.uploadPending) return null;
  if (
    state.evaluation.status !== "ready" ||
    state.evaluation.revision !== state.revision
  )
    return null;
  const jobspec = activeJobspec(state);
  const review = state.review;
  if (!jobspec || !review || review.job.status !== "ready") return null;
  if (!targetMatches(state.evaluation.target, review.target)) return null;
  if (review.conflictRefresh.status !== "idle") return null;
  if (review.dependencyRefresh.status !== "idle") return null;
  if (incompleteDependency(review)) return null;
  const payload: RegistrationInput = {
    jobspec,
    dependencies: review.dependencies.map((row) => ({
      job_id: row.jobId,
      version: row.version!,
    })),
    reviewed_target: {
      namespace: review.target.namespace,
      job_id: review.target.job_id,
      region: review.target.region,
    },
  };
  if (state.variables.trim()) payload.variables = state.variables;
  if (review.label.trim()) payload.label = review.label.trim();
  if (review.job.value !== null && review.promotion) {
    payload.set_default = true;
    payload.modify_index = review.job.value.modify_index;
  }
  return payload;
}

export function inspectionTargetFor(review: ReviewState): InspectionTarget {
  const existing =
    review.job.status === "ready" && review.job.value ? review.job.value : null;
  return existing
    ? {
        namespace: review.target.namespace,
        id: review.target.job_id,
        version: existing.default_version,
      }
    : { namespace: review.target.namespace, id: review.target.job_id };
}
