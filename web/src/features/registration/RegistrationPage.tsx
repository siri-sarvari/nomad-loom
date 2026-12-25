import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from "react";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Link,
  MenuItem,
  Stack,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useBlocker, useNavigate } from "react-router";
import {
  evaluateJob,
  getJob,
  listJobs,
  listVersions,
  registerJob,
  RegistryError,
  validateVariables,
} from "../../api";
import { invalidateDependentsResources } from "../../resources";
import { CodeEditor, type EditorDiagnostic } from "../../shared/CodeEditor";
import { ConfirmDialog } from "../../shared/ConfirmDialog";
import { useNarrowLayout } from "../../shared/useNarrowLayout";
import type { RegistrationNotice } from "../../shared/registrationNotice";
import { borderVars } from "../../theme/cssVariables";
import { jobUrl, jobsUrl, versionUrl } from "../../urls";
import {
  activeJobspec,
  buildRegistrationPayload,
  draftReducer,
  incompleteDependency,
  initialDraft,
  inspectionTargetFor,
  isDraftDirty,
  type DependencyRow,
  type DraftState,
  type JobDetail,
  type JobSummary,
  type JobTarget,
  type VersionSummary,
} from "./draft";
import {
  evaluationFailure,
  localInputFailure,
  localVariablesFailure,
  registrationFailure,
  type Failure,
} from "./failures";

const POST_REGISTRATION_METADATA_TIMEOUT_MS = 5_000;

function messageOf(error: unknown) {
  return error instanceof Error && error.message
    ? error.message
    : "Registry request failed.";
}

function confirmedNotFound(error: unknown) {
  return (
    error instanceof RegistryError &&
    error.status === 404 &&
    error.code === "job_not_found"
  );
}

function failureLocation(failure: Failure) {
  const diagnostic = failure.diagnostic;
  if (!diagnostic) return null;
  const input = diagnostic.input === "jobspec" ? "Jobspec" : "Variables";
  if (diagnostic.line === undefined) return `The error is in ${input}.`;
  if (diagnostic.column === undefined)
    return `${input} line ${diagnostic.line}.`;
  return `${input} at line ${diagnostic.line}, column ${diagnostic.column}.`;
}

function editorDiagnostic(
  failure: Failure | undefined,
  input: "jobspec" | "variables",
): EditorDiagnostic[] {
  const diagnostic = failure?.diagnostic;
  if (
    !diagnostic ||
    diagnostic.input !== input ||
    diagnostic.line === undefined
  )
    return [];
  return [
    {
      line: diagnostic.line,
      ...(diagnostic.column === undefined ? {} : { column: diagnostic.column }),
      message: failure.message,
    },
  ];
}

function failureDetails(failure: Failure) {
  const location = failureLocation(failure);
  return (
    <>
      <Typography component="span" sx={{ display: "block", fontWeight: 600 }}>
        {failure.message}
      </Typography>
      {failure.detail && (
        <Typography component="span" variant="body2" sx={{ display: "block" }}>
          {failure.detail}
        </Typography>
      )}
      {location && (
        <Typography component="span" variant="body2" sx={{ display: "block" }}>
          {location}
        </Typography>
      )}
    </>
  );
}

async function decodeUpload(file: File) {
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    return {
      ok: false as const,
      message: "Could not read the selected file. Choose it again.",
    };
  }
  try {
    const text = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: true,
    }).decode(bytes);
    return { ok: true as const, text };
  } catch {
    return {
      ok: false as const,
      message:
        "That file is not valid UTF-8 text. Choose a UTF-8 HCL jobspec file.",
    };
  }
}

function StepIndicator({
  step,
  narrow,
}: {
  step: DraftState["step"];
  narrow: boolean;
}) {
  if (narrow) {
    const label =
      step === "definition" ? "Job definition" : "Review and register";
    return (
      <Typography variant="body2" color="text.secondary" component="p">
        Step {step === "definition" ? 1 : 2} of 2: {label}
      </Typography>
    );
  }
  const items = [
    { key: "definition", number: 1, label: "Job definition" },
    { key: "review", number: 2, label: "Review and register" },
  ] as const;
  return (
    <Stack
      component="ol"
      aria-label="Registration steps"
      direction="row"
      spacing={3}
      sx={{
        listStyle: "none",
        m: 0,
        p: 0,
        borderBottom: 1,
        borderColor: "divider",
      }}
    >
      {items.map((item) => {
        const active = step === item.key;
        return (
          <Box
            component="li"
            key={item.key}
            aria-current={active ? "step" : undefined}
            sx={{
              px: 1.5,
              py: 1,
              borderBottomStyle: "solid",
              borderBottomWidth: 2,
              borderBottomColor: active ? "primary.main" : "transparent",
              color: active ? "primary.main" : "text.secondary",
              fontWeight: active ? 600 : 400,
            }}
          >
            {item.number} {item.label}
          </Box>
        );
      })}
    </Stack>
  );
}

function InfoIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <circle
        cx="12"
        cy="12"
        r="9"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      />
      <path
        d="M12 10v7M12 7h.01"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

type VersionChoice = {
  version: number;
  label: string | null;
  isDefault: boolean;
  unavailable: boolean;
};

function versionLabel(choice: VersionChoice) {
  return `v${choice.version}${choice.unavailable ? " (Unavailable)" : ""}${choice.isDefault ? " (Default)" : ""}${choice.label ? ` — ${choice.label}` : ""}`;
}

function DependencyRowEditor({
  row,
  index,
  namespace,
  candidates,
  candidatesReady,
  otherJobs,
  disabled,
  incomplete,
  narrow,
  onJobChange,
  onVersionChange,
  onRetryVersions,
  onRemove,
  rowRef,
}: {
  row: DependencyRow;
  index: number;
  namespace: string;
  candidates: JobSummary[];
  candidatesReady: boolean;
  otherJobs: Set<string>;
  disabled: boolean;
  incomplete: boolean;
  narrow: boolean;
  onJobChange: (
    rowId: number,
    jobId: string,
    defaultVersion: number | null,
  ) => void;
  onVersionChange: (rowId: number, version: number) => void;
  onRetryVersions: (row: DependencyRow) => void;
  onRemove: (rowId: number) => void;
  rowRef: (node: HTMLDivElement | null) => void;
}) {
  const byId = new Map(candidates.map((job) => [job.job_id, job]));
  const candidateIds = candidates.map((job) => job.job_id);
  const optionIds = new Set(candidateIds);
  if (row.jobId) optionIds.add(row.jobId);
  const options = [...optionIds].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: "base" }),
  );
  const loaded = row.versions.status === "ready" ? row.versions.value : [];
  const choices: VersionChoice[] = loaded.map((version) => ({
    version: version.version,
    label: version.label,
    isDefault: version.is_default,
    unavailable: false,
  }));
  if (
    row.versions.status === "ready" &&
    row.version !== null &&
    !choices.some((item) => item.version === row.version)
  ) {
    choices.push({
      version: row.version,
      label: null,
      isDefault: false,
      unavailable: true,
    });
  }
  const versionPlaceholder = !row.jobId
    ? "Choose a job first"
    : row.versions.status === "failed"
      ? "Versions unavailable"
      : row.versions.status === "ready"
        ? "No versions available"
        : "Loading versions…";
  const invalidField =
    incomplete &&
    (!row.jobId || (row.versions.status === "ready" && row.version === null));
  return (
    <Box
      ref={rowRef}
      tabIndex={-1}
      role="group"
      aria-label={`Dependency ${index + 1}`}
      sx={{ py: 1, borderTop: 1, borderColor: "divider" }}
    >
      <Stack
        direction={narrow ? "column" : "row"}
        spacing={1.5}
        useFlexGap
        sx={{ alignItems: narrow ? "stretch" : "flex-start" }}
      >
        <Autocomplete
          options={options}
          value={row.jobId || null}
          onChange={(_, value) => {
            const jobId = typeof value === "string" ? value : "";
            onJobChange(
              row.rowId,
              jobId,
              jobId ? (byId.get(jobId)?.default_version ?? null) : null,
            );
          }}
          openOnFocus
          forcePopupIcon
          autoHighlight={false}
          openText={`Show prerequisite jobs in namespace ${namespace}`}
          closeText="Close prerequisite jobs"
          disabled={disabled || !candidatesReady}
          filterOptions={(available, state) => {
            const search = state.inputValue.toLowerCase();
            return available.filter((option) =>
              option.toLowerCase().includes(search),
            );
          }}
          getOptionLabel={(option) => option}
          isOptionEqualToValue={(option, value) => option === value}
          getOptionDisabled={(option) =>
            otherJobs.has(option) || (candidatesReady && !byId.has(option))
          }
          renderOption={(props, option) => {
            const { key, ...rest } =
              props as React.HTMLAttributes<HTMLLIElement> & {
                key?: string;
              };
            const status = otherJobs.has(option)
              ? "Already added"
              : candidatesReady && !byId.has(option)
                ? "Unavailable"
                : null;
            return (
              <Box
                component="li"
                key={String(key ?? option)}
                {...rest}
                sx={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 2,
                }}
              >
                <span>{option}</span>
                {status && (
                  <Typography
                    component="span"
                    variant="body2"
                    color="text.secondary"
                  >
                    {status}
                  </Typography>
                )}
              </Box>
            );
          }}
          renderInput={(params) => (
            <TextField
              {...params}
              label="Job"
              size="small"
              error={invalidField && !row.jobId}
            />
          )}
          sx={{ flex: narrow ? undefined : "1 1 220px", minWidth: 0 }}
        />
        <TextField
          select
          label="Version"
          size="small"
          value={
            choices.some((choice) => choice.version === row.version)
              ? (row.version ?? "")
              : ""
          }
          onChange={(event) => {
            const next = Number(event.target.value);
            if (Number.isSafeInteger(next) && next > 0) {
              onVersionChange(row.rowId, next);
            }
          }}
          disabled={disabled || !row.jobId || row.versions.status !== "ready"}
          error={invalidField && Boolean(row.jobId)}
          sx={{
            flex: narrow ? undefined : "1 1 150px",
            minWidth: narrow ? undefined : 150,
          }}
        >
          {choices.length === 0 && (
            <MenuItem value="" disabled>
              {versionPlaceholder}
            </MenuItem>
          )}
          {choices.map((choice) => (
            <MenuItem key={choice.version} value={choice.version}>
              {versionLabel(choice)}
            </MenuItem>
          ))}
        </TextField>
        <Button
          type="button"
          color="inherit"
          onClick={() => onRemove(row.rowId)}
          disabled={disabled}
          sx={{ alignSelf: narrow ? "flex-start" : "center", minWidth: 76 }}
        >
          Remove
        </Button>
      </Stack>
      {row.missingJob ? (
        <Typography variant="body2" color="error.main" sx={{ mt: 1 }}>
          Prerequisite job “{row.jobId}” is no longer registered. Choose another
          job or remove this dependency.
        </Typography>
      ) : row.missingVersion ? (
        <Typography variant="body2" color="error.main" sx={{ mt: 1 }}>
          Version v{row.version} of prerequisite “{row.jobId}” is no longer
          registered. Choose another version or remove this dependency.
        </Typography>
      ) : row.versions.status === "failed" ? (
        <Alert
          severity="error"
          sx={{ mt: 1 }}
          action={
            <Button
              type="button"
              color="inherit"
              size="small"
              onClick={() => onRetryVersions(row)}
              disabled={disabled}
            >
              Retry versions
            </Button>
          }
        >
          Could not load versions for “{row.jobId}”. {row.versions.message}
        </Alert>
      ) : row.versions.status === "pending" ? (
        <Typography
          variant="body2"
          color="text.secondary"
          role="status"
          sx={{ mt: 1 }}
        >
          Loading versions for “{row.jobId}”…
        </Typography>
      ) : null}
      {incomplete && row.jobId && row.versions.status !== "ready" && (
        <Typography variant="body2" color="error.main" sx={{ mt: 1 }}>
          {row.versions.status === "failed"
            ? `Retry loading versions for “${row.jobId}”, or remove this dependency.`
            : `Wait for the versions for “${row.jobId}” to load, or remove this dependency.`}
        </Typography>
      )}
      {invalidField && (
        <Typography variant="body2" color="error.main" sx={{ mt: 1 }}>
          Choose a job and an exact version, or remove this dependency.
        </Typography>
      )}
    </Box>
  );
}

export function RegistrationPage() {
  const [draft, dispatch] = useReducer(draftReducer, undefined, initialDraft);
  const navigate = useNavigate();
  const narrow = useNarrowLayout();
  const variablesHelpId = useId();
  const [variablesOpen, setVariablesOpen] = useState(false);
  const [resubmitOpen, setResubmitOpen] = useState(false);
  const [completedNavigation, setCompletedNavigation] = useState<{
    url: string;
    notice: RegistrationNotice;
  } | null>(null);
  const inProgressTitle = useId();
  const inProgressDescription = useId();

  const fileInput = useRef<HTMLInputElement>(null);
  const errorSummary = useRef<HTMLDivElement>(null);
  const stepRegion = useRef<HTMLDivElement>(null);
  const previousStep = useRef(draft.step);
  const jobError = useRef<HTMLDivElement>(null);
  const conflictError = useRef<HTMLDivElement>(null);
  const reviewError = useRef<HTMLDivElement>(null);
  const dependencyNoticeRef = useRef<HTMLDivElement>(null);
  const dependencyRefreshError = useRef<HTMLDivElement>(null);
  const uncertainNotice = useRef<HTMLDivElement>(null);
  const labelInput = useRef<HTMLInputElement>(null);
  const rowRefs = useRef(new Map<number, HTMLDivElement | null>());

  const evaluationSequence = useRef(0);
  const evaluationController = useRef<AbortController | null>(null);
  const evaluationInFlight = useRef(false);
  const uploadSequence = useRef(0);
  const jobSequence = useRef(0);
  const jobController = useRef<AbortController | null>(null);
  const candidatesSequence = useRef(0);
  const candidatesController = useRef<AbortController | null>(null);
  const rowControllers = useRef(new Map<number, AbortController>());
  const prerequisiteSequence = useRef(0);
  const prerequisiteController = useRef<AbortController | null>(null);
  const conflictSequence = useRef(0);
  const conflictController = useRef<AbortController | null>(null);
  const submissionInFlight = useRef(false);
  const submissionPendingRef = useRef(false);
  const allowLeave = useRef(false);
  const dirtyRef = useRef(false);
  const mounted = useRef(true);

  const dirty = isDraftDirty(draft);

  const variablesValidation = useMemo(
    () => validateVariables(draft.variables),
    [draft.variables],
  );

  const evaluation = draft.evaluation;
  const evaluationError =
    evaluation.status === "failed" ? evaluation.failure : undefined;
  const jobspecInvalid = Boolean(
    evaluationError?.diagnostic?.input === "jobspec" ||
    evaluationError?.code === "invalid_input",
  );
  const variablesInvalid =
    !variablesValidation.ok ||
    evaluationError?.diagnostic?.input === "variables";
  const variablesDiagnostics = !variablesValidation.ok
    ? variablesValidation.line === undefined
      ? []
      : [
          {
            line: variablesValidation.line,
            ...(variablesValidation.column === undefined
              ? {}
              : { column: variablesValidation.column }),
            message: variablesValidation.message,
          },
        ]
    : editorDiagnostic(evaluationError, "variables");
  const variablesHelp = !variablesValidation.ok
    ? `${variablesValidation.message}${variablesValidation.line === undefined ? "" : ` Line ${variablesValidation.line}, column ${variablesValidation.column ?? 1}.`}`
    : evaluationError?.diagnostic?.input === "variables"
      ? evaluationError.message
      : "Optional JSON object. Leave blank when no variables are supplied. Numeric values are preserved exactly.";

  const review = draft.review;
  const candidates =
    review?.candidates.status === "ready" ? review.candidates.value : [];
  const submitting = review?.submission.status === "pending";
  const rowDisabled = Boolean(
    submitting ||
    review?.conflictRefresh.status === "pending" ||
    review?.dependencyRefresh.status === "pending",
  );

  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    const locationChanged =
      currentLocation.pathname !== nextLocation.pathname ||
      currentLocation.search !== nextLocation.search;
    if (!locationChanged) return false;
    if (submissionPendingRef.current) return true;
    return !allowLeave.current && dirtyRef.current;
  });
  const blockerRef = useRef(blocker);

  function cancelEvaluation() {
    evaluationSequence.current += 1;
    evaluationController.current?.abort();
    evaluationController.current = null;
    evaluationInFlight.current = false;
  }

  function abortAllRequests() {
    cancelEvaluation();
    uploadSequence.current += 1;
    jobController.current?.abort();
    candidatesController.current?.abort();
    for (const controller of rowControllers.current.values())
      controller.abort();
    rowControllers.current.clear();
    prerequisiteController.current?.abort();
    conflictController.current?.abort();
  }

  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  useEffect(() => {
    blockerRef.current = blocker;
  }, [blocker]);

  useEffect(() => {
    submissionPendingRef.current = submitting;
  }, [submitting]);

  useEffect(() => {
    const rows = rowControllers.current;
    mounted.current = true;
    return () => {
      mounted.current = false;
      evaluationSequence.current += 1;
      uploadSequence.current += 1;
      evaluationController.current?.abort();
      jobController.current?.abort();
      candidatesController.current?.abort();
      for (const controller of rows.values()) controller.abort();
      rows.clear();
      prerequisiteController.current?.abort();
      conflictController.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!completedNavigation || blocker.state !== "unblocked") return;
    dispatch({ type: "discardDraft" });
    navigate(completedNavigation.url, {
      state: { registrationNotice: completedNavigation.notice },
    });
  }, [completedNavigation, blocker.state, navigate]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    if (previousStep.current === draft.step) return;
    previousStep.current = draft.step;
    if (draft.step === "definition" && draft.evaluation.status === "failed")
      return;
    stepRegion.current?.focus();
  }, [draft.step, draft.evaluation.status]);

  useEffect(() => {
    if (draft.step === "definition" && evaluation.status === "failed") {
      errorSummary.current?.focus();
    }
  }, [draft.step, evaluation]);

  useEffect(() => {
    if (review?.job.status === "failed") jobError.current?.focus();
  }, [review?.job]);

  useEffect(() => {
    if (review?.conflictRefresh.status === "failed" || review?.staleNotice)
      conflictError.current?.focus();
  }, [review?.conflictRefresh, review?.staleNotice]);

  useEffect(() => {
    if (
      review?.submission.status === "failed" &&
      review.submission.failure.category !== "dependencies"
    )
      reviewError.current?.focus();
  }, [review?.submission]);

  useEffect(() => {
    if (review?.dependencyNotice) dependencyNoticeRef.current?.focus();
    else if (review?.dependencyRefresh.status === "failed")
      dependencyRefreshError.current?.focus();
  }, [review?.dependencyNotice, review?.dependencyRefresh]);

  useEffect(() => {
    if (draft.uncertain) uncertainNotice.current?.focus();
  }, [draft.uncertain]);

  function loadJob(target: JobTarget, retry: boolean) {
    const sequence = ++jobSequence.current;
    jobController.current?.abort();
    const controller = new AbortController();
    jobController.current = controller;
    if (retry) dispatch({ type: "retryJobLookup" });
    getJob(
      { namespace: target.namespace, id: target.job_id },
      controller.signal,
    )
      .then((job: JobDetail) => {
        if (sequence !== jobSequence.current || controller.signal.aborted)
          return;
        jobController.current = null;
        dispatch({ type: "jobLookupSucceeded", target, job });
      })
      .catch((error: unknown) => {
        if (sequence !== jobSequence.current || controller.signal.aborted)
          return;
        jobController.current = null;
        if (confirmedNotFound(error)) {
          dispatch({ type: "jobLookupSucceeded", target, job: null });
        } else {
          dispatch({
            type: "jobLookupFailed",
            target,
            message: messageOf(error),
          });
        }
      });
  }

  function loadCandidates(target: JobTarget, retry: boolean) {
    const sequence = ++candidatesSequence.current;
    candidatesController.current?.abort();
    const controller = new AbortController();
    candidatesController.current = controller;
    if (retry) dispatch({ type: "retryCandidates", target });
    listJobs(target.namespace, controller.signal)
      .then((jobs) => {
        if (
          sequence !== candidatesSequence.current ||
          controller.signal.aborted
        )
          return;
        candidatesController.current = null;
        dispatch({ type: "candidatesSucceeded", target, jobs });
      })
      .catch((error: unknown) => {
        if (
          sequence !== candidatesSequence.current ||
          controller.signal.aborted
        )
          return;
        candidatesController.current = null;
        dispatch({
          type: "candidatesFailed",
          target,
          message: messageOf(error),
        });
      });
  }

  function rejectLocal(failure: Failure) {
    const revision = draft.revision;
    dispatch({ type: "evaluationStarted" });
    dispatch({ type: "evaluationFailed", revision, failure });
    if (failure.diagnostic?.input === "variables") setVariablesOpen(true);
  }

  function evaluate() {
    if (
      draft.uploadPending ||
      evaluation.status === "pending" ||
      evaluationInFlight.current
    )
      return;
    if (
      evaluation.status === "ready" &&
      evaluation.revision === draft.revision &&
      draft.review &&
      evaluation.target.namespace === draft.review.target.namespace &&
      evaluation.target.job_id === draft.review.target.job_id &&
      evaluation.target.region === draft.review.target.region
    ) {
      dispatch({ type: "continueToReview" });
      return;
    }
    const jobspec = activeJobspec(draft);
    if (jobspec === null || !jobspec.trim()) {
      rejectLocal(
        localInputFailure(
          draft.uploadError
            ? draft.uploadError
            : "Choose an HCL jobspec file or paste a jobspec before evaluating.",
        ),
      );
      return;
    }
    if (!variablesValidation.ok) {
      rejectLocal(
        localVariablesFailure(variablesValidation.message, {
          line: variablesValidation.line,
          column: variablesValidation.column,
        }),
      );
      return;
    }
    const revision = draft.revision;
    const sequence = ++evaluationSequence.current;
    const controller = new AbortController();
    evaluationController.current = controller;
    evaluationInFlight.current = true;
    dispatch({ type: "evaluationStarted" });
    evaluateJob({ jobspec, variables: draft.variables }, controller.signal)
      .then((target: JobTarget) => {
        if (
          sequence !== evaluationSequence.current ||
          controller.signal.aborted
        )
          return;
        evaluationInFlight.current = false;
        evaluationController.current = null;
        dispatch({ type: "evaluationSucceeded", revision, target });
        loadJob(target, false);
        loadCandidates(target, false);
      })
      .catch((error: unknown) => {
        if (
          sequence !== evaluationSequence.current ||
          controller.signal.aborted
        )
          return;
        evaluationInFlight.current = false;
        evaluationController.current = null;
        const failure = evaluationFailure(error);
        if (failure.diagnostic?.input === "variables") setVariablesOpen(true);
        dispatch({
          type: "evaluationFailed",
          revision,
          failure,
        });
      });
  }

  function handleDefinitionSubmit(event: FormEvent) {
    event.preventDefault();
    evaluate();
  }

  async function chooseFile(file: File) {
    const sequence = ++uploadSequence.current;
    cancelEvaluation();
    dispatch({ type: "uploadStarted" });
    const result = await decodeUpload(file);
    if (sequence !== uploadSequence.current || !mounted.current) return;
    if (result.ok) {
      dispatch({
        type: "uploadSucceeded",
        filename: file.name || "jobspec.hcl",
        text: result.text,
      });
    } else {
      dispatch({ type: "uploadRejected", message: result.message });
    }
  }

  function handleFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void chooseFile(file);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    const file = event.dataTransfer.files?.[0];
    if (file) void chooseFile(file);
  }

  function removeUpload() {
    uploadSequence.current += 1;
    cancelEvaluation();
    dispatch({ type: "uploadRemoved" });
  }

  const loadDependencyVersions = useCallback(
    (rowId: number, jobId: string, target: JobTarget, retry: boolean) => {
      rowControllers.current.get(rowId)?.abort();
      const controller = new AbortController();
      rowControllers.current.set(rowId, controller);
      if (retry) dispatch({ type: "dependencyVersionsStarted", rowId, jobId });
      listVersions(
        { namespace: target.namespace, id: jobId },
        controller.signal,
      )
        .then((versions: VersionSummary[]) => {
          if (controller.signal.aborted) return;
          rowControllers.current.delete(rowId);
          dispatch({
            type: "dependencyVersionsSucceeded",
            rowId,
            jobId,
            versions,
          });
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          rowControllers.current.delete(rowId);
          if (confirmedNotFound(error)) {
            dispatch({ type: "dependencyJobMissing", rowId, jobId });
          } else {
            dispatch({
              type: "dependencyVersionsFailed",
              rowId,
              jobId,
              message: messageOf(error),
            });
          }
        });
    },
    [],
  );

  useEffect(() => {
    if (
      !review ||
      review.dependencyRefresh.status === "pending" ||
      review.conflictRefresh.status === "pending"
    )
      return;
    for (const row of review.dependencies) {
      if (
        row.jobId &&
        row.versions.status === "pending" &&
        !rowControllers.current.has(row.rowId)
      ) {
        loadDependencyVersions(row.rowId, row.jobId, review.target, false);
      }
    }
  }, [review, loadDependencyVersions]);

  function changeDependencyJob(
    rowId: number,
    jobId: string,
    defaultVersion: number | null,
  ) {
    const target = review?.target;
    if (!target) return;
    rowControllers.current.get(rowId)?.abort();
    rowControllers.current.delete(rowId);
    dispatch({
      type: "dependencyJobChanged",
      rowId,
      jobId,
      defaultVersion,
    });
    if (jobId) {
      loadDependencyVersions(rowId, jobId, target, false);
    }
  }

  function retryDependencyVersions(row: DependencyRow) {
    const target = review?.target;
    if (!target || !row.jobId) return;
    loadDependencyVersions(row.rowId, row.jobId, target, true);
  }

  async function refreshPrerequisites() {
    if (!review) return;
    for (const controller of rowControllers.current.values())
      controller.abort();
    rowControllers.current.clear();
    const target = review.target;
    const selectedJobs = [
      ...new Set(review.dependencies.map((row) => row.jobId).filter(Boolean)),
    ];
    const sequence = ++prerequisiteSequence.current;
    prerequisiteController.current?.abort();
    const controller = new AbortController();
    prerequisiteController.current = controller;
    dispatch({ type: "prerequisiteRefreshStarted" });
    try {
      const jobs = await listJobs(target.namespace, controller.signal);
      const versions: Record<string, VersionSummary[] | null> = {};
      for (const jobId of selectedJobs) {
        if (!jobs.some((job) => job.job_id === jobId)) {
          versions[jobId] = null;
          continue;
        }
        try {
          versions[jobId] = await listVersions(
            { namespace: target.namespace, id: jobId },
            controller.signal,
          );
        } catch (error) {
          if (confirmedNotFound(error)) {
            versions[jobId] = null;
          } else {
            throw error;
          }
        }
      }
      if (
        sequence !== prerequisiteSequence.current ||
        controller.signal.aborted
      )
        return;
      prerequisiteController.current = null;
      dispatch({
        type: "prerequisiteRefreshSucceeded",
        target,
        jobs,
        versions,
      });
    } catch (error) {
      if (
        sequence !== prerequisiteSequence.current ||
        controller.signal.aborted
      )
        return;
      prerequisiteController.current = null;
      dispatch({
        type: "prerequisiteRefreshFailed",
        message: messageOf(error),
      });
    }
  }

  async function refreshAfterConflict(retry = false) {
    if (!review) return;
    const target = review.target;
    const sequence = ++conflictSequence.current;
    conflictController.current?.abort();
    const controller = new AbortController();
    conflictController.current = controller;
    dispatch({ type: "conflictRefreshStarted", retry });
    try {
      let job: JobDetail | null;
      try {
        job = await getJob(
          { namespace: target.namespace, id: target.job_id },
          controller.signal,
        );
      } catch (error) {
        if (confirmedNotFound(error)) job = null;
        else throw error;
      }
      if (sequence !== conflictSequence.current || controller.signal.aborted)
        return;
      conflictController.current = null;
      dispatch({ type: "conflictRefreshSucceeded", target, job });
      loadCandidates(target, true);
    } catch (error) {
      if (sequence !== conflictSequence.current || controller.signal.aborted)
        return;
      conflictController.current = null;
      dispatch({
        type: "conflictRefreshFailed",
        message: messageOf(error),
      });
    }
  }

  async function submitRegistration() {
    if (!review || submissionInFlight.current) return;
    if (review.conflictRefresh.status !== "idle") return;
    if (review.dependencyRefresh.status !== "idle") return;
    if (review.label.length > 0 && !review.label.trim()) {
      dispatch({
        type: "labelInvalid",
        message: "Enter a label or clear the field.",
      });
      labelInput.current?.focus();
      return;
    }
    const incomplete = incompleteDependency(review);
    if (incomplete) {
      dispatch({ type: "incompleteDependency", rowId: incomplete.rowId });
      rowRefs.current.get(incomplete.rowId)?.focus();
      return;
    }
    const payload = buildRegistrationPayload(draft);
    if (!payload) return;
    const capturedReview = review;
    submissionInFlight.current = true;
    submissionPendingRef.current = true;
    dispatch({ type: "submissionStarted" });
    try {
      const result = await registerJob(payload);
      invalidateDependentsResources();
      if (!mounted.current) return;
      let defaultVersion: number | null = null;
      let defaultUnconfirmed = false;
      try {
        const job = await getJob(
          {
            namespace: result.namespace,
            id: result.job_id,
          },
          undefined,
          POST_REGISTRATION_METADATA_TIMEOUT_MS,
        );
        defaultVersion = job.default_version;
      } catch {
        defaultUnconfirmed = true;
      }
      if (!mounted.current) return;
      submissionInFlight.current = false;
      submissionPendingRef.current = false;
      allowLeave.current = true;
      const url = versionUrl({
        namespace: result.namespace,
        id: result.job_id,
        version: result.version,
      });
      const notice: RegistrationNotice = {
        jobId: result.job_id,
        namespace: result.namespace,
        version: result.version,
        defaultVersion,
        defaultUnconfirmed,
      };
      if (blockerRef.current.state === "blocked") {
        setCompletedNavigation({ url, notice });
        blockerRef.current.reset?.();
        return;
      }
      dispatch({ type: "discardDraft" });
      navigate(url, { state: { registrationNotice: notice } });
    } catch (error) {
      invalidateDependentsResources();
      submissionInFlight.current = false;
      submissionPendingRef.current = false;
      if (!mounted.current) return;
      if (blockerRef.current.state === "blocked") {
        blockerRef.current.reset?.();
      }
      const failure = registrationFailure(error);
      if (failure.category === "index_conflict") {
        void refreshAfterConflict();
        return;
      }
      if (failure.category === "target_mismatch") {
        dispatch({ type: "registrationInputRejected", failure });
        return;
      }
      if (
        failure.category === "validation" &&
        (failure.code === "invalid_jobspec" || failure.diagnostic)
      ) {
        if (failure.diagnostic?.input === "variables") setVariablesOpen(true);
        dispatch({ type: "registrationInputRejected", failure });
        return;
      }
      if (failure.category === "unknown") {
        dispatch({
          type: "submissionUncertain",
          inspection: inspectionTargetFor(capturedReview),
        });
        return;
      }
      if (
        failure.category === "dependencies" &&
        failure.code === "dependency_not_found"
      ) {
        dispatch({ type: "submissionFailed", failure });
        void refreshPrerequisites();
        return;
      }
      dispatch({ type: "submissionFailed", failure });
    }
  }

  function handleReviewSubmit(event: FormEvent) {
    event.preventDefault();
    if (draft.uncertain) {
      setResubmitOpen(true);
      return;
    }
    void submitRegistration();
  }

  function cancelRegistration() {
    if (submitting) return;
    const namespace = review?.target.namespace ?? "default";
    navigate(jobsUrl({ namespace }));
  }

  const target = review?.target;
  const targetReady =
    review?.job.status === "ready" ? review.job.value : undefined;
  const lookupReady = review?.job.status === "ready";
  const isNewJob = lookupReady && targetReady === null;
  const isExistingJob =
    lookupReady && targetReady !== null && targetReady !== undefined;
  const defaultHelp =
    review?.job.status === "pending"
      ? "Job details are loading. The default choice is unavailable until the lookup completes."
      : review?.job.status === "failed"
        ? "The default choice is unavailable until job details load."
        : isNewJob
          ? "The first version of a job automatically becomes the default."
          : "Later registrations preserve the current default unless you choose to make this version the default.";
  const defaultChecked = isNewJob
    ? true
    : isExistingJob
      ? (review?.promotion ?? false)
      : false;
  const defaultDisabled =
    !isExistingJob ||
    Boolean(submitting) ||
    review?.conflictRefresh.status !== "idle";
  const evaluationCurrent =
    evaluation.status === "ready" &&
    evaluation.revision === draft.revision &&
    review !== null &&
    evaluation.target.namespace === review.target.namespace &&
    evaluation.target.job_id === review.target.job_id &&
    evaluation.target.region === review.target.region;
  const registerDisabled =
    Boolean(submitting) ||
    draft.uploadPending ||
    !evaluationCurrent ||
    review?.job.status !== "ready" ||
    review?.conflictRefresh.status !== "idle" ||
    review?.dependencyRefresh.status !== "idle";
  const dependencyFailure =
    review?.submission.status === "failed" &&
    review.submission.failure.category !== "dependencies"
      ? review.submission.failure
      : null;
  const dependencyNotice = review?.dependencyNotice ?? null;
  const incomplete =
    review?.incompleteRow != null
      ? (review.dependencies.find(
          (row) => row.rowId === review.incompleteRow,
        ) ?? null)
      : null;
  const inspection = draft.uncertain?.inspection;
  const inspectionHref = inspection
    ? inspection.version !== undefined
      ? versionUrl({
          namespace: inspection.namespace,
          id: inspection.id,
          version: inspection.version,
        })
      : jobUrl({ namespace: inspection.namespace, id: inspection.id })
    : undefined;

  return (
    <Stack spacing={3}>
      <Stack spacing={1} sx={{ alignItems: narrow ? "stretch" : undefined }}>
        {draft.uncertain && inspectionHref && (
          <Alert
            ref={uncertainNotice}
            tabIndex={-1}
            severity="warning"
            variant="outlined"
            action={
              <Link
                href={inspectionHref}
                target="_blank"
                rel="noopener noreferrer"
                color="inherit"
                underline="always"
              >
                View version history
              </Link>
            }
          >
            Registration may have succeeded. Another submission could create a
            duplicate version. Inspect the registry before submitting again.
          </Alert>
        )}
        <StepIndicator step={draft.step} narrow={narrow} />
      </Stack>

      {draft.step === "definition" ? (
        <Box
          ref={stepRegion}
          tabIndex={-1}
          role="region"
          aria-label="Job definition"
        >
          <Stack
            spacing={2.5}
            component="form"
            onSubmit={handleDefinitionSubmit}
            noValidate
          >
            {evaluation.status === "failed" && (
              <Alert ref={errorSummary} tabIndex={-1} severity="error">
                {failureDetails(evaluation.failure)}
              </Alert>
            )}
            <input
              ref={fileInput}
              type="file"
              tabIndex={-1}
              aria-label="Upload jobspec file"
              onChange={handleFileInputChange}
              style={{
                position: "absolute",
                width: 1,
                height: 1,
                overflow: "hidden",
                opacity: 0,
                clip: "rect(0 0 0 0)",
              }}
            />
            <Stack spacing={1}>
              <Typography variant="h6" component="h2">
                Jobspec
              </Typography>
              <Tabs
                value={draft.mode}
                onChange={(_, value: DraftState["mode"]) => {
                  uploadSequence.current += 1;
                  cancelEvaluation();
                  dispatch({ type: "modeChanged", mode: value });
                }}
                aria-label="Jobspec input mode"
                sx={{ borderBottom: 1, borderColor: "divider" }}
              >
                <Tab value="upload" label="Upload file" />
                <Tab value="paste" label="Paste HCL" />
              </Tabs>
            </Stack>

            {draft.mode === "upload" ? (
              <Stack spacing={1.5}>
                {draft.uploadPending && (
                  <Typography
                    role="status"
                    variant="body2"
                    color="text.secondary"
                  >
                    Reading the selected file…
                  </Typography>
                )}
                {draft.upload ? (
                  <>
                    <Stack
                      direction={narrow ? "column" : "row"}
                      spacing={1}
                      useFlexGap
                      sx={{
                        alignItems: narrow ? "flex-start" : "center",
                        flexWrap: "wrap",
                      }}
                    >
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {draft.upload.filename}
                      </Typography>
                      <Button
                        type="button"
                        variant="outlined"
                        size="small"
                        onClick={() => fileInput.current?.click()}
                      >
                        Replace
                      </Button>
                      <Button
                        type="button"
                        variant="outlined"
                        size="small"
                        onClick={removeUpload}
                      >
                        Remove
                      </Button>
                    </Stack>
                    <CodeEditor
                      label="Uploaded jobspec preview"
                      value={draft.upload.text}
                      readOnly
                      language="hcl"
                      diagnostics={editorDiagnostic(evaluationError, "jobspec")}
                      invalid={jobspecInvalid}
                      minHeight={220}
                    />
                  </>
                ) : (
                  <Box
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={handleDrop}
                    sx={{
                      border: 1,
                      borderStyle: "dashed",
                      borderColor: jobspecInvalid
                        ? "error.main"
                        : borderVars.control,
                      borderRadius: 1,
                      p: 3,
                      textAlign: "center",
                    }}
                  >
                    <Typography sx={{ mb: 1.5 }}>
                      Choose an HCL jobspec file or drop it here.
                    </Typography>
                    <Button
                      type="button"
                      variant="contained"
                      onClick={() => fileInput.current?.click()}
                    >
                      Choose file
                    </Button>
                  </Box>
                )}
                {draft.uploadError && (
                  <Alert
                    severity="error"
                    onClose={() => dispatch({ type: "uploadErrorCleared" })}
                  >
                    {draft.uploadError}
                  </Alert>
                )}
                {draft.upload && (
                  <Box
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={handleDrop}
                    sx={{
                      border: 1,
                      borderStyle: "dashed",
                      borderColor: borderVars.control,
                      borderRadius: 1,
                      p: 1.5,
                      textAlign: "center",
                    }}
                  >
                    <Typography variant="body2" color="text.secondary">
                      Drop another file here to replace the preview.
                    </Typography>
                  </Box>
                )}
              </Stack>
            ) : (
              <Stack spacing={1}>
                <CodeEditor
                  label="HCL jobspec"
                  value={draft.pasted}
                  onChange={(text) => {
                    cancelEvaluation();
                    dispatch({ type: "pastedChanged", text });
                  }}
                  language="hcl"
                  diagnostics={editorDiagnostic(evaluationError, "jobspec")}
                  invalid={jobspecInvalid}
                  minHeight={240}
                />
                {evaluationError?.diagnostic?.input === "jobspec" && (
                  <Typography variant="body2" color="error.main">
                    {evaluationError.message}
                  </Typography>
                )}
              </Stack>
            )}

            <Accordion
              variant="outlined"
              disableGutters
              expanded={variablesOpen}
              onChange={(_, expanded) => setVariablesOpen(expanded)}
              slotProps={{ transition: { timeout: 0 } }}
              sx={{ "&:before": { display: "none" } }}
            >
              <AccordionSummary
                expandIcon={
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                  >
                    <path
                      d="M7 10l5 5 5-5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                }
              >
                <Typography component="span" sx={{ fontWeight: 600 }}>
                  Variables (optional JSON object)
                </Typography>
              </AccordionSummary>
              <AccordionDetails>
                <Stack spacing={1}>
                  <CodeEditor
                    label="Variables JSON"
                    value={draft.variables}
                    onChange={(text) => {
                      cancelEvaluation();
                      dispatch({ type: "variablesChanged", text });
                    }}
                    language="json"
                    diagnostics={variablesDiagnostics}
                    invalid={variablesInvalid}
                    describedBy={variablesHelpId}
                    minHeight={140}
                  />
                  <Typography
                    id={variablesHelpId}
                    variant="body2"
                    color={
                      !variablesValidation.ok || variablesInvalid
                        ? "error.main"
                        : "text.secondary"
                    }
                  >
                    {variablesHelp}
                  </Typography>
                </Stack>
              </AccordionDetails>
            </Accordion>

            <Stack
              direction={narrow ? "column" : "row"}
              spacing={1.5}
              sx={{ justifyContent: "space-between" }}
            >
              <Button
                type="button"
                color="inherit"
                onClick={cancelRegistration}
                disabled={evaluation.status === "pending"}
                fullWidth={narrow}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="contained"
                loading={evaluation.status === "pending"}
                disabled={
                  draft.uploadPending || evaluation.status === "pending"
                }
                fullWidth={narrow}
              >
                Evaluate and continue
              </Button>
            </Stack>
          </Stack>
        </Box>
      ) : (
        review &&
        target && (
          <Box
            ref={stepRegion}
            tabIndex={-1}
            role="region"
            aria-label="Review and register"
          >
            <Stack
              spacing={2.5}
              component="form"
              onSubmit={handleReviewSubmit}
              noValidate
            >
              {dependencyFailure && (
                <Alert ref={reviewError} tabIndex={-1} severity="error">
                  {failureDetails(dependencyFailure)}
                  {dependencyFailure.category === "too_large" && (
                    <>
                      {" "}
                      <Button
                        type="button"
                        color="inherit"
                        size="small"
                        onClick={() => dispatch({ type: "backToEdit" })}
                      >
                        Back to edit
                      </Button>
                    </>
                  )}
                </Alert>
              )}
              <Box component="section" aria-label="Evaluated target">
                <Stack
                  direction={narrow ? "column" : "row"}
                  spacing={1.5}
                  useFlexGap
                  sx={{
                    alignItems: narrow ? "flex-start" : "center",
                    flexWrap: "wrap",
                  }}
                >
                  <Typography
                    variant="h6"
                    component="h2"
                    sx={{ fontWeight: 650 }}
                  >
                    {review.job.status === "pending"
                      ? "Checking job"
                      : review.job.status === "failed"
                        ? "Job lookup unavailable"
                        : isNewJob
                          ? "New job"
                          : "Existing job"}
                  </Typography>
                  <Typography component="span">
                    {target.namespace} / {target.job_id}
                  </Typography>
                  <Typography component="span" color="text.secondary">
                    Region {target.region}
                  </Typography>
                </Stack>
              </Box>

              {review.job.status === "pending" && (
                <Typography role="status" color="text.secondary">
                  Loading job details…
                </Typography>
              )}
              {review.job.status === "failed" && (
                <Alert
                  ref={jobError}
                  tabIndex={-1}
                  severity="error"
                  action={
                    <Button
                      type="button"
                      color="inherit"
                      size="small"
                      onClick={() => loadJob(target, true)}
                    >
                      Retry job details
                    </Button>
                  }
                >
                  Could not load job details. {review.job.message}
                </Alert>
              )}
              {isExistingJob && targetReady && (
                <Typography color="text.secondary">
                  {targetReady.version_count}{" "}
                  {targetReady.version_count === 1
                    ? "registered version"
                    : "registered versions"}
                  . Current default is v{targetReady.default_version}.
                </Typography>
              )}
              {review.conflictRefresh.status === "pending" && (
                <Typography role="status" color="text.secondary">
                  Refreshing job details…
                </Typography>
              )}
              {review.conflictRefresh.status === "failed" && (
                <Alert
                  ref={conflictError}
                  tabIndex={-1}
                  severity="error"
                  action={
                    <Button
                      type="button"
                      color="inherit"
                      size="small"
                      onClick={() => void refreshAfterConflict(true)}
                    >
                      Retry job details
                    </Button>
                  }
                >
                  Could not refresh job details after a concurrent change.{" "}
                  {review.conflictRefresh.message}
                </Alert>
              )}
              {review.staleNotice && (
                <Alert ref={conflictError} tabIndex={-1} severity="warning">
                  {review.staleNotice}
                </Alert>
              )}
              {review.pinsResetNotice && (
                <Alert severity="info">{review.pinsResetNotice}</Alert>
              )}

              <Stack spacing={1.25}>
                <TextField
                  label="Version label"
                  value={review.label}
                  onChange={(event) =>
                    dispatch({
                      type: "labelChanged",
                      label: event.target.value,
                    })
                  }
                  inputRef={labelInput}
                  error={Boolean(review.labelError)}
                  helperText={
                    review.labelError ?? "Optional. Leave blank for no label."
                  }
                  disabled={Boolean(submitting)}
                  size="small"
                  sx={{ maxWidth: narrow ? undefined : 480 }}
                />
                <Stack
                  direction="row"
                  spacing={0.5}
                  useFlexGap
                  sx={{ alignItems: "center", flexWrap: "wrap" }}
                >
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={defaultChecked}
                        disabled={defaultDisabled}
                        onChange={(event) => {
                          if (!isExistingJob) return;
                          dispatch({
                            type: "promotionChanged",
                            promotion: event.target.checked,
                          });
                        }}
                      />
                    }
                    label="Make this version the default"
                  />
                  <Tooltip title={defaultHelp}>
                    <Button
                      type="button"
                      color="inherit"
                      aria-label="About the default version"
                      sx={{ minHeight: 32, minWidth: 32, p: 0.5 }}
                    >
                      <InfoIcon />
                    </Button>
                  </Tooltip>
                </Stack>
                <Typography variant="body2" color="text.secondary">
                  {defaultHelp}
                </Typography>
              </Stack>

              <Box component="section" aria-label="Depends on">
                <Stack spacing={1.25}>
                  <Stack
                    direction="row"
                    spacing={1}
                    sx={{ alignItems: "center", flexWrap: "wrap" }}
                  >
                    <Typography variant="h6" component="h2">
                      Depends on
                    </Typography>
                    <Button
                      type="button"
                      variant="outlined"
                      size="small"
                      onClick={() => dispatch({ type: "addDependency" })}
                      disabled={
                        Boolean(submitting) ||
                        review.candidates.status !== "ready" ||
                        review.candidates.value.length === 0 ||
                        review.dependencyRefresh.status !== "idle"
                      }
                    >
                      Add dependency
                    </Button>
                  </Stack>
                  {dependencyNotice && (
                    <Alert
                      ref={dependencyNoticeRef}
                      tabIndex={-1}
                      severity={
                        dependencyNotice.code === "dependency_not_found"
                          ? "warning"
                          : "error"
                      }
                    >
                      {failureDetails(dependencyNotice)}
                    </Alert>
                  )}
                  {review.dependencyRefresh.status === "failed" && (
                    <Alert
                      ref={dependencyRefreshError}
                      tabIndex={-1}
                      severity="error"
                      action={
                        <Button
                          type="button"
                          color="inherit"
                          size="small"
                          onClick={() => void refreshPrerequisites()}
                        >
                          Retry prerequisites
                        </Button>
                      }
                    >
                      Could not refresh prerequisite choices.{" "}
                      {review.dependencyRefresh.message}
                    </Alert>
                  )}
                  {incomplete && (
                    <Typography variant="body2" color="error.main">
                      Complete the job and version for dependency{" "}
                      {review.dependencies.findIndex(
                        (row) => row.rowId === incomplete.rowId,
                      ) + 1}
                      , or remove that row.
                    </Typography>
                  )}
                  {review.candidates.status === "pending" && (
                    <Typography
                      role="status"
                      variant="body2"
                      color="text.secondary"
                    >
                      Loading prerequisite jobs…
                    </Typography>
                  )}
                  {review.candidates.status === "failed" && (
                    <Alert
                      severity="warning"
                      action={
                        <Button
                          type="button"
                          color="inherit"
                          size="small"
                          onClick={() => loadCandidates(target, true)}
                        >
                          Retry prerequisites
                        </Button>
                      }
                    >
                      Could not load prerequisite jobs.{" "}
                      {review.candidates.message}
                    </Alert>
                  )}
                  {review.candidates.status === "ready" &&
                    review.candidates.value.length === 0 &&
                    review.dependencies.length === 0 && (
                      <Typography variant="body2" color="text.secondary">
                        No other jobs are registered in this namespace. This
                        registration can stand alone.
                      </Typography>
                    )}
                  {review.dependencyRefresh.status === "pending" && (
                    <Typography
                      role="status"
                      variant="body2"
                      color="text.secondary"
                    >
                      Refreshing prerequisite choices…
                    </Typography>
                  )}
                  {review.dependencies.length > 0 && (
                    <Stack spacing={0}>
                      {review.dependencies.map((row, index) => {
                        const otherJobs = new Set(
                          review.dependencies
                            .filter(
                              (other) =>
                                other.rowId !== row.rowId && other.jobId,
                            )
                            .map((other) => other.jobId),
                        );
                        return (
                          <DependencyRowEditor
                            key={row.rowId}
                            row={row}
                            index={index}
                            namespace={target.namespace}
                            candidates={candidates}
                            candidatesReady={
                              review.candidates.status === "ready"
                            }
                            otherJobs={otherJobs}
                            disabled={rowDisabled}
                            incomplete={review.incompleteRow === row.rowId}
                            narrow={narrow}
                            onJobChange={changeDependencyJob}
                            onVersionChange={(rowId, version) =>
                              dispatch({
                                type: "dependencyVersionChanged",
                                rowId,
                                version,
                              })
                            }
                            onRetryVersions={retryDependencyVersions}
                            onRemove={(rowId) =>
                              dispatch({ type: "removeDependency", rowId })
                            }
                            rowRef={(node) => {
                              if (node) rowRefs.current.set(row.rowId, node);
                              else rowRefs.current.delete(row.rowId);
                            }}
                          />
                        );
                      })}
                    </Stack>
                  )}
                </Stack>
              </Box>

              <Typography>Registration does not start workloads.</Typography>

              <Stack
                direction={narrow ? "column" : "row"}
                spacing={1.5}
                sx={{ justifyContent: "space-between" }}
              >
                <Button
                  type="button"
                  color="inherit"
                  onClick={() => dispatch({ type: "backToEdit" })}
                  disabled={
                    Boolean(submitting) ||
                    review.conflictRefresh.status === "pending"
                  }
                  fullWidth={narrow}
                >
                  Back to edit
                </Button>
                <Button
                  type="submit"
                  variant="contained"
                  loading={Boolean(submitting)}
                  disabled={Boolean(registerDisabled)}
                  fullWidth={narrow}
                >
                  {draft.uncertain ? "Submit again" : "Register version"}
                </Button>
              </Stack>
            </Stack>
          </Box>
        )
      )}

      <Dialog
        open={blocker.state === "blocked" && Boolean(submitting)}
        aria-labelledby={inProgressTitle}
        aria-describedby={inProgressDescription}
        onClose={() => blocker.reset?.()}
        fullWidth
        maxWidth="sm"
        slotProps={{ paper: { sx: { m: 2, width: "calc(100% - 32px)" } } }}
      >
        <DialogTitle id={inProgressTitle}>Registration in progress</DialogTitle>
        <DialogContent id={inProgressDescription}>
          Wait for the registration response before leaving. The request may
          still register a version even if you leave, and this page is where you
          will see whether it succeeded.
        </DialogContent>
        <DialogActions>
          <Button autoFocus onClick={() => blocker.reset?.()}>
            Stay here
          </Button>
        </DialogActions>
      </Dialog>
      <ConfirmDialog
        open={blocker.state === "blocked" && !submitting}
        title="Discard registration draft?"
        action="Discard draft"
        onCancel={() => blocker.reset?.()}
        onConfirm={() => {
          abortAllRequests();
          dispatch({ type: "discardDraft" });
          blocker.proceed?.();
        }}
      >
        Your jobspec, variables, label and prerequisite selections will be lost.
      </ConfirmDialog>
      <ConfirmDialog
        open={resubmitOpen}
        title="Submit registration again?"
        action="Submit again"
        onCancel={() => setResubmitOpen(false)}
        onConfirm={() => {
          setResubmitOpen(false);
          void submitRegistration();
        }}
      >
        The previous registration may have succeeded. Submitting again could
        create a duplicate version. Inspect the registry before resubmitting if
        you are unsure.
      </ConfirmDialog>
    </Stack>
  );
}
