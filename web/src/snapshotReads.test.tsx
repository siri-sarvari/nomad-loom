// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { RegistryError } from "./api";
import type {
  Dependent,
  JobDetail,
  JobSummary,
  JobsLoaderData,
  OverviewLoaderData,
  VersionDetail,
  VersionLoaderData,
  VersionSummary,
} from "./loaders";
import { resourceKey, type Read } from "./reads";
import {
  useJobsSnapshot,
  useOverviewSnapshot,
  useVersionSnapshot,
} from "./snapshotReads";

type LoadedJobs = Extract<JobsLoaderData, { resource: string }>;
type LoadedOverview = Extract<OverviewLoaderData, { resource: string }>;
type LoadedVersion = Extract<VersionLoaderData, { resource: string }>;

function ready<T>(resource: string, value: T): Read<T> {
  return { resource, status: "ready", value };
}

function failed<T>(
  resource: string,
  message = "Unavailable.",
  code?: "job_not_found" | "version_not_found",
): Read<T> {
  const error = new RegistryError(
    code ? 404 : 500,
    code ?? "internal_error",
    message,
    "failed",
  );
  return { resource, status: "failed", message, error };
}

function jobSummary(
  id = "catalog-api",
  namespace = "dev",
  defaultVersion = 2,
): JobSummary {
  return {
    job_id: id,
    namespace,
    default_version: defaultVersion,
    version_count: 2,
    modify_index: 2,
  };
}

function jobDetail(
  id = "catalog-api",
  namespace = "dev",
  defaultVersion = 2,
): JobDetail {
  return {
    job_id: id,
    namespace,
    default_version: defaultVersion,
    version_count: 2,
    modify_index: 2,
  };
}

function versionDetail(
  id = "catalog-api",
  namespace = "dev",
  version = 2,
  dependencies: Array<{ job_id: string; version: number }> = [],
): VersionDetail {
  return {
    job_id: id,
    namespace,
    version,
    label: "stable",
    registered_at: "2026-12-18T14:30:00Z",
    is_default: true,
    dependencies,
  };
}

function versionSummary(version = 2): VersionSummary {
  return {
    version,
    label: "stable",
    registered_at: "2026-12-18T14:30:00Z",
    is_default: version === 2,
  };
}

function dependent(
  job_id = "gateway",
  version = 1,
  required_version = 2,
): Dependent {
  return { job_id, version, required_version };
}

function jobsData(
  namespace: string,
  jobs: Read<JobSummary[]>,
  namespaces: Read<string[]> = ready(resourceKey("namespaces"), [
    "default",
    "dev",
  ]),
): LoadedJobs {
  return {
    resource: resourceKey("jobs", namespace),
    selection: { page: "jobs", namespace },
    reads: { namespaces, jobs },
  };
}

function overviewData({
  namespace = "dev",
  id = "catalog-api",
  defaultVersion = 2,
  job = ready(
    resourceKey("job", namespace, id),
    jobDetail(id, namespace, defaultVersion),
  ),
  version = ready(
    resourceKey("version", namespace, id, defaultVersion),
    versionDetail(id, namespace, defaultVersion),
  ),
  dependents = ready(resourceKey("dependents", namespace, id), [dependent()]),
}: {
  namespace?: string;
  id?: string;
  defaultVersion?: number;
  job?: Read<JobDetail>;
  version?: Read<VersionDetail> | null;
  dependents?: Read<Dependent[]> | null;
} = {}): LoadedOverview {
  return {
    resource: resourceKey("overview", namespace, id),
    selection: { page: "overview", namespace, id },
    reads: { job, version, dependents },
  };
}

function versionData({
  namespace = "dev",
  id = "catalog-api",
  selectedVersion = 2,
  defaultVersion = 2,
  job = ready(
    resourceKey("job", namespace, id),
    jobDetail(id, namespace, defaultVersion),
  ),
  versions = ready(resourceKey("versions", namespace, id), [versionSummary()]),
  version = ready(
    resourceKey("version", namespace, id, selectedVersion),
    versionDetail(id, namespace, selectedVersion),
  ),
  dependents = ready(resourceKey("dependents", namespace, id), [dependent()]),
}: {
  namespace?: string;
  id?: string;
  selectedVersion?: number;
  defaultVersion?: number;
  job?: Read<JobDetail>;
  versions?: Read<VersionSummary[]> | null;
  version?: Read<VersionDetail> | null;
  dependents?: Read<Dependent[]> | null;
} = {}): LoadedVersion {
  return {
    resource: resourceKey("version", namespace, id, selectedVersion),
    selection: {
      page: "version",
      namespace,
      id,
      version: selectedVersion,
    },
    reads: { job, versions, version, dependents },
  };
}

it("retains a same-resource Jobs snapshot through transient failures and clears it on resource changes", () => {
  const list = ready(resourceKey("jobs", "dev"), [
    jobSummary("catalog-api", "dev"),
  ]);
  const { result, rerender } = renderHook(({ data }) => useJobsSnapshot(data), {
    initialProps: { data: jobsData("dev", list) },
  });
  expect(result.current.data.reads.jobs).toBe(list);
  expect(result.current.stale).toBeNull();

  const current = jobsData(
    "dev",
    failed(resourceKey("jobs", "dev"), "Jobs unavailable."),
    failed(resourceKey("namespaces"), "Discovery unavailable."),
  );
  rerender({ data: current });
  expect(result.current.data.reads.jobs).toBe(list);
  expect(result.current.data.reads.namespaces).toBe(current.reads.namespaces);
  expect(result.current.stale).toBe(
    "Could not refresh jobs. The previous list is still shown. Jobs unavailable.",
  );

  const updated = ready(resourceKey("jobs", "dev"), [
    jobSummary("catalog-worker", "dev"),
  ]);
  rerender({ data: jobsData("dev", updated) });
  expect(result.current.data.reads.jobs).toBe(updated);
  expect(result.current.stale).toBeNull();

  rerender({
    data: jobsData(
      "dev",
      failed(resourceKey("jobs", "dev"), "Again unavailable."),
    ),
  });
  expect(result.current.data.reads.jobs).toBe(updated);
  expect(result.current.stale).toContain("Again unavailable.");

  const other = jobsData(
    "other",
    failed(resourceKey("jobs", "other"), "Other unavailable."),
  );
  rerender({ data: other });
  expect(result.current.data).toBe(other);
  expect(result.current.stale).toBeNull();

  const back = jobsData(
    "dev",
    failed(resourceKey("jobs", "dev"), "Still unavailable."),
  );
  rerender({ data: back });
  expect(result.current.data).toBe(back);
  expect(result.current.stale).toBeNull();
});

it("retains the same-resource Overview snapshot on transient job and version failures", () => {
  const initial = overviewData();
  const { result, rerender } = renderHook(
    ({ data }) => useOverviewSnapshot(data),
    { initialProps: { data: initial } },
  );
  expect(result.current.data).toBe(initial);
  expect(result.current.stale).toBeNull();

  const jobFailure = overviewData({
    job: failed(
      resourceKey("job", "dev", "catalog-api"),
      "Job refresh unavailable.",
    ),
    version: null,
    dependents: null,
  });
  rerender({ data: jobFailure });
  expect(result.current.data.reads.job).toBe(initial.reads.job);
  expect(result.current.data.reads.version).toBe(initial.reads.version);
  expect(result.current.data.reads.dependents).toBe(initial.reads.dependents);
  expect(result.current.stale).toBe(
    "Could not refresh job details. The previous details are still shown. Could not refresh job metadata. Job refresh unavailable.",
  );

  const currentDependents = ready(
    resourceKey("dependents", "dev", "catalog-api"),
    [dependent("worker", 1, 2)],
  );
  const versionFailure = overviewData({
    version: failed(
      resourceKey("version", "dev", "catalog-api", 2),
      "Version refresh unavailable.",
    ),
    dependents: currentDependents,
  });
  rerender({ data: versionFailure });
  expect(result.current.data.reads.job).toBe(versionFailure.reads.job);
  expect(result.current.data.reads.version).toBe(initial.reads.version);
  expect(result.current.data.reads.dependents).toBe(currentDependents);
  expect(result.current.stale).toBe(
    "Could not refresh job details. The previous details are still shown. Could not refresh default version v2. Version refresh unavailable.",
  );

  const freshDependents = ready(
    resourceKey("dependents", "dev", "catalog-api"),
    [],
  );
  const fresh = overviewData({
    version: ready(resourceKey("version", "dev", "catalog-api", 2), {
      ...versionDetail(),
      label: "fresh",
    }),
    dependents: freshDependents,
  });
  rerender({ data: fresh });
  expect(result.current.data).toBe(fresh);
  expect(result.current.stale).toBeNull();
});

it("keeps failed Overview dependents independent and discards snapshots on default-change and missing-state refreshes", () => {
  const initial = overviewData();
  const { result, rerender } = renderHook(
    ({ data }) => useOverviewSnapshot(data),
    { initialProps: { data: initial } },
  );

  const dependentsFailure = overviewData({
    dependents: failed(
      resourceKey("dependents", "dev", "catalog-api"),
      "References unavailable.",
    ),
  });
  rerender({ data: dependentsFailure });
  expect(result.current.data).toBe(dependentsFailure);
  expect(result.current.stale).toBeNull();

  const changedDefault = overviewData({
    defaultVersion: 3,
    job: ready(
      resourceKey("job", "dev", "catalog-api"),
      jobDetail("catalog-api", "dev", 3),
    ),
    version: failed(
      resourceKey("version", "dev", "catalog-api", 3),
      "Default version unavailable.",
    ),
    dependents: ready(resourceKey("dependents", "dev", "catalog-api"), []),
  });
  rerender({ data: changedDefault });
  expect(result.current.data).toBe(changedDefault);
  expect(result.current.stale).toBeNull();

  const fresh = overviewData();
  rerender({ data: fresh });
  const missingJob = overviewData({
    job: failed(
      resourceKey("job", "dev", "catalog-api"),
      "Job not found.",
      "job_not_found",
    ),
    version: null,
    dependents: null,
  });
  rerender({ data: missingJob });
  expect(result.current.data).toBe(missingJob);
  expect(result.current.stale).toBeNull();
  const jobFailure = overviewData({
    job: failed(resourceKey("job", "dev", "catalog-api"), "Job unavailable."),
    version: null,
    dependents: null,
  });
  rerender({ data: jobFailure });
  expect(result.current.data).toBe(jobFailure);
  expect(result.current.stale).toBeNull();

  rerender({ data: fresh });
  const missingVersion = overviewData({
    version: failed(
      resourceKey("version", "dev", "catalog-api", 2),
      "Version not found.",
      "version_not_found",
    ),
  });
  rerender({ data: missingVersion });
  expect(result.current.data).toBe(missingVersion);
  expect(result.current.stale).toBeNull();
  const versionFailure = overviewData({
    version: failed(
      resourceKey("version", "dev", "catalog-api", 2),
      "Version unavailable.",
    ),
  });
  rerender({ data: versionFailure });
  expect(result.current.data).toBe(versionFailure);
  expect(result.current.stale).toBeNull();
});

it("retains the same-resource Versions snapshot across transient job and version failures", () => {
  const initial = versionData();
  const { result, rerender } = renderHook(
    ({ data }) => useVersionSnapshot(data),
    { initialProps: { data: initial } },
  );
  expect(result.current.data).toBe(initial);
  expect(result.current.stale).toBeNull();
  expect(result.current.refreshFailure).toBeNull();

  const jobFailure = versionData({
    job: failed(
      resourceKey("job", "dev", "catalog-api"),
      "Job metadata unavailable.",
    ),
    versions: null,
    version: null,
    dependents: null,
  });
  rerender({ data: jobFailure });
  expect(result.current.data.reads.job).toBe(initial.reads.job);
  expect(result.current.data.reads.versions).toBe(initial.reads.versions);
  expect(result.current.data.reads.version).toBe(initial.reads.version);
  expect(result.current.data.reads.dependents).toBe(initial.reads.dependents);
  expect(result.current.stale).toBe(
    "Could not refresh the latest job details. The previous details are still shown. Could not refresh job metadata. Job metadata unavailable.",
  );
  expect(result.current.refreshFailure).toBe(
    "Could not refresh job metadata. Job metadata unavailable.",
  );

  const freshHistory = ready(resourceKey("versions", "dev", "catalog-api"), [
    versionSummary(2),
    versionSummary(3),
  ]);
  const freshDependents = ready(
    resourceKey("dependents", "dev", "catalog-api"),
    [],
  );
  const versionFailure = versionData({
    versions: freshHistory,
    version: failed(
      resourceKey("version", "dev", "catalog-api", 2),
      "Version unavailable.",
    ),
    dependents: freshDependents,
  });
  rerender({ data: versionFailure });
  expect(result.current.data.reads.job).toBe(versionFailure.reads.job);
  expect(result.current.data.reads.versions).toBe(freshHistory);
  expect(result.current.data.reads.version).toBe(initial.reads.version);
  expect(result.current.data.reads.dependents).toBe(freshDependents);
  expect(result.current.stale).toBe(
    "Could not refresh the latest job details. The previous details are still shown. Could not refresh version v2. Version unavailable.",
  );
  expect(result.current.refreshFailure).toBe(
    "Could not refresh version v2. Version unavailable.",
  );

  const fresh = versionData({
    version: ready(resourceKey("version", "dev", "catalog-api", 2), {
      ...versionDetail(),
      label: "fresh",
    }),
  });
  rerender({ data: fresh });
  expect(result.current.data).toBe(fresh);
  expect(result.current.stale).toBeNull();
  expect(result.current.refreshFailure).toBeNull();
});

it("keeps Versions secondary reads independent and clears snapshots on resource, default and missing-state changes", () => {
  const initial = versionData();
  const { result, rerender } = renderHook(
    ({ data }) => useVersionSnapshot(data),
    { initialProps: { data: initial } },
  );

  const historyFailure = versionData({
    versions: failed(
      resourceKey("versions", "dev", "catalog-api"),
      "History unavailable.",
    ),
  });
  rerender({ data: historyFailure });
  expect(result.current.data).toBe(historyFailure);
  expect(result.current.stale).toBeNull();

  rerender({ data: versionData() });
  const changedDefault = versionData({
    defaultVersion: 3,
    job: ready(
      resourceKey("job", "dev", "catalog-api"),
      jobDetail("catalog-api", "dev", 3),
    ),
    version: failed(
      resourceKey("version", "dev", "catalog-api", 2),
      "Version unavailable.",
    ),
  });
  rerender({ data: changedDefault });
  expect(result.current.data).toBe(changedDefault);
  expect(result.current.stale).toBeNull();
  expect(result.current.refreshFailure).toBeNull();

  rerender({ data: versionData() });
  const otherVersion = versionData({
    selectedVersion: 3,
    version: failed(
      resourceKey("version", "dev", "catalog-api", 3),
      "Version unavailable.",
    ),
  });
  rerender({ data: otherVersion });
  expect(result.current.data).toBe(otherVersion);
  expect(result.current.stale).toBeNull();
  const originalFailure = versionData({
    version: failed(
      resourceKey("version", "dev", "catalog-api", 2),
      "Still unavailable.",
    ),
  });
  rerender({ data: originalFailure });
  expect(result.current.data).toBe(originalFailure);
  expect(result.current.stale).toBeNull();

  rerender({ data: versionData() });
  const missingJob = versionData({
    job: failed(
      resourceKey("job", "dev", "catalog-api"),
      "Job not found.",
      "job_not_found",
    ),
    versions: null,
    version: null,
    dependents: null,
  });
  rerender({ data: missingJob });
  expect(result.current.data).toBe(missingJob);
  expect(result.current.stale).toBeNull();
  expect(result.current.refreshFailure).toBeNull();

  rerender({ data: versionData() });
  const missingVersion = versionData({
    version: failed(
      resourceKey("version", "dev", "catalog-api", 2),
      "Version not found.",
      "version_not_found",
    ),
  });
  rerender({ data: missingVersion });
  expect(result.current.data).toBe(missingVersion);
  expect(result.current.stale).toBeNull();
  expect(result.current.refreshFailure).toBeNull();
  const afterMissing = versionData({
    version: failed(
      resourceKey("version", "dev", "catalog-api", 2),
      "Version unavailable.",
    ),
  });
  rerender({ data: afterMissing });
  expect(result.current.data).toBe(afterMissing);
  expect(result.current.stale).toBeNull();
});
