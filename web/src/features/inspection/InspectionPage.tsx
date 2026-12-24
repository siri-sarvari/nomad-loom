import { useCallback, useEffect, useRef, useState } from "react";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Chip,
  Link,
  Skeleton,
  Stack,
  Typography,
} from "@mui/material";
import {
  Link as RouterLink,
  useLoaderData,
  useLocation,
  useNavigation,
  useRevalidator,
} from "react-router";
import { RegistryError } from "../../api";
import type {
  JobDetail,
  OverviewLoaderData,
  VersionDetail,
  VersionLoaderData,
  VersionSummary,
} from "../../loaders";
import type { Read } from "../../reads";
import { readVersionResource, readVersionsResource } from "../../resources";
import { useScopedRead } from "../../scopedReads";
import { jobUrl, jobsUrl, readRoute, versionUrl } from "../../urls";

type LoadedOverview = Extract<OverviewLoaderData, { resource: string }>;
type LoadedVersion = Extract<VersionLoaderData, { resource: string }>;
type InspectionTarget = { namespace: string; id: string };
type ReadFailure = Extract<Read<unknown>, { status: "failed" }>;

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

function failureCode(read: Read<unknown>) {
  if (read.status !== "failed") return undefined;
  return read.error instanceof RegistryError ? read.error.code : undefined;
}

function formatRegisteredAt(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateFormatter.format(date);
}

function RegisteredAt({ value }: { value: string }) {
  return (
    <time dateTime={value} title={value}>
      {formatRegisteredAt(value)}
    </time>
  );
}

function useNarrowLayout() {
  const query = "(max-width: 899.95px)";
  const [narrow, setNarrow] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches
      : false,
  );
  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    )
      return;
    const media = window.matchMedia(query);
    const update = () => setNarrow(media.matches);
    update();
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", update);
      return () => media.removeEventListener("change", update);
    }
    media.addListener(update);
    return () => media.removeListener(update);
  }, []);
  return narrow;
}

function useRetryFocus(pending: boolean) {
  const region = useRef<HTMLDivElement>(null);
  const retrying = useRef(false);
  useEffect(() => {
    if (retrying.current && !pending) {
      retrying.current = false;
      region.current?.focus();
    }
  }, [pending]);
  return [
    region,
    () => {
      retrying.current = true;
    },
  ] as const;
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
      <Typography variant="body2" color="text.secondary" component="p">
        {target.namespace} / {target.id}
      </Typography>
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

function OverviewDetails({
  target,
  q,
  job,
  version,
}: {
  target: InspectionTarget;
  q: string;
  job: JobDetail;
  version: Read<VersionDetail>;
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
  const state = useScopedRead(version, loadVersion);
  const [region, beginRetry] = useRetryFocus(state.pending);
  const read = state.read;
  let content;
  if (state.pending) {
    content = (
      <Box role="status" aria-live="polite">
        <Typography>Loading default version…</Typography>
      </Box>
    );
  } else if (read.status === "ready") {
    const detail = read.value;
    content = (
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1.5}
        useFlexGap
        sx={{
          alignItems: { sm: "center" },
          flexWrap: "wrap",
        }}
      >
        <Typography variant="h6" component="span" sx={{ fontWeight: 650 }}>
          v{detail.version}
        </Typography>
        {detail.label && (
          <Typography component="span">{detail.label}</Typography>
        )}
        <Typography variant="body2" color="text.secondary" component="span">
          Registered <RegisteredAt value={detail.registered_at} />
        </Typography>
        <Box sx={{ flexGrow: 1 }} />
        <Link
          component={RouterLink}
          to={versionUrl({
            namespace: target.namespace,
            id: target.id,
            version: detail.version,
            q,
          })}
        >
          View version
        </Link>
      </Stack>
    );
  } else if (failureCode(read) === "job_not_found") {
    content = (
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
  } else if (failureCode(read) === "version_not_found") {
    content = (
      <Alert severity="warning">
        Default version v{job.default_version} was not found in namespace “
        {target.namespace}”.
      </Alert>
    );
  } else {
    content = (
      <Alert
        severity="error"
        action={
          <Button
            color="inherit"
            onClick={() => {
              beginRetry();
              state.retry();
            }}
          >
            Retry default version
          </Button>
        }
      >
        Could not load default version. {read.message}
      </Alert>
    );
  }
  return (
    <Box
      ref={region}
      tabIndex={-1}
      role="region"
      aria-label="Default version"
      aria-busy={state.pending || undefined}
    >
      <Typography variant="h6" component="h2" sx={{ mb: 1.5 }}>
        Default version
      </Typography>
      {content}
    </Box>
  );
}

function pendingNavigationStatus(
  location: Pick<Location, "pathname" | "search"> | null | undefined,
  state: string,
) {
  if (state !== "loading" || !location) return null;
  const route = readRoute(location);
  switch (route?.page) {
    case "version":
      return `Loading version v${route.version}…`;
    case "overview":
      return "Loading job overview…";
    case "jobs":
      return "Loading jobs…";
    default:
      return null;
  }
}

function usePendingNavigationStatus() {
  const navigation = useNavigation();
  return pendingNavigationStatus(navigation.location, navigation.state);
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
    <Box
      ref={region}
      tabIndex={-1}
      role="region"
      aria-label="Job inspection"
      aria-busy={busy || undefined}
    >
      <Stack spacing={2.5}>
        <InspectionHeader target={target} q={q} active="overview" job={job} />
        {status && (
          <Typography role="status" variant="body2" color="text.secondary">
            {status}
          </Typography>
        )}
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
        ) : data.reads.version ? (
          <OverviewDetails
            target={target}
            q={q}
            job={job.value}
            version={data.reads.version}
          />
        ) : (
          <Alert severity="error">Could not load default version.</Alert>
        )}
      </Stack>
    </Box>
  );
}

export function OverviewRoute() {
  const data = useLoaderData<OverviewLoaderData>();
  const route = readRoute(useLocation());
  if (!data.selection || !data.reads || !route || route.page !== "overview")
    return <InvalidRouteNotice />;
  return <OverviewLoaderView data={data as LoadedOverview} q={route.q} />;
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

function VersionContent({
  read,
  pending,
  target,
  q,
  selectedVersion,
  onRetry,
}: {
  read: Read<VersionDetail>;
  pending: boolean;
  target: InspectionTarget;
  q: string;
  selectedVersion: number;
  onRetry: () => void;
}) {
  if (pending)
    return (
      <Box role="status" aria-live="polite">
        <Typography>Loading version v{selectedVersion}…</Typography>
      </Box>
    );
  if (read.status === "ready") {
    const detail = read.value;
    return (
      <Stack
        direction="row"
        spacing={1.25}
        useFlexGap
        sx={{ alignItems: "center", flexWrap: "wrap" }}
      >
        {detail.label && <Typography>{detail.label}</Typography>}
        {detail.is_default && (
          <Chip
            label="Default"
            size="small"
            color="primary"
            variant="outlined"
            sx={{ height: 22, fontSize: "0.75rem" }}
          />
        )}
        <Typography variant="body2" color="text.secondary">
          Registered <RegisteredAt value={detail.registered_at} />
        </Typography>
      </Stack>
    );
  }
  const code = failureCode(read);
  if (code === "version_not_found")
    return (
      <Alert
        severity="warning"
        action={
          <Button
            color="inherit"
            component={RouterLink}
            to={jobUrl({ namespace: target.namespace, id: target.id, q })}
          >
            Job overview
          </Button>
        }
      >
        Version v{selectedVersion} was not found in namespace “
        {target.namespace}”.
      </Alert>
    );
  if (code === "job_not_found")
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
          Retry version
        </Button>
      }
    >
      Could not load version v{selectedVersion}. {read.message}
    </Alert>
  );
}

function VersionsDetails({
  target,
  q,
  selectedVersion,
  versions,
  version,
}: {
  target: InspectionTarget;
  q: string;
  selectedVersion: number;
  versions: Read<VersionSummary[]>;
  version: Read<VersionDetail>;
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
  const narrow = useNarrowLayout();

  const historyRegion = (
    <Box
      ref={historyRegionRef}
      tabIndex={-1}
      role="region"
      aria-label="Version history"
      aria-busy={historyState.pending || undefined}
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
      aria-busy={versionState.pending || undefined}
    >
      <Typography variant="h6" component="h2" sx={{ mb: 1.5 }}>
        Selected version v{selectedVersion}
      </Typography>
      <VersionContent
        read={versionState.read}
        pending={versionState.pending}
        target={target}
        q={q}
        selectedVersion={selectedVersion}
        onRetry={() => {
          beginVersionRetry();
          versionState.retry();
        }}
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

function VersionsLoaderView({ data, q }: { data: LoadedVersion; q: string }) {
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
    <Box
      ref={region}
      tabIndex={-1}
      role="region"
      aria-label="Job inspection"
      aria-busy={busy || undefined}
    >
      <Stack spacing={2.5}>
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
        ) : data.reads.versions && data.reads.version ? (
          <VersionsDetails
            target={target}
            q={q}
            selectedVersion={data.selection.version}
            versions={data.reads.versions}
            version={data.reads.version}
          />
        ) : (
          <Alert severity="error">Could not load version details.</Alert>
        )}
      </Stack>
    </Box>
  );
}

export function VersionsRoute() {
  const data = useLoaderData<VersionLoaderData>();
  const route = readRoute(useLocation());
  if (!data.selection || !data.reads || !route || route.page !== "version")
    return <InvalidRouteNotice />;
  return <VersionsLoaderView data={data as LoadedVersion} q={route.q} />;
}

export function InspectionPending() {
  const route = readRoute(useLocation());
  const target =
    route && (route.page === "overview" || route.page === "version")
      ? route
      : null;
  return (
    <Stack spacing={2.5} aria-busy="true">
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
