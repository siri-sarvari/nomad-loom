import { useEffect, useReducer } from "react";
import type {
  JobsLoaderData,
  OverviewLoaderData,
  VersionLoaderData,
} from "./loaders";
import { failureCode, type Read } from "./reads";

type LoadedJobs = Extract<JobsLoaderData, { resource: string }>;
type LoadedOverview = Extract<OverviewLoaderData, { resource: string }>;
type LoadedVersion = Extract<VersionLoaderData, { resource: string }>;
type JobsRead = LoadedJobs["reads"]["jobs"];
type ReadFailure = Extract<Read<unknown>, { status: "failed" }>;

type SnapshotState<S> = { resource: string; data: S } | null;

type Resolution<D> = {
  data: D;
  stale: string | null;
  reason: string | null;
};

type SnapshotPolicy<D extends { resource: string }, S> = {
  capture: (data: D) => S | null;
  invalidate: (data: D, snapshot: S) => boolean;
  resolve: (data: D, snapshot: S | null) => Resolution<D>;
};

function snapshotReducer<S>(
  current: SnapshotState<S>,
  next: SnapshotState<S> | null,
): SnapshotState<S> {
  if (next === null) return current === null ? current : null;
  if (
    current &&
    current.resource === next.resource &&
    current.data === next.data
  )
    return current;
  return next;
}

function useSnapshot<D extends { resource: string }, S>(
  data: D,
  policy: SnapshotPolicy<D, S>,
): Resolution<D> {
  const [stored, update] = useReducer(
    snapshotReducer<S>,
    null as SnapshotState<S>,
  );
  const captured = policy.capture(data);
  const matching =
    stored && stored.resource === data.resource ? stored.data : null;
  const invalidated = matching !== null && policy.invalidate(data, matching);
  const usable =
    captured === null && matching !== null && !invalidated ? matching : null;
  const resolved = policy.resolve(data, usable);

  useEffect(() => {
    if (captured !== null) {
      update({ resource: data.resource, data: captured });
      return;
    }
    if (stored && (stored.resource !== data.resource || invalidated)) {
      update(null);
    }
  }, [captured, data.resource, invalidated, stored]);

  return resolved;
}

function isAuthoritativeMissing(read: Read<unknown>) {
  const code = failureCode(read);
  return code === "job_not_found" || code === "version_not_found";
}

function missingJobRead(
  reads: readonly (Read<unknown> | null | undefined)[],
): ReadFailure | null {
  for (const read of reads) {
    if (
      read &&
      read.status === "failed" &&
      failureCode(read) === "job_not_found"
    )
      return read;
  }
  return null;
}

const jobsSnapshotPolicy: SnapshotPolicy<LoadedJobs, JobsRead> = {
  capture: (data) =>
    data.reads.jobs.status === "ready" ? data.reads.jobs : null,
  invalidate: (data) => isAuthoritativeMissing(data.reads.jobs),
  resolve: (data, snapshot) => {
    const jobs = data.reads.jobs;
    if (
      snapshot !== null &&
      jobs.status === "failed" &&
      !isAuthoritativeMissing(jobs)
    ) {
      return {
        data: { ...data, reads: { ...data.reads, jobs: snapshot } },
        stale: `Could not refresh jobs. The previous list is still shown. ${jobs.message}`,
        reason: `Could not refresh jobs. ${jobs.message}`,
      };
    }
    return { data, stale: null, reason: null };
  },
};

export function useJobsSnapshot(data: LoadedJobs) {
  const { data: effective, stale } = useSnapshot(data, jobsSnapshotPolicy);
  return { data: effective, stale };
}

const overviewSnapshotPolicy: SnapshotPolicy<LoadedOverview, LoadedOverview> = {
  capture: (data) => {
    const { job, versions, version, dependents } = data.reads;
    if (missingJobRead([job, versions, version, dependents]) !== null)
      return null;
    return job.status === "ready" &&
      versions !== null &&
      version?.status === "ready" &&
      dependents !== null
      ? data
      : null;
  },
  invalidate: (data, snapshot) => {
    const { job, versions, version, dependents } = data.reads;
    if (missingJobRead([job, versions, version, dependents]) !== null)
      return true;
    if (
      version?.status === "failed" &&
      failureCode(version) === "version_not_found"
    )
      return true;
    if (job.status !== "ready") return false;
    const retainedJob = snapshot.reads.job;
    if (retainedJob.status !== "ready") return true;
    return retainedJob.value.default_version !== job.value.default_version;
  },
  resolve: (data, snapshot) => {
    const { job, versions, version, dependents } = data.reads;
    const missingJob = missingJobRead([job, versions, version, dependents]);
    if (missingJob !== null)
      return {
        data: { ...data, reads: { ...data.reads, job: missingJob } },
        stale: null,
        reason: null,
      };
    if (snapshot === null) return { data, stale: null, reason: null };
    if (job.status === "failed") {
      const reason = `Could not refresh job metadata. ${job.message}`;
      return {
        data: { ...data, reads: snapshot.reads },
        stale: `Could not refresh job details. The previous details are still shown. ${reason}`,
        reason,
      };
    }
    if (job.status === "ready" && version?.status === "failed") {
      const retainedJob = snapshot.reads.job;
      const retainedVersion = snapshot.reads.version;
      if (
        retainedJob.status !== "ready" ||
        !retainedVersion ||
        retainedVersion.status !== "ready"
      )
        return { data, stale: null, reason: null };
      const reason = `Could not refresh default version v${job.value.default_version}. ${version.message}`;
      return {
        data: {
          ...data,
          reads: {
            ...data.reads,
            job: retainedJob,
            versions: snapshot.reads.versions,
            version: retainedVersion,
            dependents: dependents ?? snapshot.reads.dependents,
          },
        },
        stale: `Could not refresh job details. The previous details are still shown. ${reason}`,
        reason,
      };
    }
    return { data, stale: null, reason: null };
  },
};

export function useOverviewSnapshot(data: LoadedOverview) {
  const { data: effective, stale } = useSnapshot(data, overviewSnapshotPolicy);
  return { data: effective, stale };
}

const versionSnapshotPolicy: SnapshotPolicy<LoadedVersion, LoadedVersion> = {
  capture: (data) => {
    const { job, versions, version, dependents } = data.reads;
    if (missingJobRead([job, versions, version, dependents]) !== null)
      return null;
    return job.status === "ready" &&
      versions !== null &&
      version?.status === "ready" &&
      dependents !== null
      ? data
      : null;
  },
  invalidate: (data, snapshot) => {
    const { job, versions, version, dependents } = data.reads;
    if (missingJobRead([job, versions, version, dependents]) !== null)
      return true;
    if (
      version?.status === "failed" &&
      failureCode(version) === "version_not_found"
    )
      return true;
    if (job.status !== "ready") return false;
    const retainedJob = snapshot.reads.job;
    if (retainedJob.status !== "ready") return true;
    return retainedJob.value.default_version !== job.value.default_version;
  },
  resolve: (data, snapshot) => {
    const { job, versions, version, dependents } = data.reads;
    const missingJob = missingJobRead([job, versions, version, dependents]);
    if (missingJob !== null)
      return {
        data: { ...data, reads: { ...data.reads, job: missingJob } },
        stale: null,
        reason: null,
      };
    const versionMissing =
      version?.status === "failed" &&
      failureCode(version) === "version_not_found";
    const refreshFailure =
      job.status === "failed"
        ? isAuthoritativeMissing(job)
          ? null
          : `Could not refresh job metadata. ${job.message}`
        : job.status === "ready" && version?.status === "failed"
          ? isAuthoritativeMissing(version)
            ? null
            : `Could not refresh version v${data.selection.version}. ${version.message}`
          : null;
    if (versionMissing) return { data, stale: null, reason: null };
    if (snapshot === null) return { data, stale: null, reason: refreshFailure };
    if (job.status === "failed") {
      const reason =
        refreshFailure ?? `Could not refresh job metadata. ${job.message}`;
      return {
        data: { ...data, reads: snapshot.reads },
        stale: `Could not refresh the latest job details. The previous details are still shown. ${reason}`,
        reason,
      };
    }
    if (job.status === "ready" && version?.status === "failed") {
      const retainedJob = snapshot.reads.job;
      const retainedVersion = snapshot.reads.version;
      if (
        retainedJob.status !== "ready" ||
        !retainedVersion ||
        retainedVersion.status !== "ready"
      )
        return { data, stale: null, reason: refreshFailure };
      const reason =
        refreshFailure ??
        `Could not refresh version v${data.selection.version}. ${version.message}`;
      return {
        data: {
          ...data,
          reads: {
            ...data.reads,
            job: retainedJob,
            versions: versions ?? snapshot.reads.versions,
            version: retainedVersion,
            dependents: dependents ?? snapshot.reads.dependents,
          },
        },
        stale: `Could not refresh the latest job details. The previous details are still shown. ${reason}`,
        reason,
      };
    }
    return { data, stale: null, reason: refreshFailure };
  },
};

export function useVersionSnapshot(data: LoadedVersion) {
  const {
    data: effective,
    stale,
    reason,
  } = useSnapshot(data, versionSnapshotPolicy);
  const versionMissing = Boolean(
    effective.reads.job.status === "ready" &&
    effective.reads.version?.status === "failed" &&
    failureCode(effective.reads.version) === "version_not_found",
  );
  return {
    data: effective,
    stale,
    refreshFailure: reason,
    versionMissing,
  };
}
