import type {
  LoaderFunctionArgs,
  ShouldRevalidateFunctionArgs,
} from "react-router";
import {
  getJob,
  getVersion,
  listJobs,
  listNamespaces,
  listVersions,
} from "./api";
import { readResource, resourceKey, type Read } from "./reads";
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
        version: Read<VersionDetail> | null;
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

export function readNamespacesResource(signal?: AbortSignal) {
  return readResource(resourceKey("namespaces"), signal, (nextSignal) =>
    listNamespaces(nextSignal),
  );
}

export function readJobsResource(namespace: string, signal?: AbortSignal) {
  return readResource(resourceKey("jobs", namespace), signal, (nextSignal) =>
    listJobs(namespace, nextSignal),
  );
}

export async function jobsLoader({
  request,
}: LoaderFunctionArgs): Promise<JobsLoaderData> {
  const route = routeFrom(request);
  if (!route || route.page !== "jobs")
    return { resource: null, selection: null, reads: null };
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
  const job = await readResource(
    resourceKey("job", target.namespace, target.id),
    signal,
    (nextSignal) => getJob(target, nextSignal),
  );
  let version: Read<VersionDetail> | null = null;
  if (job.status === "ready") {
    const versionNumber = job.value.default_version;
    version = await readResource(
      resourceKey("version", target.namespace, target.id, versionNumber),
      signal,
      (nextSignal) =>
        getVersion({ ...target, version: versionNumber }, nextSignal),
    );
  }
  return {
    resource: routeResource(route),
    selection,
    reads: { job, version },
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
  const job = await readResource(
    resourceKey("job", target.namespace, target.id),
    signal,
    (nextSignal) => getJob(target, nextSignal),
  );
  let versions: Read<VersionSummary[]> | null = null;
  let version: Read<VersionDetail> | null = null;
  if (job.status === "ready") {
    [versions, version] = await Promise.all([
      readResource(
        resourceKey("versions", target.namespace, target.id),
        signal,
        (nextSignal) => listVersions(target, nextSignal),
      ),
      readResource(
        resourceKey("version", target.namespace, target.id, route.version),
        signal,
        (nextSignal) =>
          getVersion({ ...target, version: route.version }, nextSignal),
      ),
    ]);
  }
  return {
    resource: routeResource(route),
    selection,
    reads: { job, versions, version },
  };
}

export function shouldRevalidateMetadata({
  currentUrl,
  nextUrl,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs) {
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
