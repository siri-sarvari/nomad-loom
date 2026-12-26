import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  IconButton,
  InputAdornment,
  Link,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import {
  Link as RouterLink,
  useLoaderData,
  useLocation,
  useNavigate,
  useNavigation,
  useRevalidator,
} from "react-router";
import type { JobSummary, JobsLoaderData } from "../../loaders";
import { pendingNavigationStatus } from "../../pendingNavigation";
import type { Read } from "../../reads";
import { readJobsResource, readNamespacesResource } from "../../resources";
import { useScopedRead } from "../../scopedReads";
import { AutoDismissNotice } from "../../shared/AutoDismissNotice";
import { useJobsSnapshot } from "../../snapshotReads";
import { focusWithoutScroll } from "../../shared/viewport";
import {
  NamespaceSelector,
  type NamespaceDiscovery,
} from "../../shared/NamespaceSelector";
import {
  formatRemovalNotice,
  readRemovalNotice,
} from "../../shared/removalNotice";
import { useRetryFocus } from "../../shared/useRetryFocus";
import { jobUrl, jobsUrl, readRoute, registerUrl } from "../../urls";

type Props = {
  namespace: string;
  q: string;
  discovery: Read<string[]>;
  discoveryPending: boolean;
  onRetryDiscovery: () => void;
  jobs: Read<JobSummary[]>;
  jobsPending: boolean;
  onRetryJobs: () => void;
  refreshing: boolean;
  navigationStatus: string | null;
  stale: string | null;
  onRetryRefresh: () => void;
  onNamespaceChange: (namespace: string) => void;
  onSearchChange: (q: string) => void;
};

function useAnnouncement(message: string) {
  const [announcement, setAnnouncement] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setAnnouncement(message), 400);
    return () => clearTimeout(timer);
  }, [message]);
  return announcement;
}

function JobsList({
  namespace,
  q,
  registryEmpty,
  onClearSearch,
  read,
  pending,
  onRetry,
  refreshing,
  navigating,
  stale,
  onRetryRefresh,
}: {
  namespace: string;
  q: string;
  registryEmpty: boolean;
  onClearSearch: () => void;
  read: Read<JobSummary[]>;
  pending: boolean;
  onRetry: () => void;
  refreshing: boolean;
  navigating: boolean;
  stale: string | null;
  onRetryRefresh: () => void;
}) {
  const loading = pending && read.status === "failed";
  const [region, beginRetry] = useRetryFocus(pending || refreshing);
  const visibleJobs =
    read.status === "ready"
      ? q
        ? read.value.filter((job) =>
            job.job_id.toLowerCase().includes(q.toLowerCase()),
          )
        : read.value
      : [];
  const announcement =
    loading || read.status !== "ready" || read.value.length === 0
      ? ""
      : visibleJobs.length === 0
        ? "No jobs match the current search."
        : `${visibleJobs.length} ${visibleJobs.length === 1 ? "job" : "jobs"} shown in namespace ${namespace}.`;
  const announced = useAnnouncement(announcement);

  let content;
  if (read.status === "failed") {
    content = (
      <Alert
        severity="error"
        action={
          <Button
            color="inherit"
            onClick={() => {
              beginRetry();
              onRetry();
            }}
          >
            Retry jobs
          </Button>
        }
      >
        Could not load jobs. {read.message}
      </Alert>
    );
  } else if (read.value.length === 0) {
    content = registryEmpty ? (
      <Stack spacing={1.5} sx={{ alignItems: "flex-start" }}>
        <Typography>No jobs are registered yet.</Typography>
        <Button component={RouterLink} to={registerUrl} variant="contained">
          Register the first job
        </Button>
      </Stack>
    ) : (
      <Stack spacing={1.5} sx={{ alignItems: "flex-start" }}>
        <Typography>
          No jobs are registered in namespace “{namespace}”.
        </Typography>
        <Typography color="text.secondary">
          Choose another namespace or register a job.
        </Typography>
        <Button component={RouterLink} to={registerUrl} variant="outlined">
          Register a job
        </Button>
      </Stack>
    );
  } else {
    content =
      visibleJobs.length === 0 ? (
        <Stack spacing={1.5} sx={{ alignItems: "flex-start" }}>
          <Typography>
            No jobs in namespace “{namespace}” match “{q}”.
          </Typography>
          <Button variant="outlined" onClick={onClearSearch}>
            Clear search
          </Button>
        </Stack>
      ) : (
        <TableContainer>
          <Table
            aria-label={`Jobs in namespace ${namespace}`}
            sx={{
              tableLayout: "fixed",
              "& .MuiTableCell-root": { px: { xs: 1, sm: 2 } },
            }}
          >
            <TableHead>
              <TableRow>
                <TableCell sx={{ width: { xs: "35%", sm: "50%", md: "60%" } }}>
                  Job ID
                </TableCell>
                <TableCell sx={{ width: { xs: "32%", sm: "27%", md: "22%" } }}>
                  Default version
                </TableCell>
                <TableCell sx={{ width: { xs: "33%", sm: "23%", md: "18%" } }}>
                  Version count
                </TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {visibleJobs.map((job) => (
                <TableRow key={job.job_id}>
                  <TableCell>
                    <Link
                      component={RouterLink}
                      to={jobUrl({ namespace, id: job.job_id, q })}
                    >
                      {job.job_id}
                    </Link>
                  </TableCell>
                  <TableCell>v{job.default_version}</TableCell>
                  <TableCell>{job.version_count}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      );
  }

  return (
    <Box ref={region} tabIndex={-1} role="region" aria-label="Jobs results">
      {!loading && read.status === "ready" && (
        <Box
          role="status"
          aria-live="polite"
          sx={{
            position: "absolute",
            width: "1px",
            height: "1px",
            p: 0,
            m: "-1px",
            overflow: "hidden",
            clip: "rect(0 0 0 0)",
            whiteSpace: "nowrap",
            border: 0,
          }}
        >
          {announced}
        </Box>
      )}
      {loading ? (
        <Box role="status" aria-live="polite">
          <Typography sx={{ mb: 1.5 }}>Loading jobs…</Typography>
          <Stack spacing={1} aria-hidden="true">
            <Skeleton variant="rounded" height={36} />
            <Skeleton variant="rounded" height={36} />
            <Skeleton variant="rounded" height={36} />
          </Stack>
        </Box>
      ) : (
        <>
          {stale && (
            <Alert
              severity="warning"
              sx={{ mb: 2 }}
              action={
                <Button
                  color="inherit"
                  size="small"
                  onClick={() => {
                    beginRetry();
                    onRetryRefresh();
                  }}
                  disabled={refreshing}
                  loading={refreshing}
                >
                  Retry refresh
                </Button>
              }
            >
              {stale}
            </Alert>
          )}
          <Box aria-busy={refreshing || navigating || undefined}>{content}</Box>
        </>
      )}
    </Box>
  );
}

export function JobsPage({
  namespace,
  q,
  discovery,
  discoveryPending,
  onRetryDiscovery,
  jobs,
  jobsPending,
  onRetryJobs,
  refreshing,
  navigationStatus,
  stale,
  onRetryRefresh,
  onNamespaceChange,
  onSearchChange,
}: Props) {
  const discoveryLoading = discoveryPending && discovery.status === "failed";
  const discoveryView: NamespaceDiscovery = discoveryLoading
    ? { status: "loading" }
    : discovery.status === "ready"
      ? { status: "ready", namespaces: discovery.value }
      : { status: "failed", message: discovery.message };
  const registryEmpty =
    discovery.status === "ready" && discovery.value.length === 0;
  const [namespaceGroup, beginNamespaceRetry] = useRetryFocus(discoveryPending);

  const search = useRef<HTMLInputElement>(null);
  function clearSearch() {
    onSearchChange("");
    focusWithoutScroll(search.current);
  }

  return (
    <Stack spacing={2.5}>
      <Stack
        direction={{ xs: "column", md: "row" }}
        spacing={2}
        useFlexGap
        sx={{
          alignItems: { md: "flex-start" },
          justifyContent: "space-between",
          flexWrap: "wrap",
        }}
      >
        <NamespaceSelector
          value={namespace}
          discovery={discoveryView}
          onSelect={onNamespaceChange}
          rootRef={namespaceGroup}
        />
        <TextField
          label="Search jobs"
          value={q}
          onChange={(event) => onSearchChange(event.target.value)}
          inputRef={search}
          size="small"
          sx={{
            flexGrow: 1,
            minWidth: 0,
            maxWidth: { md: 440 },
            width: { xs: "100%", md: "auto" },
          }}
          slotProps={{
            input: {
              endAdornment: q ? (
                <InputAdornment position="end">
                  <IconButton
                    aria-label="Clear search text"
                    size="small"
                    onClick={clearSearch}
                  >
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 16 16"
                      aria-hidden="true"
                    >
                      <path
                        d="M4 4l8 8M12 4l-8 8"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                      />
                    </svg>
                  </IconButton>
                </InputAdornment>
              ) : undefined,
            },
            htmlInput: {
              autoComplete: "off",
              spellCheck: false,
              role: "searchbox",
            },
          }}
        />
      </Stack>
      {refreshing || navigationStatus ? (
        <Typography role="status" variant="body2" color="text.secondary">
          {refreshing ? "Refreshing jobs…" : navigationStatus}
        </Typography>
      ) : null}
      {discovery.status === "failed" && !discoveryLoading && (
        <Alert
          severity="warning"
          action={
            <Button
              color="inherit"
              size="small"
              onClick={() => {
                beginNamespaceRetry();
                onRetryDiscovery();
              }}
            >
              Retry namespaces
            </Button>
          }
        >
          Could not load namespaces. {discovery.message} Enter a namespace
          manually or retry.
        </Alert>
      )}
      <JobsList
        key={namespace}
        namespace={namespace}
        q={q}
        registryEmpty={registryEmpty}
        onClearSearch={clearSearch}
        read={jobs}
        pending={jobsPending}
        onRetry={onRetryJobs}
        refreshing={refreshing}
        navigating={navigationStatus !== null}
        stale={stale}
        onRetryRefresh={onRetryRefresh}
      />
    </Stack>
  );
}

export function JobsPending() {
  return (
    <Stack spacing={2.5}>
      <Stack
        direction={{ xs: "column", md: "row" }}
        spacing={2}
        useFlexGap
        sx={{
          alignItems: { md: "flex-start" },
          justifyContent: "space-between",
          flexWrap: "wrap",
        }}
      >
        <Stack spacing={1} sx={{ width: { xs: "100%", sm: 280 } }}>
          <Skeleton variant="rounded" height={56} aria-hidden="true" />
          <Typography variant="body2" color="text.secondary" role="status">
            Loading namespaces…
          </Typography>
        </Stack>
        <Skeleton
          variant="rounded"
          height={56}
          aria-hidden="true"
          sx={{
            flexGrow: 1,
            minWidth: 0,
            maxWidth: { md: 440 },
            width: { xs: "100%", md: "auto" },
          }}
        />
      </Stack>
      <Box role="status" aria-live="polite">
        <Typography sx={{ mb: 1.5 }}>Loading jobs…</Typography>
        <Stack spacing={1} aria-hidden="true">
          <Skeleton variant="rounded" height={36} />
          <Skeleton variant="rounded" height={36} />
          <Skeleton variant="rounded" height={36} />
        </Stack>
      </Box>
    </Stack>
  );
}

type LoadedJobsData = Extract<JobsLoaderData, { resource: string }>;

function RemovalSuccessNotice() {
  const location = useLocation();
  const [notice, setNotice] = useState(() => readRemovalNotice(location.state));
  useEffect(() => {
    if (!notice) return;
    const state = window.history.state;
    if (state && typeof state === "object" && "usr" in state) {
      // Clear the one-shot location state so reloads and history do not
      // announce the same removal again.
      window.history.replaceState({ ...state, usr: null }, "");
    }
  }, [notice]);
  if (!notice) return null;
  return (
    <AutoDismissNotice onClose={() => setNotice(null)}>
      {formatRemovalNotice(notice)}
    </AutoDismissNotice>
  );
}

function JobsLoaderView({ data }: { data: LoadedJobsData }) {
  const location = useLocation();
  const navigate = useNavigate();
  const navigation = useNavigation();
  const revalidator = useRevalidator();
  const route = readRoute(location);
  const namespace = data.selection.namespace;
  const q = route?.page === "jobs" ? route.q : "";
  const snapshot = useJobsSnapshot(data);
  const effective = snapshot.data;
  const namespaces = useScopedRead(
    effective.reads.namespaces,
    readNamespacesResource,
  );
  const loadJobs = useCallback(
    (signal: AbortSignal | undefined) => readJobsResource(namespace, signal),
    [namespace],
  );
  const jobs = useScopedRead(effective.reads.jobs, loadJobs);

  function selectNamespace(next: string) {
    if (next === namespace) return;
    navigate(jobsUrl({ namespace: next, q }));
  }
  function changeSearch(next: string) {
    if (next === q) return;
    navigate(jobsUrl({ namespace, q: next }), { replace: true });
  }

  const pendingRoute =
    navigation.state === "loading" && navigation.location
      ? readRoute(navigation.location)
      : null;
  const switchingNamespace =
    navigation.state === "loading" &&
    pendingRoute?.page === "jobs" &&
    pendingRoute.namespace !== namespace;
  const navigationStatus = pendingNavigationStatus(
    navigation.location,
    navigation.state,
  );
  const refreshing = revalidator.state === "loading";

  if (switchingNamespace) return <JobsPending />;

  return (
    <>
      <RemovalSuccessNotice />
      <JobsPage
        namespace={namespace}
        q={q}
        discovery={namespaces.read}
        discoveryPending={namespaces.pending}
        onRetryDiscovery={namespaces.retry}
        jobs={jobs.read}
        jobsPending={jobs.pending}
        onRetryJobs={jobs.retry}
        refreshing={refreshing}
        navigationStatus={navigationStatus}
        stale={snapshot.stale}
        onRetryRefresh={() => {
          void revalidator.revalidate();
        }}
        onNamespaceChange={selectNamespace}
        onSearchChange={changeSearch}
      />
    </>
  );
}

export function JobsRoute() {
  const data = useLoaderData<JobsLoaderData>();
  if (!data.selection || !data.reads)
    return (
      <Typography color="text.secondary">
        Check the address or return to Jobs.
      </Typography>
    );
  return <JobsLoaderView data={data as LoadedJobsData} />;
}
