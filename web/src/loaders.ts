import type {
  LoaderFunctionArgs,
  ShouldRevalidateFunctionArgs,
} from "react-router";
import {
  getJob,
  getVersion,
  listDependents,
  listJobs,
  listVersions,
} from "./api";
import { resourceKey, type Read } from "./reads";
import {
  invalidateDependentsResources,
  readDependentsResource,
  readJobResource,
  readJobsResource,
  readNamespacesResource,
  readVersionResource,
  readVersionsResource,
} from "./resources";
import { readRoute, type Route } from "./urls";

type JobsRoute = Extract<Route, { page: "jobs" }>;
type OverviewRoute = Extract<Route, { page: "overview" }>;
type VersionRoute = Extract<Route, { page: "version" }>;
type JobsSelection = Omit<JobsRoute, "q">;
type OverviewSelection = Omit<OverviewRoute, "q">;
type VersionSelection = Omit<VersionRoute, "q">;

export type JobSummary = Awaited<ReturnType<typeof listJobs>>[number];
export type VersionSummary = Awaited<ReturnType<typeof listVersions>>[number];
export type JobDetail = Awaited<ReturnType<typeof getJob>>;
export type VersionDetail = Awaited<ReturnType<typeof getVersion>>;
export type Dependent = Awaited<ReturnType<typeof listDependents>>[number];

// Loader data keeps metadata selection only; local search stays in the URL.
export type JobsLoaderData =
  | {
      resource: string;
      selection: JobsSelection;
      reads: {
        namespaces: Read<string[]>;
        jobs: Read<JobSummary[]>;
      };
    }
  | { resource: null; selection: null; reads: null };

export type OverviewLoaderData =
  | {
      resource: string;
      selection: OverviewSelection;
      reads: {
        job: Read<JobDetail>;
        versions: Read<VersionSummary[]> | null;
        version: Read<VersionDetail> | null;
        dependents: Read<Dependent[]> | null;
      };
    }
  | { resource: null; selection: null; reads: null };

export type VersionLoaderData =
  | {
      resource: string;
      selection: VersionSelection;
      reads: {
        job: Read<JobDetail>;
        versions: Read<VersionSummary[]> | null;
        version: Read<VersionDetail> | null;
        dependents: Read<Dependent[]> | null;
      };
    }
  | { resource: null; selection: null; reads: null };

function routeFrom(request: Request): Route | null {
  return readRoute(new URL(request.url));
}

function routeResource(route: JobsRoute): string;
function routeResource(route: OverviewRoute): string;
function routeResource(route: VersionRoute): string;
function routeResource(route: Route): string | null;
function routeResource(route: Route): string | null {
  switch (route.page) {
    case "jobs":
      return resourceKey("jobs", route.namespace);
    case "overview":
      return resourceKey("overview", route.namespace, route.id);
    case "version":
      return resourceKey("version", route.namespace, route.id, route.version);
    default:
      return null;
  }
}

export async function jobsLoader({
  request,
}: LoaderFunctionArgs): Promise<JobsLoaderData> {
  const route = routeFrom(request);
  if (!route || route.page !== "jobs")
    return { resource: null, selection: null, reads: null };
  invalidateDependentsResources();
  const signal = request.signal;
  const selection: JobsSelection = {
    page: "jobs",
    namespace: route.namespace,
  };
  const [namespaces, jobs] = await Promise.all([
    readNamespacesResource(signal),
    readJobsResource(route.namespace, signal),
  ]);
  return {
    resource: routeResource(route),
    selection,
    reads: { namespaces, jobs },
  };
}

export async function overviewLoader({
  request,
}: LoaderFunctionArgs): Promise<OverviewLoaderData> {
  const route = routeFrom(request);
  if (!route || route.page !== "overview")
    return { resource: null, selection: null, reads: null };
  const signal = request.signal;
  const target = { namespace: route.namespace, id: route.id };
  const selection: OverviewSelection = {
    page: "overview",
    namespace: target.namespace,
    id: target.id,
  };
  const job = await readJobResource(target, signal);
  let versions: Read<VersionSummary[]> | null = null;
  let version: Read<VersionDetail> | null = null;
  let dependents: Read<Dependent[]> | null = null;
  if (job.status === "ready") {
    const versionNumber = job.value.default_version;
    [versions, version, dependents] = await Promise.all([
      readVersionsResource(target, signal),
      readVersionResource({ ...target, version: versionNumber }, signal),
      readDependentsResource(target, signal, { fresh: true }),
    ]);
  }
  return {
    resource: routeResource(route),
    selection,
    reads: { job, versions, version, dependents },
  };
}

export async function versionLoader({
  request,
}: LoaderFunctionArgs): Promise<VersionLoaderData> {
  const route = routeFrom(request);
  if (!route || route.page !== "version")
    return { resource: null, selection: null, reads: null };
  const signal = request.signal;
  const target = { namespace: route.namespace, id: route.id };
  const selection: VersionSelection = {
    page: "version",
    namespace: target.namespace,
    id: target.id,
    version: route.version,
  };
  const job = await readJobResource(target, signal);
  let versions: Read<VersionSummary[]> | null = null;
  let version: Read<VersionDetail> | null = null;
  let dependents: Read<Dependent[]> | null = null;
  if (job.status === "ready") {
    [versions, version, dependents] = await Promise.all([
      readVersionsResource(target, signal),
      readVersionResource({ ...target, version: route.version }, signal),
      readDependentsResource(target, signal),
    ]);
  }
  return {
    resource: routeResource(route),
    selection,
    reads: { job, versions, version, dependents },
  };
}

export function shouldRevalidateMetadata({
  currentUrl,
  nextUrl,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs) {
  if (currentUrl.href === nextUrl.href) invalidateDependentsResources();
  const current = readRoute(currentUrl);
  const next = readRoute(nextUrl);
  const currentResource = current ? routeResource(current) : null;
  const nextResource = next ? routeResource(next) : null;
  if (currentResource !== nextResource) return true;
  if (
    currentResource !== null &&
    current &&
    next &&
    "q" in current &&
    "q" in next &&
    current.q !== next.q
  )
    return false;
  return defaultShouldRevalidate;
}
