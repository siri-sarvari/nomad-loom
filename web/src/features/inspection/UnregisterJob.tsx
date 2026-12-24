import { useEffect, useId, useRef, useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Menu,
  MenuItem,
  Stack,
  Typography,
} from "@mui/material";
import { useBlocker, useNavigate, useRevalidator } from "react-router";
import {
  getJob,
  listDependents,
  RegistryError,
  unregisterJob,
} from "../../api";
import type { Dependent, JobDetail } from "../../loaders";
import { ConfirmDialog } from "../../shared/ConfirmDialog";
import { IncomingReferencesTable } from "../../shared/IncomingReferencesTable";
import type { RemovalNotice } from "../../shared/removalNotice";
import { jobsUrl } from "../../urls";

type Target = { namespace: string; id: string };
type RecoveryReason = "conflict" | "references" | "unknown";
type Phase =
  | { kind: "checking" }
  | { kind: "ready"; job: JobDetail; blockers: Dependent[] }
  | { kind: "missing" }
  | { kind: "failed"; message: string; reason: RecoveryReason | null }
  | { kind: "submitting"; job: JobDetail };

function messageOf(error: unknown) {
  return error instanceof Error && error.message
    ? error.message
    : "Registry request failed.";
}

function isJobNotFound(error: unknown) {
  return (
    error instanceof RegistryError &&
    error.status === 404 &&
    error.code === "job_not_found"
  );
}

function isIndexConflict(error: unknown) {
  return (
    error instanceof RegistryError &&
    error.outcome === "rejected" &&
    error.status === 409 &&
    error.code === "modify_index_conflict"
  );
}

function isJobReferenced(error: unknown) {
  return (
    error instanceof RegistryError &&
    error.outcome === "rejected" &&
    error.status === 409 &&
    error.code === "job_referenced"
  );
}

function isUnknownOutcome(error: unknown) {
  return error instanceof RegistryError && error.outcome === "unknown";
}

function pendingWarning(reason: RecoveryReason) {
  if (reason === "unknown")
    return "The removal outcome is uncertain. Refreshing the latest job details and incoming references…";
  if (reason === "references")
    return "Another registered version now references this job. Refreshing the latest job details and incoming references…";
  return "The job changed before it could be removed. Refreshing the latest job details and incoming references…";
}

function checkedWarning(reason: RecoveryReason, blockers: Dependent[]): string {
  if (reason === "unknown")
    return blockers.length > 0
      ? "The removal may not have completed, and another registered version now references this job. Review the updated blockers."
      : "The removal may not have completed. The latest job details are shown. Check them and confirm again only if you still want to unregister the job.";
  if (blockers.length > 0)
    return reason === "references"
      ? "A new reference blocks removal. Another registered version now references this job. Review the updated blockers."
      : "The job changed before it could be removed. Another registered version now references this job, so removal is blocked. Review the updated blockers.";
  return reason === "references"
    ? "The latest removal eligibility is shown. Review it and confirm again to unregister the job."
    : "The job changed before it could be removed. The latest namespace, job ID, version count and incoming references are shown. Review them and confirm again to unregister the job.";
}

export function UnregisterJob({ target, q }: { target: Target; q: string }) {
  const navigate = useNavigate();
  const revalidator = useRevalidator();
  const identity = `${target.namespace}\u0000${target.id}`;
  const menuId = useId();
  const menuButtonId = useId();
  const inProgressTitle = useId();
  const inProgressDescription = useId();
  const actionsButton = useRef<HTMLButtonElement>(null);
  const warningNotice = useRef<HTMLDivElement>(null);
  const writeErrorNotice = useRef<HTMLDivElement>(null);
  const checkErrorNotice = useRef<HTMLDivElement>(null);
  const missingNotice = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  const identityRef = useRef(identity);
  const mounted = useRef(true);
  const controller = useRef<AbortController | null>(null);
  const attempt = useRef(0);
  const writeInFlight = useRef(false);
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: "checking" });
  const [warning, setWarning] = useState<string | null>(null);
  const [writeError, setWriteError] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [completedRemoval, setCompletedRemoval] = useState<{
    url: string;
    notice: RemovalNotice;
  } | null>(null);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (!writeInFlight.current) return false;
    return (
      currentLocation.pathname !== nextLocation.pathname ||
      currentLocation.search !== nextLocation.search
    );
  });
  const blockerRef = useRef(blocker);
  const blocked = blocker.state === "blocked";

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      attempt.current += 1;
      controller.current?.abort();
      controller.current = null;
    };
  }, []);

  useEffect(() => {
    identityRef.current = identity;
  }, [identity]);

  useEffect(() => {
    if (!open && restoreFocus.current) {
      restoreFocus.current = false;
      actionsButton.current?.focus();
    }
  }, [open]);

  useEffect(() => {
    if (warning) warningNotice.current?.focus();
  }, [warning]);

  useEffect(() => {
    if (writeError) writeErrorNotice.current?.focus();
  }, [writeError]);

  useEffect(() => {
    if (phase.kind === "failed" && !warning) checkErrorNotice.current?.focus();
  }, [phase.kind, warning]);

  useEffect(() => {
    if (phase.kind === "missing" && !warning) missingNotice.current?.focus();
  }, [phase.kind, warning]);

  useEffect(() => {
    blockerRef.current = blocker;
  }, [blocker]);

  useEffect(() => {
    if (!writing && blocked) blocker.reset?.();
  }, [writing, blocked, blocker]);

  useEffect(() => {
    if (!completedRemoval || blocker.state === "blocked") return;
    navigate(completedRemoval.url, {
      replace: true,
      state: { removalNotice: completedRemoval.notice },
    });
  }, [completedRemoval, blocker.state, navigate]);

  function endWrite() {
    writeInFlight.current = false;
    if (mounted.current) setWriting(false);
  }

  function finishRemoval() {
    const notice: RemovalNotice = {
      jobId: target.id,
      namespace: target.namespace,
    };
    attempt.current += 1;
    controller.current?.abort();
    controller.current = null;
    setOpen(false);
    setPhase({ kind: "checking" });
    setWarning(null);
    setWriteError(null);
    const url = jobsUrl({ namespace: target.namespace, q });
    if (blockerRef.current.state === "blocked") {
      setCompletedRemoval({ url, notice });
      blockerRef.current.reset?.();
      return;
    }
    navigate(url, { replace: true, state: { removalNotice: notice } });
  }

  function leaveMissingJob() {
    attempt.current += 1;
    controller.current?.abort();
    controller.current = null;
    setOpen(false);
    setPhase({ kind: "checking" });
    setWarning(null);
    setWriteError(null);
    navigate(jobsUrl({ namespace: target.namespace, q }), { replace: true });
  }

  function runCheck(reason: RecoveryReason | null) {
    controller.current?.abort();
    const nextController = new AbortController();
    controller.current = nextController;
    const requestAttempt = ++attempt.current;
    const requestedIdentity = identity;
    setWriteError(null);
    setPhase({ kind: "checking" });
    setWarning(reason === null ? null : pendingWarning(reason));
    const cancelled = () =>
      !mounted.current ||
      nextController.signal.aborted ||
      requestAttempt !== attempt.current ||
      identityRef.current !== requestedIdentity;

    void (async () => {
      let next: Phase;
      let nextWarning: string | null;
      try {
        const job = await getJob(target, nextController.signal);
        if (cancelled()) return;
        const blockers = await listDependents(target, nextController.signal);
        next = { kind: "ready", job, blockers };
        nextWarning = reason === null ? null : checkedWarning(reason, blockers);
      } catch (error) {
        if (cancelled()) return;
        if (isJobNotFound(error)) {
          if (reason === "unknown") {
            finishRemoval();
            return;
          }
          next = { kind: "missing" };
          nextWarning =
            reason === null
              ? null
              : "The job is no longer registered. It may have been removed before this request completed.";
        } else {
          next = { kind: "failed", message: messageOf(error), reason };
          nextWarning =
            reason === "unknown"
              ? "The removal may have succeeded, but the latest job details could not be refreshed. Check the registry before trying again."
              : reason === null
                ? null
                : "The latest removal eligibility could not be refreshed. Check the registry before trying again.";
        }
      }
      if (cancelled()) return;
      controller.current = null;
      setPhase(next);
      setWarning(nextWarning);
    })();
  }

  function openDialog() {
    setMenuAnchor(null);
    restoreFocus.current = false;
    setOpen(true);
    runCheck(null);
  }

  function closeDialog() {
    if (writeInFlight.current) return;
    const wasMissing = phase.kind === "missing";
    attempt.current += 1;
    controller.current?.abort();
    controller.current = null;
    restoreFocus.current = true;
    setOpen(false);
    setPhase({ kind: "checking" });
    setWarning(null);
    setWriteError(null);
    if (wasMissing) void revalidator.revalidate();
  }

  async function confirmUnregister() {
    if (phase.kind === "missing") {
      leaveMissingJob();
      return;
    }
    if (
      phase.kind !== "ready" ||
      phase.blockers.length > 0 ||
      writeInFlight.current
    )
      return;
    const reviewedJob = phase.job;
    if (
      reviewedJob.namespace !== target.namespace ||
      reviewedJob.job_id !== target.id
    ) {
      runCheck(null);
      return;
    }
    writeInFlight.current = true;
    setWriting(true);
    setWriteError(null);
    setWarning(null);
    setPhase({ kind: "submitting", job: reviewedJob });
    let succeeded = false;
    let failure: unknown;
    try {
      await unregisterJob(target, reviewedJob.modify_index);
      succeeded = true;
    } catch (error) {
      failure = error;
    }
    endWrite();
    if (!mounted.current) return;
    if (succeeded) {
      finishRemoval();
      return;
    }
    if (isUnknownOutcome(failure)) {
      runCheck("unknown");
      return;
    }
    if (isIndexConflict(failure)) {
      runCheck("conflict");
      return;
    }
    if (isJobReferenced(failure)) {
      runCheck("references");
      return;
    }
    if (isJobNotFound(failure)) {
      setPhase({ kind: "missing" });
      setWarning(
        "The job is no longer registered. It may have been removed before this request completed.",
      );
      return;
    }
    setPhase({ kind: "ready", job: reviewedJob, blockers: [] });
    setWriteError(messageOf(failure));
  }

  const blockers =
    phase.kind === "ready" && phase.blockers.length > 0 ? phase.blockers : null;
  const summaryJob =
    phase.kind === "ready" || phase.kind === "submitting" ? phase.job : null;
  const missing = phase.kind === "missing";
  const confirmDisabled = missing
    ? false
    : !(phase.kind === "ready" && phase.blockers.length === 0);
  const submitting = phase.kind === "submitting";

  let content;
  if (phase.kind === "checking") {
    content = (
      <Typography role="status">
        Checking whether {target.id} can be unregistered from namespace{" "}
        {target.namespace}…
      </Typography>
    );
  } else if (phase.kind === "failed") {
    content = (
      <Alert
        ref={checkErrorNotice}
        tabIndex={-1}
        severity="error"
        action={
          <Button color="inherit" onClick={() => runCheck(phase.reason)}>
            Retry
          </Button>
        }
      >
        Could not check whether {target.id} can be unregistered. {phase.message}
      </Alert>
    );
  } else if (phase.kind === "missing") {
    content = (
      <Alert ref={missingNotice} tabIndex={-1} severity="warning">
        Job {target.id} is no longer registered in namespace {target.namespace}.
        Return to Jobs to refresh the registry.
      </Alert>
    );
  } else if (blockers) {
    content = (
      <Stack spacing={1.5}>
        <Alert severity="warning">
          <Typography
            component="span"
            sx={{ display: "block", fontWeight: 600 }}
          >
            {target.id} cannot be unregistered because other registered versions
            still reference it.
          </Typography>
          <Typography
            component="span"
            variant="body2"
            sx={{ display: "block" }}
          >
            Every incoming reference blocks removal, including references from
            non-default consumer versions. Remove or change those consumer
            versions first. Loom never removes consumers or stops workloads
            automatically.
          </Typography>
        </Alert>
        <IncomingReferencesTable
          namespace={target.namespace}
          jobId={target.id}
          q={q}
          references={blockers}
        />
      </Stack>
    );
  } else if (summaryJob) {
    const count = summaryJob.version_count;
    const removalSummary =
      count === 1
        ? "Removing this job permanently deletes its only registered version and its original inputs. This cannot be undone."
        : `Removing this job permanently deletes all ${count} registered versions and their original inputs. This cannot be undone.`;
    content = (
      <Stack spacing={1.5}>
        <Stack spacing={0.5}>
          <Typography>Namespace: {summaryJob.namespace}</Typography>
          <Typography>Job ID: {summaryJob.job_id}</Typography>
          <Typography>Registered versions: {count}</Typography>
        </Stack>
        <Alert severity="warning">{removalSummary}</Alert>
        <Alert severity="warning">
          This development build cannot verify whether a Nomad job is running.
          Unregistering removes only the registered definitions and does not
          stop workloads.
        </Alert>
      </Stack>
    );
  }

  return (
    <>
      <Button
        ref={actionsButton}
        id={menuButtonId}
        type="button"
        size="small"
        variant="outlined"
        color="inherit"
        aria-haspopup="menu"
        aria-expanded={menuAnchor !== null ? true : undefined}
        aria-controls={menuAnchor !== null ? menuId : undefined}
        onClick={(event) => setMenuAnchor(event.currentTarget)}
        endIcon={
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            aria-hidden="true"
            focusable="false"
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
        Actions
      </Button>
      <Menu
        id={menuId}
        anchorEl={menuAnchor}
        open={menuAnchor !== null}
        onClose={() => setMenuAnchor(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{ list: { "aria-labelledby": menuButtonId } }}
      >
        <MenuItem onClick={openDialog}>Unregister job</MenuItem>
      </Menu>
      {open && (
        <ConfirmDialog
          open={!blocked}
          title={missing ? "Job not found" : "Unregister job?"}
          action={missing ? "Return to Jobs" : "Unregister job"}
          pending={submitting}
          confirmDisabled={confirmDisabled}
          onCancel={closeDialog}
          onConfirm={() => void confirmUnregister()}
        >
          <Stack spacing={1.5}>
            {warning && (
              <Alert
                ref={warningNotice}
                tabIndex={-1}
                severity="warning"
                sx={{ mt: 0.5 }}
              >
                {warning}
              </Alert>
            )}
            {writeError && (
              <Alert
                ref={writeErrorNotice}
                tabIndex={-1}
                severity="error"
                sx={{ mt: 0.5 }}
              >
                {writeError}
              </Alert>
            )}
            {content}
          </Stack>
        </ConfirmDialog>
      )}
      <Dialog
        open={blocked}
        aria-labelledby={inProgressTitle}
        aria-describedby={inProgressDescription}
        onClose={() => blocker.reset?.()}
        fullWidth
        maxWidth="sm"
        slotProps={{ paper: { sx: { m: 2, width: "calc(100% - 32px)" } } }}
      >
        <DialogTitle id={inProgressTitle}>Removal in progress</DialogTitle>
        <DialogContent id={inProgressDescription}>
          Wait for the registry response before leaving. The removal may still
          complete even if you leave, and this page is where you will see
          whether it succeeded.
        </DialogContent>
        <DialogActions>
          <Button autoFocus onClick={() => blocker.reset?.()}>
            Stay here
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
