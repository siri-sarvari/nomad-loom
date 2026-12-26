import type { ReactNode } from "react";
import { Alert, Box, Button, Paper, Stack, Typography } from "@mui/material";
import type { Dependent, JobDetail, VersionSummary } from "../../loaders";
import type { ScopedRead } from "../../scopedReads";
import { SummaryTable, type SummaryRow } from "../../shared/SummaryTable";
import { useRetryFocus } from "../../shared/useRetryFocus";
import { RegisteredAt } from "../../shared/VersionMetadata";

function versionValue(summary: VersionSummary): ReactNode {
  return (
    <Box component="span">
      Version v{summary.version} ·{" "}
      <RegisteredAt value={summary.registered_at} />
    </Box>
  );
}

function labelsValue(versions: readonly VersionSummary[]) {
  const labeled = [...versions]
    .filter((summary) => summary.label !== null)
    .sort((a, b) => a.version - b.version);
  if (labeled.length === 0) return "None";
  return labeled
    .map((summary) => `${summary.label} (v${summary.version})`)
    .join(", ");
}

function dependentsValue(dependents: ScopedRead<Dependent[]>): ReactNode {
  if (dependents.pending) return "Loading…";
  if (dependents.read.status !== "ready") return "Unavailable";
  const references = dependents.read.value;
  if (references.length === 0) return "None";
  const jobs = new Set(references.map((reference) => reference.job_id)).size;
  return `${jobs} ${jobs === 1 ? "job" : "jobs"} · ${references.length} ${
    references.length === 1 ? "reference" : "references"
  }`;
}

export function JobSummary({
  job,
  versions,
  dependents,
}: {
  job: JobDetail;
  versions: ScopedRead<VersionSummary[]>;
  dependents: ScopedRead<Dependent[]>;
}) {
  const [region, beginRetry] = useRetryFocus(versions.pending);
  const versionsReady =
    versions.read.status === "ready" && !versions.pending
      ? [...versions.read.value].sort((a, b) => a.version - b.version)
      : null;
  const versionsStatus = versions.pending ? "Loading…" : "Unavailable";
  const rows: SummaryRow[] = [
    { label: "Namespace", value: job.namespace },
    { label: "Registered versions", value: job.version_count },
  ];
  if (versionsReady) {
    const first = versionsReady[0];
    const latest = versionsReady[versionsReady.length - 1];
    rows.push(
      {
        label: "First registered",
        value: first ? versionValue(first) : "None",
      },
      {
        label: "Latest registered",
        value: latest ? versionValue(latest) : "None",
      },
      { label: "Labels", value: labelsValue(versionsReady) },
    );
  } else {
    rows.push(
      { label: "First registered", value: versionsStatus },
      { label: "Latest registered", value: versionsStatus },
      { label: "Labels", value: versionsStatus },
    );
  }
  rows.push({
    label: "Required by other jobs",
    value: dependentsValue(dependents),
  });
  const versionsFailure =
    versions.read.status === "failed" ? versions.read : null;
  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 } }}>
      <Box ref={region} tabIndex={-1} role="region" aria-label="Job summary">
        <Stack spacing={1.5}>
          <Typography variant="h6" component="h2">
            Job summary
          </Typography>
          <SummaryTable label="Job summary" rows={rows} />
          {versionsFailure && (
            <Alert
              severity="error"
              action={
                <Button
                  color="inherit"
                  size="small"
                  onClick={() => {
                    beginRetry();
                    versions.retry();
                  }}
                  loading={versions.pending}
                  disabled={versions.pending}
                >
                  Retry summary
                </Button>
              }
            >
              {versions.pending
                ? "Refreshing version summary…"
                : `Could not load version summary. ${versionsFailure.message}`}
            </Alert>
          )}
        </Stack>
      </Box>
    </Paper>
  );
}
