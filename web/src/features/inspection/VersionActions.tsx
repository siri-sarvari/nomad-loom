import {
  useEffect,
  useReducer,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  Alert,
  Box,
  Button,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useRevalidator } from "react-router";
import { RegistryError, setDefault, setLabel } from "../../api";
import type { JobDetail, VersionDetail } from "../../loaders";
import { AutoDismissNotice } from "../../shared/AutoDismissNotice";
import { ConfirmDialog } from "../../shared/ConfirmDialog";
import { useNarrowLayout } from "../../shared/useNarrowLayout";
import { focusWithReveal, focusWithoutScroll } from "../../shared/viewport";
import { VersionIdentity } from "../../shared/VersionMetadata";
import {
  useInspectionWriteNavigation,
  type InspectionWriteKind,
  type InspectionWriteToken,
} from "./writeNavigation";

type Target = { namespace: string; id: string };
type LabelAction = "save" | "remove";
type RefreshReason = "conflict" | "unknown";

type LabelConflict = {
  reason: RefreshReason;
  action: LabelAction;
  jobAtFailure: JobDetail;
};

type DefaultFlow = {
  phase: "confirming" | "submitting" | "refreshing";
  index: number;
  currentDefault: number;
  proposedVersion: number;
  jobAtFailure?: JobDetail;
  reason?: RefreshReason;
  error?: string;
};

function messageOf(error: unknown) {
  return error instanceof Error && error.message
    ? error.message
    : "Registry request failed.";
}

function isIndexConflict(error: unknown) {
  return (
    error instanceof RegistryError && error.code === "modify_index_conflict"
  );
}

function isUnknownOutcome(error: unknown) {
  return error instanceof RegistryError && error.outcome === "unknown";
}

type RecoverySnapshot = {
  jobAtFailure: JobDetail;
  job: JobDetail;
  detail: VersionDetail;
};

function recoverySnapshotReducer(
  current: RecoverySnapshot | null,
  next: RecoverySnapshot | null,
) {
  if (next === null) return current === null ? current : null;
  if (
    current &&
    current.jobAtFailure === next.jobAtFailure &&
    current.job === next.job &&
    current.detail === next.detail
  )
    return current;
  return next;
}

function useRecoverySnapshot(
  jobAtFailure: JobDetail | null,
  job: JobDetail,
  detail: VersionDetail | null,
  refreshFailure: string | null,
) {
  const [snapshot, remember] = useReducer(recoverySnapshotReducer, null);
  useEffect(() => {
    if (!jobAtFailure) {
      if (snapshot) remember(null);
      return;
    }
    if (snapshot && snapshot.jobAtFailure === jobAtFailure) return;
    if (job !== jobAtFailure && detail !== null && refreshFailure === null) {
      remember({ jobAtFailure, job, detail });
    }
  }, [jobAtFailure, job, detail, refreshFailure, snapshot]);
  return snapshot && jobAtFailure && snapshot.jobAtFailure === jobAtFailure
    ? snapshot
    : null;
}

export function VersionActions({
  target,
  job,
  version,
  detail,
  refreshFailure,
  staleRefreshAvailable,
  versionMissing,
  onRetryRefresh,
  onFocusSelectedVersion,
}: {
  target: Target;
  job: JobDetail;
  version: number;
  detail: VersionDetail | null;
  refreshFailure: string | null;
  staleRefreshAvailable: boolean;
  versionMissing: boolean;
  onRetryRefresh: () => void;
  onFocusSelectedVersion: () => void;
}) {
  const revalidator = useRevalidator();
  const writes = useInspectionWriteNavigation();
  const narrow = useNarrowLayout();
  const mounted = useRef(true);
  const writeToken = useRef<InspectionWriteToken | null>(null);
  const labelInput = useRef<HTMLInputElement>(null);
  const labelTrigger = useRef<HTMLButtonElement>(null);
  const labelConflictNotice = useRef<HTMLDivElement>(null);
  const labelWriteErrorNotice = useRef<HTMLDivElement>(null);
  const defaultWarning = useRef<HTMLDivElement>(null);
  const defaultError = useRef<HTMLDivElement>(null);
  const focusLabelTrigger = useRef(false);
  const focusLabelAfterRefresh = useRef(false);
  const focusSelectedAfterDefault = useRef(false);
  const [labelEditing, setLabelEditing] = useState(false);
  const [labelDraft, setLabelDraft] = useState("");
  const [labelIndex, setLabelIndex] = useState(job.modify_index);
  const [labelFieldError, setLabelFieldError] = useState<string | null>(null);
  const [labelWriteError, setLabelWriteError] = useState<string | null>(null);
  const [labelPending, setLabelPending] = useState<LabelAction | null>(null);
  const [labelConflict, setLabelConflict] = useState<LabelConflict | null>(
    null,
  );
  const [defaultFlow, setDefaultFlow] = useState<DefaultFlow | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const navigationBlocked = writes.navigationBlocked;
  const removalPending = writes.pendingKind === "removal";

  const refreshing = revalidator.state === "loading";
  const labelRecovery = useRecoverySnapshot(
    labelConflict?.jobAtFailure ?? null,
    job,
    detail,
    refreshFailure,
  );
  const defaultRecovery = useRecoverySnapshot(
    defaultFlow?.jobAtFailure ?? null,
    job,
    detail,
    refreshFailure,
  );
  const labelLiveRefreshed = Boolean(
    labelConflict &&
    job !== labelConflict.jobAtFailure &&
    detail !== null &&
    refreshFailure === null,
  );
  const labelConflictRefreshed = Boolean(
    labelConflict && (labelRecovery !== null || labelLiveRefreshed),
  );
  const labelReviewedJob =
    labelRecovery?.job ?? (labelLiveRefreshed ? job : null);
  const labelReviewedDetail =
    labelRecovery?.detail ?? (labelLiveRefreshed ? detail : null);
  const labelWaitingForRefresh =
    labelConflict !== null && !labelConflictRefreshed;
  const labelRecoveryFailed = labelWaitingForRefresh && refreshFailure !== null;
  const labelBusy =
    labelPending !== null ||
    refreshing ||
    labelWaitingForRefresh ||
    removalPending;
  const defaultLiveRefreshed = Boolean(
    defaultFlow?.jobAtFailure &&
    job !== defaultFlow.jobAtFailure &&
    detail !== null &&
    refreshFailure === null,
  );
  const defaultRefreshed = Boolean(
    defaultFlow?.jobAtFailure &&
    (defaultRecovery !== null || defaultLiveRefreshed),
  );
  const defaultReviewedJob =
    defaultRecovery?.job ?? (defaultLiveRefreshed ? job : null);
  const defaultRecoveryFailed =
    defaultFlow?.phase === "refreshing" &&
    !defaultRefreshed &&
    refreshFailure !== null;
  const defaultRefreshing =
    defaultFlow?.phase === "refreshing" &&
    !defaultRefreshed &&
    !defaultRecoveryFailed;
  const defaultPending =
    defaultFlow !== null &&
    (defaultFlow.phase === "submitting" ||
      (defaultFlow.phase === "refreshing" && defaultRefreshing));
  const defaultConfirmDisabled =
    removalPending ||
    (defaultFlow !== null &&
      defaultFlow.phase === "refreshing" &&
      !defaultRefreshed);
  const defaultUnavailable =
    refreshing ||
    labelPending !== null ||
    labelWaitingForRefresh ||
    defaultPending ||
    removalPending;
  const defaultReason = defaultFlow?.reason;
  const defaultFlowError = defaultFlow?.error;
  const currentDefault = defaultFlow
    ? defaultRefreshed && defaultReviewedJob
      ? defaultReviewedJob.default_version
      : defaultFlow.currentDefault
    : null;
  const proposedDefault = defaultFlow?.proposedVersion ?? null;
  const alreadyDefault =
    defaultFlow !== null &&
    defaultRefreshed &&
    defaultFlow.reason !== undefined &&
    defaultReviewedJob?.default_version === defaultFlow.proposedVersion;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (labelEditing) focusWithoutScroll(labelInput.current);
  }, [labelEditing]);

  useEffect(() => {
    if (!labelEditing && focusLabelTrigger.current) {
      focusLabelTrigger.current = false;
      focusWithoutScroll(labelTrigger.current);
    }
  }, [labelEditing]);

  useEffect(() => {
    if (!labelEditing && !refreshing && focusLabelAfterRefresh.current) {
      focusLabelAfterRefresh.current = false;
      focusWithoutScroll(labelTrigger.current);
    }
  }, [labelEditing, refreshing]);

  useEffect(() => {
    if (
      focusSelectedAfterDefault.current &&
      defaultFlow === null &&
      !refreshing
    ) {
      focusSelectedAfterDefault.current = false;
      onFocusSelectedVersion();
    }
  }, [defaultFlow, refreshing, onFocusSelectedVersion]);

  useEffect(() => {
    if (labelConflictRefreshed) focusWithReveal(labelConflictNotice.current);
  }, [labelConflictRefreshed]);

  useEffect(() => {
    if (labelWriteError) focusWithReveal(labelWriteErrorNotice.current);
  }, [labelWriteError]);

  useEffect(() => {
    if ((defaultRefreshed && defaultReason) || defaultRecoveryFailed)
      focusWithReveal(defaultWarning.current);
  }, [defaultRefreshed, defaultReason, defaultRecoveryFailed]);

  useEffect(() => {
    if (defaultFlowError) focusWithReveal(defaultError.current);
  }, [defaultFlowError]);

  function beginWrite(kind: InspectionWriteKind) {
    const token = writes.beginWrite(kind);
    writeToken.current = token;
    return token;
  }

  function endWrite(token: InspectionWriteToken) {
    if (writeToken.current === token) writeToken.current = null;
    writes.finishWrite(token);
  }

  async function refreshRoute() {
    try {
      await revalidator.revalidate();
    } catch {
      // The route keeps its previous snapshot or reports the failed reads.
    }
  }

  function startLabelEdit() {
    if (!detail || labelBusy) return;
    setLabelDraft(detail.label ?? "");
    setLabelIndex(job.modify_index);
    setLabelFieldError(null);
    setLabelWriteError(null);
    setLabelConflict(null);
    setNotice(null);
    setLabelEditing(true);
  }

  function cancelLabelEdit() {
    if (labelBusy) return;
    focusLabelTrigger.current = true;
    setLabelEditing(false);
    setLabelDraft("");
    setLabelFieldError(null);
    setLabelWriteError(null);
    setLabelConflict(null);
  }

  async function submitLabel(action: LabelAction) {
    if (!detail || labelBusy) return;
    const label = labelDraft.trim();
    const reviewedLabel =
      labelConflictRefreshed && labelReviewedDetail
        ? labelReviewedDetail.label
        : detail.label;
    if (action === "save" && !label) {
      setLabelFieldError(
        reviewedLabel !== null
          ? "Enter a label, or use Remove label to clear the existing label."
          : "Enter a label before saving.",
      );
      focusWithoutScroll(labelInput.current);
      return;
    }
    const index =
      labelConflict && labelConflictRefreshed && labelReviewedJob
        ? labelReviewedJob.modify_index
        : labelIndex;
    const requestJob = job;
    const token = beginWrite("label");
    setLabelPending(action);
    setLabelFieldError(null);
    setLabelWriteError(null);
    setLabelConflict(null);
    setNotice(null);
    try {
      await setLabel(
        { namespace: target.namespace, id: target.id, version },
        { label: action === "remove" ? null : label, modify_index: index },
      );
      endWrite(token);
      if (!mounted.current) {
        void refreshRoute();
        return;
      }
      setLabelPending(null);
      focusLabelAfterRefresh.current = true;
      setLabelEditing(false);
      setLabelDraft("");
      setNotice(
        action === "remove"
          ? `Removed the label from ${target.id} v${version} in namespace ${target.namespace}. The default and dependencies were unchanged.`
          : `Set the label for ${target.id} v${version} in namespace ${target.namespace} to “${label}”. The default and dependencies were unchanged.`,
      );
      await refreshRoute();
    } catch (error) {
      if (!mounted.current) {
        endWrite(token);
        if (isIndexConflict(error) || isUnknownOutcome(error))
          void refreshRoute();
        return;
      }
      if (isIndexConflict(error) || isUnknownOutcome(error)) {
        setLabelPending(null);
        setLabelConflict({
          reason: isIndexConflict(error) ? "conflict" : "unknown",
          action,
          jobAtFailure: requestJob,
        });
        await refreshRoute();
        endWrite(token);
        return;
      }
      endWrite(token);
      setLabelPending(null);
      setLabelWriteError(messageOf(error));
    }
  }

  function handleLabelSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitLabel("save");
  }

  function handleLabelFormKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      cancelLabelEdit();
    } else if (event.key === "Enter" && event.target === labelInput.current) {
      event.preventDefault();
      void submitLabel("save");
    }
  }

  function openDefaultDialog() {
    if (!detail || defaultUnavailable || defaultFlow) return;
    setNotice(null);
    setDefaultFlow({
      phase: "confirming",
      index: job.modify_index,
      currentDefault: job.default_version,
      proposedVersion: version,
    });
  }

  async function confirmDefault() {
    if (!defaultFlow || !detail || defaultConfirmDisabled) return;
    if (defaultFlow.phase === "submitting") return;
    if (alreadyDefault) {
      focusSelectedAfterDefault.current = true;
      setDefaultFlow(null);
      return;
    }
    const request: DefaultFlow = {
      phase: "submitting",
      index:
        defaultRefreshed && defaultReviewedJob
          ? defaultReviewedJob.modify_index
          : defaultFlow.index,
      currentDefault:
        defaultRefreshed && defaultReviewedJob
          ? defaultReviewedJob.default_version
          : defaultFlow.currentDefault,
      proposedVersion: defaultFlow.proposedVersion,
    };
    const requestJob = job;
    const token = beginWrite("default");
    setDefaultFlow(request);
    setNotice(null);
    try {
      await setDefault(target, {
        version: request.proposedVersion,
        modify_index: request.index,
      });
      endWrite(token);
      if (!mounted.current) {
        void refreshRoute();
        return;
      }
      focusSelectedAfterDefault.current = true;
      setDefaultFlow(null);
      setNotice(
        `Made ${target.id} v${request.proposedVersion} the default in namespace ${target.namespace}. Future starts that omit a version will use v${request.proposedVersion}. Existing dependency pins and running workloads were unchanged.`,
      );
      await refreshRoute();
    } catch (error) {
      if (!mounted.current) {
        endWrite(token);
        if (isIndexConflict(error) || isUnknownOutcome(error))
          void refreshRoute();
        return;
      }
      if (isIndexConflict(error) || isUnknownOutcome(error)) {
        setDefaultFlow({
          ...request,
          phase: "refreshing",
          jobAtFailure: requestJob,
          reason: isIndexConflict(error) ? "conflict" : "unknown",
        });
        await refreshRoute();
        endWrite(token);
        return;
      }
      endWrite(token);
      setDefaultFlow({
        ...request,
        phase: "confirming",
        error: messageOf(error),
      });
    }
  }

  function cancelDefault() {
    if (defaultPending) return;
    if (alreadyDefault) focusSelectedAfterDefault.current = true;
    setDefaultFlow(null);
  }

  let defaultDialogContent: ReactNode = null;
  if (defaultFlow && currentDefault !== null && proposedDefault !== null) {
    let warning: ReactNode = null;
    if (
      defaultFlow.reason &&
      (defaultRefreshed || defaultRefreshing || defaultRecoveryFailed)
    ) {
      let message: string;
      if (defaultRecoveryFailed) {
        message = `The latest job details could not be refreshed. ${refreshFailure} Your review is preserved; retry the refresh before confirming again.`;
      } else if (!defaultRefreshed) {
        message =
          defaultFlow.reason === "conflict"
            ? "The job changed before this update was saved. Refreshing the latest job details…"
            : "The default change may have succeeded. Refreshing the latest job details…";
      } else if (alreadyDefault) {
        message =
          defaultFlow.reason === "conflict"
            ? `The job changed before this update was saved. Version v${proposedDefault} is now the default; no further change is needed.`
            : `Version v${proposedDefault} is now the default. The latest details were refreshed.`;
      } else if (defaultFlow.reason === "conflict") {
        message = `The job changed before this update was saved. The latest default is now v${currentDefault}, and the details were refreshed. Review them and confirm again to make v${proposedDefault} the default.`;
      } else {
        message = `The default change may have succeeded. The latest default is v${currentDefault}. Check the refreshed details and confirm again only if you still want to make v${proposedDefault} the default.`;
      }
      warning = (
        <Alert
          ref={defaultWarning}
          tabIndex={-1}
          severity={defaultRecoveryFailed ? "error" : "warning"}
          action={
            defaultRecoveryFailed ? (
              <Button
                color="inherit"
                size="small"
                onClick={onRetryRefresh}
                disabled={refreshing}
                loading={refreshing}
              >
                Retry refresh
              </Button>
            ) : undefined
          }
        >
          {message}
        </Alert>
      );
    }
    defaultDialogContent = (
      <Stack spacing={1.25}>
        {warning}
        {defaultFlow.error && (
          <Alert ref={defaultError} tabIndex={-1} severity="error">
            {defaultFlow.error}
          </Alert>
        )}
        <Typography>Namespace: {target.namespace}</Typography>
        <Typography>Job ID: {target.id}</Typography>
        <Typography>Current default: v{currentDefault}</Typography>
        <Typography>Proposed default: v{proposedDefault}</Typography>
        <Typography>
          {alreadyDefault
            ? `Version v${proposedDefault} is now the default. No change is needed.`
            : `Future starts that omit a version will use v${proposedDefault}. Existing dependency pins and running workloads stay unchanged.`}
        </Typography>
      </Stack>
    );
  }

  const currentLabel = detail?.label ?? null;
  const reviewedLabel =
    labelConflictRefreshed && labelReviewedDetail
      ? labelReviewedDetail.label
      : currentLabel;
  const labelAlreadyRemoved =
    labelConflict !== null &&
    labelConflictRefreshed &&
    labelConflict.action === "remove" &&
    reviewedLabel === null;
  const labelForm = Boolean(
    detail && labelEditing && !labelAlreadyRemoved && !versionMissing,
  );
  const currentLabelText =
    reviewedLabel === null ? "none" : `“${reviewedLabel}”`;

  return (
    <Stack spacing={1.5} sx={{ mb: 1.5 }}>
      <Stack
        direction={narrow ? "column" : "row"}
        spacing={1}
        useFlexGap
        sx={{
          alignItems: narrow ? "flex-start" : "center",
          flexWrap: "wrap",
          justifyContent: "space-between",
        }}
      >
        {detail ? (
          <VersionIdentity
            version={version}
            label={detail.label}
            isDefault={detail.is_default}
            registeredAt={detail.registered_at}
            headingComponent="h2"
          />
        ) : (
          <Typography variant="h6" component="h2" sx={{ fontWeight: 650 }}>
            Version v{version}
          </Typography>
        )}
        {detail && (
          <Stack
            direction="row"
            spacing={1}
            useFlexGap
            sx={{ alignItems: "center", flexWrap: "wrap" }}
            aria-busy={labelBusy || undefined}
          >
            {labelForm ? (
              <Box
                component="form"
                onSubmit={handleLabelSubmit}
                onKeyDown={handleLabelFormKeyDown}
                sx={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 1,
                  flexWrap: "wrap",
                }}
              >
                <TextField
                  label="Version label"
                  size="small"
                  value={labelDraft}
                  onChange={(event) => {
                    setLabelDraft(event.target.value);
                    setLabelFieldError(null);
                    setLabelWriteError(null);
                  }}
                  error={Boolean(labelFieldError)}
                  helperText={labelFieldError ?? undefined}
                  disabled={labelBusy}
                  inputRef={labelInput}
                  sx={{ minWidth: 220 }}
                />
                <Button
                  type="submit"
                  variant="contained"
                  size="small"
                  loading={labelPending === "save"}
                  disabled={labelBusy}
                >
                  Save
                </Button>
                <Button
                  type="button"
                  size="small"
                  color="inherit"
                  onClick={cancelLabelEdit}
                  disabled={labelBusy}
                >
                  Cancel
                </Button>
                {reviewedLabel !== null && (
                  <Button
                    type="button"
                    size="small"
                    color="error"
                    onClick={() => void submitLabel("remove")}
                    loading={labelPending === "remove"}
                    disabled={labelBusy}
                  >
                    Remove label
                  </Button>
                )}
              </Box>
            ) : labelAlreadyRemoved ? null : (
              <Button
                ref={labelTrigger}
                type="button"
                size="small"
                variant="outlined"
                onClick={startLabelEdit}
                disabled={labelBusy}
              >
                {currentLabel !== null ? "Edit label" : "Add label"}
              </Button>
            )}
            {job.default_version !== version && (
              <Button
                type="button"
                size="small"
                variant="outlined"
                onClick={openDefaultDialog}
                disabled={defaultUnavailable}
              >
                Make default
              </Button>
            )}
          </Stack>
        )}
      </Stack>
      {labelWriteError && (
        <Alert
          ref={labelWriteErrorNotice}
          tabIndex={-1}
          severity="error"
          role="alert"
        >
          {labelWriteError}
        </Alert>
      )}
      {labelConflict && !versionMissing && (
        <Alert
          ref={labelConflictNotice}
          tabIndex={-1}
          severity={labelRecoveryFailed ? "error" : "warning"}
          sx={{ alignItems: "center" }}
          action={
            labelAlreadyRemoved ? (
              <Button
                color="inherit"
                size="small"
                onClick={cancelLabelEdit}
                disabled={labelBusy}
              >
                Close
              </Button>
            ) : labelRecoveryFailed && !staleRefreshAvailable ? (
              <Button
                color="inherit"
                size="small"
                onClick={onRetryRefresh}
                disabled={refreshing}
                loading={refreshing}
              >
                Retry refresh
              </Button>
            ) : undefined
          }
        >
          {labelConflictRefreshed ? (
            <Stack spacing={0.5}>
              <Typography component="span" sx={{ fontWeight: 600 }}>
                {labelConflict.reason === "conflict"
                  ? labelConflict.action === "remove"
                    ? "The job changed before the label was removed."
                    : "The job changed before your label was saved."
                  : labelConflict.action === "remove"
                    ? "The label removal may have succeeded."
                    : "The label change may have succeeded."}
              </Typography>
              {labelAlreadyRemoved ? (
                <Typography component="span" variant="body2">
                  Version {target.id} v{version} already has no label. No
                  further change is needed.
                </Typography>
              ) : (
                <Typography component="span" variant="body2">
                  The latest details are shown. The current label for{" "}
                  {target.id} v{version} is {currentLabelText}. Your draft is
                  preserved.{" "}
                  {labelConflict.reason === "conflict"
                    ? labelConflict.action === "remove"
                      ? "Review the refreshed information, then choose Remove label again."
                      : "Review the refreshed information, then choose Save again."
                    : labelConflict.action === "remove"
                      ? "Check the refreshed information before choosing Remove label again."
                      : "Check the refreshed information before choosing Save again."}
                </Typography>
              )}
            </Stack>
          ) : labelRecoveryFailed ? (
            <Stack spacing={0.5}>
              <Typography component="span" sx={{ fontWeight: 600 }}>
                The latest job details could not be refreshed.
              </Typography>
              <Typography component="span" variant="body2">
                Your draft is preserved.{" "}
                {staleRefreshAvailable
                  ? "Choose Retry refresh above before trying again."
                  : "Choose Retry refresh before trying again."}
              </Typography>
            </Stack>
          ) : labelConflict.reason === "conflict" ? (
            labelConflict.action === "remove" ? (
              "The job changed before the label was removed. Refreshing the latest job details…"
            ) : (
              "The job changed before your label was saved. Refreshing the latest job details…"
            )
          ) : labelConflict.action === "remove" ? (
            "The label removal may have succeeded. Refreshing the latest job details…"
          ) : (
            "The label change may have succeeded. Refreshing the latest job details…"
          )}
        </Alert>
      )}
      {notice && (
        <AutoDismissNotice key={notice} onClose={() => setNotice(null)}>
          {notice}
        </AutoDismissNotice>
      )}
      {defaultFlow && !versionMissing && (
        <ConfirmDialog
          open={!navigationBlocked}
          title={
            alreadyDefault
              ? `Version v${proposedDefault} is already the default`
              : `Make v${proposedDefault} the default?`
          }
          action={alreadyDefault ? "Close" : "Make default"}
          pending={defaultPending}
          confirmDisabled={defaultConfirmDisabled}
          onCancel={cancelDefault}
          onConfirm={() => void confirmDefault()}
        >
          {defaultDialogContent}
        </ConfirmDialog>
      )}
    </Stack>
  );
}
