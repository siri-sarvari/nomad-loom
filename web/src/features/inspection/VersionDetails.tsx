import type { ReactNode } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  Link,
  Stack,
  Typography,
} from "@mui/material";
import { Link as RouterLink } from "react-router";
import { RegistryError } from "../../api";
import type { Dependent, VersionDetail } from "../../loaders";
import type { Read } from "../../reads";
import type { ScopedRead } from "../../scopedReads";
import { useNarrowLayout } from "../../shared/useNarrowLayout";
import { useRetryFocus } from "../../shared/useRetryFocus";
import { VersionLink } from "../../shared/VersionLink";
import { jobUrl, jobsUrl, versionUrl } from "../../urls";

export type InspectionTarget = { namespace: string; id: string };

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function failureCode(read: Read<unknown>) {
  if (read.status !== "failed") return undefined;
  return read.error instanceof RegistryError ? read.error.code : undefined;
}

function formatRegisteredAt(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateFormatter.format(date);
}

export function RegisteredAt({ value }: { value: string }) {
  return (
    <time dateTime={value} title={value}>
      {formatRegisteredAt(value)}
    </time>
  );
}

function RelationshipHeading({ children }: { children: ReactNode }) {
  return (
    <Typography variant="h6" component="h3" sx={{ fontWeight: 600 }}>
      {children}
    </Typography>
  );
}

function VersionFailure({
  read,
  mode,
  target,
  q,
  version,
  onRetry,
}: {
  read: Read<VersionDetail>;
  mode: "summary" | "full";
  target: InspectionTarget;
  q: string;
  version: number;
  onRetry: () => void;
}) {
  const code = failureCode(read);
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
  if (code === "version_not_found") {
    const message =
      mode === "summary"
        ? `Default version v${version} was not found in namespace “${target.namespace}”.`
        : `Version v${version} was not found in namespace “${target.namespace}”.`;
    if (mode === "summary") return <Alert severity="warning">{message}</Alert>;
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
        {message}
      </Alert>
    );
  }
  if (read.status !== "failed") return null;
  return (
    <Alert
      severity="error"
      action={
        <Button color="inherit" onClick={onRetry}>
          {mode === "summary" ? "Retry default version" : "Retry version"}
        </Button>
      }
    >
      {mode === "summary"
        ? `Could not load default version. ${read.message}`
        : `Could not load version v${version}. ${read.message}`}
    </Alert>
  );
}

function DependenciesList({
  mode,
  target,
  q,
  version,
  detail,
  onRetryDetail,
}: {
  mode: "summary" | "full";
  target: InspectionTarget;
  q: string;
  version: number;
  detail: ScopedRead<VersionDetail>;
  onRetryDetail: () => void;
}) {
  const ready = detail.read.status === "ready" ? detail.read.value : null;
  const heading =
    mode === "full" && ready
      ? `Depends on (${ready.dependencies.length})`
      : "Depends on";
  let content;
  if (detail.pending) {
    content = (
      <Typography color="text.secondary">Loading prerequisites…</Typography>
    );
  } else if (ready) {
    if (ready.dependencies.length === 0) {
      content = <Typography color="text.secondary">None</Typography>;
    } else {
      content = (
        <Stack
          component="ul"
          aria-label="Direct prerequisites"
          spacing={0.5}
          sx={{ listStyle: "none", m: 0, p: 0 }}
        >
          {ready.dependencies.map((dependency) => (
            <Box
              component="li"
              key={`${dependency.job_id}\u0000${dependency.version}`}
            >
              <VersionLink
                target={{
                  namespace: target.namespace,
                  id: dependency.job_id,
                  version: dependency.version,
                  q,
                }}
              />
            </Box>
          ))}
        </Stack>
      );
    }
  } else {
    content = (
      <VersionFailure
        read={detail.read}
        mode={mode}
        target={target}
        q={q}
        version={version}
        onRetry={onRetryDetail}
      />
    );
  }
  return (
    <Box
      component="section"
      role="region"
      aria-label="Depends on"
      sx={{ minWidth: 0 }}
    >
      <Stack spacing={1}>
        <RelationshipHeading>{heading}</RelationshipHeading>
        {content}
      </Stack>
    </Box>
  );
}

function RequiredByList({
  mode,
  target,
  q,
  version,
  dependents,
}: {
  mode: "summary" | "full";
  target: InspectionTarget;
  q: string;
  version: number;
  dependents: ScopedRead<Dependent[]>;
}) {
  const [region, beginRetry] = useRetryFocus(dependents.pending);
  const ready =
    dependents.read.status === "ready" ? dependents.read.value : null;
  const references = ready
    ? ready.filter((entry) => entry.required_version === version)
    : null;
  const heading =
    mode === "full" && references
      ? `Required by (${references.length})`
      : "Required by";
  let content;
  if (dependents.pending) {
    content = (
      <Box role="status" aria-live="polite">
        <Typography color="text.secondary">
          Loading required-by references…
        </Typography>
      </Box>
    );
  } else if (references) {
    if (references.length === 0) {
      content = <Typography color="text.secondary">None</Typography>;
    } else {
      content = (
        <Stack
          component="ul"
          aria-label="Direct dependents"
          spacing={0.5}
          sx={{ listStyle: "none", m: 0, p: 0 }}
        >
          {references.map((reference) => (
            <Box
              component="li"
              key={`${reference.job_id}\u0000${reference.version}`}
            >
              <VersionLink
                target={{
                  namespace: target.namespace,
                  id: reference.job_id,
                  version: reference.version,
                  q,
                }}
              />
            </Box>
          ))}
        </Stack>
      );
    }
  } else if (dependents.read.status === "failed") {
    content = (
      <Alert
        severity="error"
        action={
          <Button
            color="inherit"
            onClick={() => {
              beginRetry();
              dependents.retry();
            }}
          >
            Retry required by
          </Button>
        }
      >
        Could not load incoming references. {dependents.read.message}
      </Alert>
    );
  }
  return (
    <Box
      ref={region}
      tabIndex={-1}
      component="section"
      role="region"
      aria-label="Required by"
      sx={{ minWidth: 0 }}
    >
      <Stack spacing={1}>
        <RelationshipHeading>{heading}</RelationshipHeading>
        {content}
      </Stack>
    </Box>
  );
}

function VersionMetadata({
  mode,
  target,
  q,
  detail,
}: {
  mode: "summary" | "full";
  target: InspectionTarget;
  q: string;
  detail: VersionDetail;
}) {
  const narrow = useNarrowLayout();
  if (mode === "summary")
    return (
      <Stack
        direction={narrow ? "column" : "row"}
        spacing={1.5}
        useFlexGap
        sx={{
          alignItems: narrow ? "flex-start" : "center",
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
        {!narrow && <Box sx={{ flexGrow: 1 }} />}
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

export function VersionDetails({
  mode,
  target,
  q,
  version,
  detail,
  dependents,
  onRetryDetail,
  source,
}: {
  mode: "summary" | "full";
  target: InspectionTarget;
  q: string;
  version: number;
  detail: ScopedRead<VersionDetail>;
  dependents: ScopedRead<Dependent[]>;
  onRetryDetail: () => void;
  source?: ReactNode;
}) {
  const narrow = useNarrowLayout();
  const ready = detail.read.status === "ready" ? detail.read.value : null;
  return (
    <Stack spacing={2}>
      {detail.pending ? (
        <Box role="status" aria-live="polite">
          <Typography>
            {mode === "summary"
              ? "Loading default version…"
              : `Loading version v${version}…`}
          </Typography>
        </Box>
      ) : ready ? (
        <VersionMetadata mode={mode} target={target} q={q} detail={ready} />
      ) : null}
      <Stack
        direction={narrow ? "column" : "row"}
        spacing={2}
        sx={{ alignItems: "flex-start" }}
      >
        <Box sx={{ flex: narrow ? undefined : "1 1 0", minWidth: 0 }}>
          <DependenciesList
            mode={mode}
            target={target}
            q={q}
            version={version}
            detail={detail}
            onRetryDetail={onRetryDetail}
          />
        </Box>
        <Box sx={{ flex: narrow ? undefined : "1 1 0", minWidth: 0 }}>
          <RequiredByList
            mode={mode}
            target={target}
            q={q}
            version={version}
            dependents={dependents}
          />
        </Box>
      </Stack>
      {ready ? source : null}
    </Stack>
  );
}
