import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Link,
  Skeleton,
  Stack,
  Typography,
} from "@mui/material";
import {
  Link as RouterLink,
  useBlocker,
  useLoaderData,
  useLocation,
  useNavigate,
  useRevalidator,
} from "react-router";
import type {
  Dependent,
  JobDetail,
  OverviewLoaderData,
  VersionDetail,
  VersionLoaderData,
  VersionSummary,
} from "../../loaders";
import { usePendingNavigationStatus } from "../../pendingNavigation";
import type { Read } from "../../reads";
import {
  readDependentsResource,
  readVersionResource,
  readVersionsResource,
} from "../../resources";
import { useScopedRead, type ScopedRead } from "../../scopedReads";
import { AutoDismissNotice } from "../../shared/AutoDismissNotice";
import { IncomingReferencesTable } from "../../shared/IncomingReferencesTable";
import { useNarrowLayout } from "../../shared/useNarrowLayout";
import {
  formatRegistrationNotice,
  readRegistrationNotice,
} from "../../shared/registrationNotice";
import { useRetryFocus } from "../../shared/useRetryFocus";
import { jobUrl, jobsUrl, readRoute, versionUrl } from "../../urls";
import { SourceViewer } from "./SourceViewer";
import { UnregisterJob } from "./UnregisterJob";
import { VersionActions } from "./VersionActions";
import {
  failureCode,
  RegisteredAt,
  VersionDetails,
  type InspectionTarget,
} from "./VersionDetails";
import {
  InspectionWriteNavigationContext,
  type InspectionWriteDestination,
  type InspectionWriteKind,
  type InspectionWriteNavigation,
  type InspectionWriteToken,
} from "./writeNavigation";

type LoadedOverview = Extract<OverviewLoaderData, { resource: string }>;
type LoadedVersion = Extract<VersionLoaderData, { resource: string }>;
type ReadFailure = Extract<Read<unknown>, { status: "failed" }>;
type RememberedVersion = { resource: string; data: LoadedVersion };

function InspectionWriteGuard({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const progressTitle = useId();
  const progressDescription = useId();
  const nextToken = useRef(0);
  const pending = useRef(new Map<InspectionWriteToken, InspectionWriteKind>());
  const [pendingKinds, setPendingKinds] = useState<
    readonly InspectionWriteKind[]
  >([]);
  const [destination, setDestination] =
    useState<InspectionWriteDestination | null>(null);
  const destinationRef = useRef<InspectionWriteDestination | null>(null);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      (pending.current.size > 0 || destinationRef.current !== null) &&
      (currentLocation.pathname !== nextLocation.pathname ||
        currentLocation.search !== nextLocation.search),
  );
  const blocked = blocker.state === "blocked";

  const beginWrite = useCallback((kind: InspectionWriteKind) => {
    const token = ++nextToken.current;
    pending.current.set(token, kind);
    setPendingKinds([...pending.current.values()]);
    return token;
  }, []);

  const navigateAfterWrite = useCallback(
    (nextDestination: InspectionWriteDestination) => {
      destinationRef.current = nextDestination;
      setDestination(nextDestination);
    },
    [],
  );

  const finishWrite = useCallback(
    (
      token: InspectionWriteToken,
      nextDestination?: InspectionWriteDestination,
    ) => {
      if (!pending.current.has(token)) return;
      if (nextDestination) {
        destinationRef.current = nextDestination;
        setDestination(nextDestination);
      }
      pending.current.delete(token);
      setPendingKinds([...pending.current.values()]);
    },
    [],
  );

  useLayoutEffect(() => {
    if (pendingKinds.length > 0 || blocker.state !== "blocked") return;
    blocker.reset?.();
  }, [pendingKinds.length, blocker]);

  useLayoutEffect(() => {
    if (
      !destination ||
      !destinationRef.current ||
      pendingKinds.length > 0 ||
      blocker.state === "blocked"
    )
      return;
    const next = destinationRef.current;
    destinationRef.current = null;
    navigate(next.url, { replace: true, state: next.state });
  }, [destination, pendingKinds, blocker.state, navigate]);

  const value: InspectionWriteNavigation = {
    blocked,
    pendingKinds,
    beginWrite,
    finishWrite,
    navigateAfterWrite,
  };
  const removalPending = pendingKinds.includes("removal");

  return (
    <InspectionWriteNavigationContext.Provider value={value}>
      {children}
      <Dialog
        open={blocked && pendingKinds.length > 0}
        aria-labelledby={progressTitle}
        aria-describedby={progressDescription}
        onClose={() => blocker.reset?.()}
        fullWidth
        maxWidth="sm"
        slotProps={{ paper: { sx: { m: 2, width: "calc(100% - 32px)" } } }}
      >
        <DialogTitle id={progressTitle}>
          {removalPending ? "Removal in progress" : "Update in progress"}
        </DialogTitle>
        <DialogContent id={progressDescription}>
          {removalPending
            ? "Wait for the registry response before leaving. The removal may still complete even if you leave, and this page is where you will see whether it succeeded."
            : "Wait for the registry update response before leaving. The update may still succeed even if you leave, and this page is where you will see whether it succeeded."}
        </DialogContent>
        <DialogActions>
          <Button autoFocus onClick={() => blocker.reset?.()}>
            Stay here
          </Button>
        </DialogActions>
      </Dialog>
    </InspectionWriteNavigationContext.Provider>
  );
}

function rememberVersionSnapshot(
  current: RememberedVersion | null,
  next: RememberedVersion,
) {
  if (
    current &&
    current.resource === next.resource &&
    current.data === next.data
  )
    return current;
  return next;
}

const tabSx = (selected: boolean) => ({
  minHeight: 40,
  px: 1.5,
  py: 1,
  borderRadius: 0,
  borderBottomStyle: "solid" as const,
  borderBottomWidth: 2,
  borderBottomColor: selected ? "primary.main" : "transparent",
  color: selected ? "primary.main" : "text.secondary",
  "&:hover": {
    borderBottomColor: selected ? "primary.main" : "divider",
    backgroundColor: "action.hover",
  },
});

const disabledTabSx = (selected: boolean) => ({
  ...tabSx(selected),
  "&.Mui-disabled": {
    color: selected ? "primary.main" : "text.secondary",
    opacity: selected ? 1 : 0.65,
  },
});

function InspectionHeader({
  target,
  q,
  active,
  job,
  currentVersion,
}: {
  target: InspectionTarget;
  q: string;
  active: "overview" | "version";
  job: Read<JobDetail>;
  currentVersion?: number;
}) {
  const readyJob = job.status === "ready" ? job.value : null;
  let versionsHref: string | undefined;
  if (readyJob) {
    versionsHref = versionUrl({
      namespace: target.namespace,
      id: target.id,
      version: currentVersion ?? readyJob.default_version,
      q,
    });
  }
  const versionsLabel = readyJob
    ? `Versions (${readyJob.version_count})`
    : "Versions";
  return (
    <Stack component="header" spacing={1.5}>
      <Stack
        direction="row"
        spacing={1}
        sx={{
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
        }}
      >
        <Typography variant="body2" color="text.secondary" component="p">
          {target.namespace} / {target.id}
        </Typography>
        <UnregisterJob
          key={`${target.namespace}\u0000${target.id}`}
          target={target}
          q={q}
        />
      </Stack>
      <Stack
        component="nav"
        aria-label="Job sections"
        direction="row"
        spacing={1}
        sx={{ borderBottom: 1, borderColor: "divider" }}
      >
        <Button
          component={RouterLink}
          to={jobUrl({ namespace: target.namespace, id: target.id, q })}
          aria-current={active === "overview" ? "page" : undefined}
          sx={tabSx(active === "overview")}
        >
          Overview
        </Button>
        {versionsHref ? (
          <Button
            component={RouterLink}
            to={versionsHref}
            aria-current={active === "version" ? "page" : undefined}
            sx={tabSx(active === "version")}
          >
            {versionsLabel}
          </Button>
        ) : (
          <Button
            disabled
            aria-current={active === "version" ? "page" : undefined}
            sx={disabledTabSx(active === "version")}
          >
            {versionsLabel}
          </Button>
        )}
      </Stack>
    </Stack>
  );
}

function InvalidRouteNotice() {
  return (
    <Typography color="text.secondary">
      Check the address or return to Jobs.
    </Typography>
  );
}

function JobFailureAlert({
  read,
  target,
  q,
  retrying,
  onRetry,
}: {
  read: ReadFailure;
  target: InspectionTarget;
  q: string;
  retrying: boolean;
  onRetry: () => void;
}) {
  if (failureCode(read) === "job_not_found")
    return (
      <Alert
        severity="warning"
        action={
          <Button
            color="inherit"
            component={RouterLink}
            to={jobsUrl({ namespace: target.namespace, q })}
          >
            Return to Jobs
          </Button>
        }
      >
        Job not found in namespace “{target.namespace}”.
      </Alert>
    );
  return (
    <Alert
      severity="error"
      action={
        <Button color="inherit" onClick={onRetry} disabled={retrying}>
          Retry job
        </Button>
      }
    >
      Could not load job. {read.message}
    </Alert>
  );
}

function IncomingReferencesSection({
  target,
  q,
  dependents,
}: {
  target: InspectionTarget;
  q: string;
  dependents: ScopedRead<Dependent[]>;
}) {
  const [open, setOpen] = useState(false);
  const [region, beginRetry] = useRetryFocus(dependents.pending);
  const failed = dependents.read.status === "failed";
  const expanded = open || failed;
  const count =
    dependents.read.status === "ready"
      ? ` (${dependents.read.value.length})`
      : "";
  let content;
  if (dependents.pending) {
    content = (
      <Box role="status" aria-live="polite">
        <Typography color="text.secondary">
          Loading incoming references…
        </Typography>
      </Box>
    );
  } else if (dependents.read.status === "failed") {
    content = (
      <Alert
        severity="error"
        action={
          <Button
            color="inherit"
            onClick={() => {
              setOpen(true);
              beginRetry();
              dependents.retry();
            }}
          >
            Retry incoming references
          </Button>
        }
      >
        Could not load incoming references. {dependents.read.message}
      </Alert>
    );
  } else if (dependents.read.value.length === 0) {
    content = (
      <Typography color="text.secondary">No incoming references.</Typography>
    );
  } else {
    content = (
      <IncomingReferencesTable
        namespace={target.namespace}
        jobId={target.id}
        q={q}
        references={dependents.read.value}
      />
    );
  }
  return (
    <Accordion
      variant="outlined"
      disableGutters
      expanded={expanded}
      onChange={(_, next) => {
        if (!failed) setOpen(next);
      }}
      sx={{ "&:before": { display: "none" } }}
    >
      <AccordionSummary
        expandIcon={
          <svg
            width="20"
            height="20"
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
        <Typography component="span" sx={{ fontWeight: 600 }}>
          Incoming references across all versions{count}
        </Typography>
      </AccordionSummary>
      <AccordionDetails>
        <Box
          ref={region}
          tabIndex={-1}
          role="region"
          aria-label="Incoming references across all versions"
        >
          {content}
        </Box>
      </AccordionDetails>
    </Accordion>
  );
}

function OverviewDetails({
  target,
  q,
  job,
  version,
  dependents,
}: {
  target: InspectionTarget;
  q: string;
  job: JobDetail;
  version: Read<VersionDetail>;
  dependents: Read<Dependent[]>;
}) {
  const loadVersion = useCallback(
    (signal: AbortSignal | undefined) =>
      readVersionResource(
        {
          namespace: target.namespace,
          id: target.id,
          version: job.default_version,
        },
        signal,
      ),
    [target.namespace, target.id, job.default_version],
  );
  const versionState = useScopedRead(version, loadVersion);
  const [region, beginRetry] = useRetryFocus(versionState.pending);
  const loadDependents = useCallback(
    (signal: AbortSignal | undefined) =>
      readDependentsResource(
        { namespace: target.namespace, id: target.id },
        signal,
      ),
    [target.namespace, target.id],
  );
  const dependentsState = useScopedRead(dependents, loadDependents);
  return (
    <Stack spacing={2.5}>
      <Box
        ref={region}
        tabIndex={-1}
        role="region"
        aria-label="Default version"
      >
        <Typography variant="h6" component="h2" sx={{ mb: 1.5 }}>
          Default version
        </Typography>
        <VersionDetails
          mode="summary"
          target={target}
          q={q}
          version={job.default_version}
          detail={versionState}
          dependents={dependentsState}
          onRetryDetail={() => {
            beginRetry();
            versionState.retry();
          }}
          source={
            <SourceViewer
              key={`${target.namespace}\u0000${target.id}\u0000${job.default_version}`}
              target={target}
              version={job.default_version}
            />
          }
        />
      </Box>
      <IncomingReferencesSection
        target={target}
        q={q}
        dependents={dependentsState}
      />
    </Stack>
  );
}

function OverviewLoaderView({ data, q }: { data: LoadedOverview; q: string }) {
  const revalidator = useRevalidator();
  const [region, beginRetry] = useRetryFocus(revalidator.state === "loading");
  const target = {
    namespace: data.selection.namespace,
    id: data.selection.id,
  };
  const job = data.reads.job;
  const refreshing = revalidator.state === "loading";
  const navigationStatus = usePendingNavigationStatus();
  const status = refreshing ? "Refreshing job…" : navigationStatus;
  const busy = refreshing || navigationStatus !== null;
  return (
    <Box ref={region} tabIndex={-1} role="region" aria-label="Job inspection">
      <Stack spacing={2.5}>
        <InspectionHeader target={target} q={q} active="overview" job={job} />
        {status && (
          <Typography role="status" variant="body2" color="text.secondary">
            {status}
          </Typography>
        )}
        <Box aria-busy={busy || undefined}>
          {job.status === "failed" ? (
            <JobFailureAlert
              read={job}
              target={target}
              q={q}
              retrying={refreshing}
              onRetry={() => {
                beginRetry();
                void revalidator.revalidate();
              }}
            />
          ) : data.reads.version && data.reads.dependents ? (
            <OverviewDetails
              target={target}
              q={q}
              job={job.value}
              version={data.reads.version}
              dependents={data.reads.dependents}
            />
          ) : (
            <Alert severity="error">Could not load default version.</Alert>
          )}
        </Box>
      </Stack>
    </Box>
  );
}

export function OverviewRoute() {
  const data = useLoaderData<OverviewLoaderData>();
  const route = readRoute(useLocation());
  if (!data.selection || !data.reads || !route || route.page !== "overview")
    return <InvalidRouteNotice />;
  return (
    <InspectionWriteGuard>
      <OverviewLoaderView data={data as LoadedOverview} q={route.q} />
    </InspectionWriteGuard>
  );
}

function HistoryContent({
  read,
  pending,
  target,
  q,
  selectedVersion,
  onRetry,
}: {
  read: Read<VersionSummary[]>;
  pending: boolean;
  target: InspectionTarget;
  q: string;
  selectedVersion: number;
  onRetry: () => void;
}) {
  if (pending)
    return (
      <Box role="status" aria-live="polite">
        <Typography sx={{ mb: 1.5 }}>Loading version history…</Typography>
        <Stack spacing={1} aria-hidden="true">
          <Skeleton variant="rounded" height={44} />
          <Skeleton variant="rounded" height={44} />
        </Stack>
      </Box>
    );
  if (read.status === "failed") {
    if (failureCode(read) === "job_not_found")
      return (
        <Alert
          severity="warning"
          action={
            <Button
              color="inherit"
              component={RouterLink}
              to={jobsUrl({ namespace: target.namespace, q })}
            >
              Return to Jobs
            </Button>
          }
        >
          Job not found in namespace “{target.namespace}”.
        </Alert>
      );
    return (
      <Alert
        severity="error"
        action={
          <Button color="inherit" onClick={onRetry}>
            Retry history
          </Button>
        }
      >
        Could not load version history. {read.message}
      </Alert>
    );
  }
  if (read.value.length === 0)
    return (
      <Typography color="text.secondary">
        No versions are registered.
      </Typography>
    );
  const ordered = [...read.value].sort((a, b) => b.version - a.version);
  return (
    <Stack
      component="ul"
      aria-label="Version history"
      spacing={1}
      sx={{ listStyle: "none", m: 0, p: 0 }}
    >
      {ordered.map((summary) => {
        const selected = summary.version === selectedVersion;
        return (
          <Box component="li" key={summary.version}>
            <Link
              component={RouterLink}
              to={versionUrl({
                namespace: target.namespace,
                id: target.id,
                version: summary.version,
                q,
              })}
              aria-current={selected ? "page" : undefined}
              underline="none"
              sx={{
                display: "block",
                px: 1.5,
                py: 1,
                borderRadius: 1,
                borderLeftStyle: "solid",
                borderLeftWidth: 3,
                borderLeftColor: selected ? "primary.main" : "transparent",
                backgroundColor: selected ? "action.selected" : "transparent",
                color: "text.primary",
                "&:hover": {
                  backgroundColor: "action.hover",
                  color: "text.primary",
                },
              }}
            >
              <Stack spacing={0.5}>
                <Stack
                  direction="row"
                  spacing={1}
                  useFlexGap
                  sx={{ alignItems: "center", flexWrap: "wrap" }}
                >
                  <Typography component="span" sx={{ fontWeight: 650 }}>
                    v{summary.version}
                  </Typography>
                  <Typography
                    component="span"
                    variant="body2"
                    color="text.secondary"
                  >
                    <RegisteredAt value={summary.registered_at} />
                  </Typography>
                </Stack>
                {(summary.label || summary.is_default) && (
                  <Stack
                    direction="row"
                    spacing={1}
                    useFlexGap
                    sx={{ alignItems: "center", flexWrap: "wrap" }}
                  >
                    {summary.label && (
                      <Typography component="span" variant="body2">
                        {summary.label}
                      </Typography>
                    )}
                    {summary.is_default && (
                      <Chip
                        label="Default"
                        size="small"
                        color="primary"
                        variant="outlined"
                        sx={{ height: 22, fontSize: "0.75rem" }}
                      />
                    )}
                  </Stack>
                )}
              </Stack>
            </Link>
          </Box>
        );
      })}
    </Stack>
  );
}

function VersionsDetails({
  target,
  q,
  job,
  selectedVersion,
  versions,
  version,
  dependents,
  refreshFailure,
  retryingRefresh,
  onRetryRefresh,
}: {
  target: InspectionTarget;
  q: string;
  job: JobDetail;
  selectedVersion: number;
  versions: Read<VersionSummary[]>;
  version: Read<VersionDetail>;
  dependents: Read<Dependent[]>;
  refreshFailure: string | null;
  retryingRefresh: boolean;
  onRetryRefresh: () => void;
}) {
  const loadHistory = useCallback(
    (signal: AbortSignal | undefined) =>
      readVersionsResource(
        { namespace: target.namespace, id: target.id },
        signal,
      ),
    [target.namespace, target.id],
  );
  const historyState = useScopedRead(versions, loadHistory);
  const [historyRegionRef, beginHistoryRetry] = useRetryFocus(
    historyState.pending,
  );
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyExpanded = historyOpen || historyState.read.status === "failed";
  const loadVersion = useCallback(
    (signal: AbortSignal | undefined) =>
      readVersionResource(
        {
          namespace: target.namespace,
          id: target.id,
          version: selectedVersion,
        },
        signal,
      ),
    [target.namespace, target.id, selectedVersion],
  );
  const versionState = useScopedRead(version, loadVersion);
  const [versionRegionRef, beginVersionRetry] = useRetryFocus(
    versionState.pending,
  );
  const loadDependents = useCallback(
    (signal: AbortSignal | undefined) =>
      readDependentsResource(
        { namespace: target.namespace, id: target.id },
        signal,
      ),
    [target.namespace, target.id],
  );
  const dependentsState = useScopedRead(dependents, loadDependents);
  const narrow = useNarrowLayout();
  const focusSelectedVersion = useCallback(() => {
    versionRegionRef.current?.focus();
  }, [versionRegionRef]);

  const historyRegion = (
    <Box
      ref={historyRegionRef}
      tabIndex={-1}
      role="region"
      aria-label="Version history"
    >
      <HistoryContent
        read={historyState.read}
        pending={historyState.pending}
        target={target}
        q={q}
        selectedVersion={selectedVersion}
        onRetry={() => {
          setHistoryOpen(true);
          beginHistoryRetry();
          historyState.retry();
        }}
      />
    </Box>
  );

  const detailsRegion = (
    <Box
      ref={versionRegionRef}
      tabIndex={-1}
      role="region"
      aria-label="Selected version"
    >
      {refreshFailure && (
        <Alert
          severity="error"
          sx={{ mb: 1.5 }}
          action={
            <Button
              color="inherit"
              onClick={onRetryRefresh}
              disabled={retryingRefresh}
              loading={retryingRefresh}
            >
              Retry refresh
            </Button>
          }
        >
          Could not refresh the latest job details. The previous details are
          still shown. {refreshFailure}
        </Alert>
      )}
      <VersionActions
        key={`${target.namespace}\u0000${target.id}\u0000${selectedVersion}`}
        target={target}
        job={job}
        version={selectedVersion}
        detail={
          versionState.read.status === "ready" ? versionState.read.value : null
        }
        refreshFailure={refreshFailure}
        onRetryRefresh={onRetryRefresh}
        onFocusSelectedVersion={focusSelectedVersion}
      />
      <VersionDetails
        mode="full"
        target={target}
        q={q}
        version={selectedVersion}
        detail={versionState}
        dependents={dependentsState}
        onRetryDetail={() => {
          beginVersionRetry();
          versionState.retry();
        }}
        source={
          <SourceViewer
            key={`${target.namespace}\u0000${target.id}\u0000${selectedVersion}`}
            target={target}
            version={selectedVersion}
          />
        }
      />
    </Box>
  );

  if (narrow)
    return (
      <Stack spacing={2.5}>
        <Accordion
          variant="outlined"
          disableGutters
          expanded={historyExpanded}
          onChange={(_, expanded) => setHistoryOpen(expanded)}
          sx={{ "&:before": { display: "none" } }}
        >
          <AccordionSummary
            expandIcon={
              <svg
                width="20"
                height="20"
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
            <Typography component="span" sx={{ fontWeight: 600 }}>
              History
            </Typography>
          </AccordionSummary>
          <AccordionDetails>{historyRegion}</AccordionDetails>
        </Accordion>
        {detailsRegion}
      </Stack>
    );

  return (
    <Stack direction="row" spacing={3} sx={{ alignItems: "flex-start" }}>
      <Box sx={{ width: 280, flexShrink: 0 }}>
        <Typography variant="h6" component="h2" sx={{ mb: 1.5 }}>
          History
        </Typography>
        {historyRegion}
      </Box>
      <Box sx={{ flexGrow: 1, minWidth: 0 }}>{detailsRegion}</Box>
    </Stack>
  );
}

function RegistrationSuccessNotice() {
  const location = useLocation();
  const [notice, setNotice] = useState(() =>
    readRegistrationNotice(location.state),
  );
  useEffect(() => {
    if (!notice) return;
    const state = window.history.state;
    if (state && typeof state === "object" && "usr" in state) {
      // Clear the one-shot location state so reloads and history do not
      // announce the same registration again.
      window.history.replaceState({ ...state, usr: null }, "");
    }
  }, [notice]);
  if (!notice) return null;
  return (
    <AutoDismissNotice onClose={() => setNotice(null)}>
      {formatRegistrationNotice(notice)}
    </AutoDismissNotice>
  );
}

function VersionsLoaderView({ data, q }: { data: LoadedVersion; q: string }) {
  const revalidator = useRevalidator();
  const [region, beginRetry] = useRetryFocus(revalidator.state === "loading");
  const [lastGood, rememberGood] = useReducer(rememberVersionSnapshot, null);
  useEffect(() => {
    if (
      data.reads.job.status === "ready" &&
      data.reads.version?.status === "ready" &&
      data.reads.versions !== null &&
      data.reads.dependents !== null
    ) {
      rememberGood({ resource: data.resource, data });
    }
  }, [data]);
  const refreshFailure =
    data.reads.job.status === "failed"
      ? `Could not refresh job metadata. ${data.reads.job.message}`
      : data.reads.version?.status === "failed"
        ? `Could not refresh version v${data.selection.version}. ${data.reads.version.message}`
        : null;
  const retained =
    lastGood && lastGood.resource === data.resource ? lastGood.data : null;
  const usingRetained = Boolean(refreshFailure && retained);
  const effective = usingRetained && retained ? retained : data;
  const target = {
    namespace: data.selection.namespace,
    id: data.selection.id,
  };
  const job = effective.reads.job;
  const refreshing = revalidator.state === "loading";
  const navigationStatus = usePendingNavigationStatus();
  const status = refreshing ? "Refreshing job…" : navigationStatus;
  const busy = refreshing || navigationStatus !== null;
  const retryRefresh = () => {
    beginRetry();
    void revalidator.revalidate();
  };
  return (
    <Box ref={region} tabIndex={-1} role="region" aria-label="Job inspection">
      <Stack spacing={2.5}>
        <RegistrationSuccessNotice
          key={`${data.selection.namespace}\u0000${data.selection.id}\u0000${data.selection.version}`}
        />
        <InspectionHeader
          target={target}
          q={q}
          active="version"
          job={job}
          currentVersion={data.selection.version}
        />
        {status && (
          <Typography role="status" variant="body2" color="text.secondary">
            {status}
          </Typography>
        )}
        <Box aria-busy={busy || undefined}>
          {job.status === "failed" ? (
            <JobFailureAlert
              read={job}
              target={target}
              q={q}
              retrying={refreshing}
              onRetry={retryRefresh}
            />
          ) : job.status === "ready" &&
            effective.reads.versions &&
            effective.reads.version &&
            effective.reads.dependents ? (
            <VersionsDetails
              target={target}
              q={q}
              job={job.value}
              selectedVersion={data.selection.version}
              versions={effective.reads.versions}
              version={effective.reads.version}
              dependents={effective.reads.dependents}
              refreshFailure={usingRetained ? refreshFailure : null}
              retryingRefresh={refreshing}
              onRetryRefresh={retryRefresh}
            />
          ) : (
            <Alert severity="error">Could not load version details.</Alert>
          )}
        </Box>
      </Stack>
    </Box>
  );
}

export function VersionsRoute() {
  const data = useLoaderData<VersionLoaderData>();
  const route = readRoute(useLocation());
  if (!data.selection || !data.reads || !route || route.page !== "version")
    return <InvalidRouteNotice />;
  return (
    <InspectionWriteGuard>
      <VersionsLoaderView data={data as LoadedVersion} q={route.q} />
    </InspectionWriteGuard>
  );
}

export function InspectionPending() {
  const route = readRoute(useLocation());
  const target =
    route && (route.page === "overview" || route.page === "version")
      ? route
      : null;
  return (
    <Stack spacing={2.5}>
      {target && (
        <Stack spacing={1.5}>
          <Typography variant="body2" color="text.secondary" component="p">
            {target.namespace} / {target.id}
          </Typography>
          <Stack direction="row" spacing={1} aria-hidden="true">
            <Skeleton variant="rounded" width={96} height={40} />
            <Skeleton variant="rounded" width={124} height={40} />
          </Stack>
        </Stack>
      )}
      <Box role="status" aria-live="polite">
        <Typography sx={{ mb: 1.5 }}>Loading job…</Typography>
        <Stack spacing={1} aria-hidden="true">
          <Skeleton variant="rounded" height={40} />
          <Skeleton variant="rounded" height={120} />
        </Stack>
      </Box>
    </Stack>
  );
}
