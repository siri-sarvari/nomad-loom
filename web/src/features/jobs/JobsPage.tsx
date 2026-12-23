import { useEffect, useRef, useState } from "react";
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
import { Link as RouterLink } from "react-router";
import { listJobs, listNamespaces } from "../../api";
import {
  NamespaceSelector,
  type NamespaceDiscovery,
} from "../../shared/NamespaceSelector";
import { jobUrl, registerUrl } from "../../urls";

type JobSummary = Awaited<ReturnType<typeof listJobs>>[number];

type Props = {
  namespace: string;
  q: string;
  onNamespaceChange: (namespace: string) => void;
  onSearchChange: (q: string) => void;
};

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function useAnnouncement(message: string) {
  const [announcement, setAnnouncement] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setAnnouncement(message), 400);
    return () => clearTimeout(timer);
  }, [message]);
  return announcement;
}

type JobsRead =
  | { status: "loading" }
  | { status: "ready"; jobs: JobSummary[] }
  | { status: "failed"; message: string };

function JobsList({
  namespace,
  q,
  registryEmpty,
  onClearSearch,
}: {
  namespace: string;
  q: string;
  registryEmpty: boolean;
  onClearSearch: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{ attempt: number; state: JobsRead }>({
    attempt: 0,
    state: { status: "loading" },
  });
  useEffect(() => {
    let active = true;
    listJobs(namespace).then(
      (jobs) => {
        if (active) setRead({ attempt, state: { status: "ready", jobs } });
      },
      (error) => {
        if (active)
          setRead({
            attempt,
            state: {
              status: "failed",
              message: errorMessage(error, "Registry request failed."),
            },
          });
      },
    );
    return () => {
      active = false;
    };
  }, [namespace, attempt]);
  const state =
    read.attempt === attempt ? read.state : ({ status: "loading" } as const);
  const region = useRef<HTMLDivElement>(null);
  const focusedAttempt = useRef(0);
  useEffect(() => {
    if (
      attempt === 0 ||
      state.status === "loading" ||
      focusedAttempt.current === attempt
    )
      return;
    focusedAttempt.current = attempt;
    region.current?.focus();
  }, [attempt, state.status]);
  const visibleJobs =
    state.status === "ready"
      ? q
        ? state.jobs.filter((job) =>
            job.job_id.toLowerCase().includes(q.toLowerCase()),
          )
        : state.jobs
      : [];
  const announcement =
    state.status !== "ready" || state.jobs.length === 0
      ? ""
      : visibleJobs.length === 0
        ? "No jobs match the current search."
        : `${visibleJobs.length} ${visibleJobs.length === 1 ? "job" : "jobs"} shown in namespace ${namespace}.`;
  const announced = useAnnouncement(announcement);

  let content;
  if (state.status === "loading") {
    content = (
      <Box role="status" aria-live="polite">
        <Typography sx={{ mb: 1.5 }}>Loading jobs…</Typography>
        <Stack spacing={1} aria-hidden="true">
          <Skeleton variant="rounded" height={36} />
          <Skeleton variant="rounded" height={36} />
          <Skeleton variant="rounded" height={36} />
        </Stack>
      </Box>
    );
  } else if (state.status === "failed") {
    content = (
      <Alert
        severity="error"
        action={
          <Button
            color="inherit"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Retry jobs
          </Button>
        }
      >
        Could not load jobs. {state.message}
      </Alert>
    );
  } else if (state.jobs.length === 0) {
    content = registryEmpty ? (
      <Stack spacing={1.5} sx={{ alignItems: "flex-start" }}>
        <Typography>No jobs are registered yet.</Typography>
        <Button component={RouterLink} to={registerUrl} variant="contained">
          Register the first job
        </Button>
      </Stack>
    ) : (
      <Stack spacing={1.5} sx={{ alignItems: "flex-start" }}>
        <Typography sx={{ overflowWrap: "anywhere" }}>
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
          <Typography sx={{ overflowWrap: "anywhere" }}>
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
                  Versions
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
      {state.status === "ready" && (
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
      {content}
    </Box>
  );
}

export function JobsPage({
  namespace,
  q,
  onNamespaceChange,
  onSearchChange,
}: Props) {
  const [namespaceAttempt, setNamespaceAttempt] = useState(0);
  const [discoveryRead, setDiscoveryRead] = useState<{
    attempt: number;
    state: NamespaceDiscovery;
  }>({
    attempt: 0,
    state: { status: "loading" },
  });
  useEffect(() => {
    let active = true;
    listNamespaces().then(
      (namespaces) => {
        if (active)
          setDiscoveryRead({
            attempt: namespaceAttempt,
            state: { status: "ready", namespaces },
          });
      },
      (error) => {
        if (active)
          setDiscoveryRead({
            attempt: namespaceAttempt,
            state: {
              status: "failed",
              message: errorMessage(error, "Registry request failed."),
            },
          });
      },
    );
    return () => {
      active = false;
    };
  }, [namespaceAttempt]);
  const discovery: NamespaceDiscovery =
    discoveryRead.attempt === namespaceAttempt
      ? discoveryRead.state
      : { status: "loading" };
  const registryEmpty =
    discovery.status === "ready" && discovery.namespaces.length === 0;
  const namespaceGroup = useRef<HTMLDivElement>(null);
  const retryingNamespaces = useRef(false);
  useEffect(() => {
    if (retryingNamespaces.current && discovery.status !== "loading") {
      retryingNamespaces.current = false;
      namespaceGroup.current?.focus();
    }
  }, [discovery.status]);

  const search = useRef<HTMLInputElement>(null);
  function clearSearch() {
    onSearchChange("");
    search.current?.focus();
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
          discovery={discovery}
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
                    sx={{
                      color: "text.secondary",
                      p: 0.5,
                      cursor: "pointer",
                      "&:hover": {
                        color: "text.primary",
                        bgcolor: "action.hover",
                      },
                    }}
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
      {discovery.status === "failed" && (
        <Alert
          severity="warning"
          action={
            <Button
              color="inherit"
              size="small"
              onClick={() => {
                retryingNamespaces.current = true;
                setNamespaceAttempt((value) => value + 1);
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
      />
    </Stack>
  );
}
