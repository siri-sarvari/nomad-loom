import {
  getJob,
  getVersion,
  listDependents,
  listJobs,
  listNamespaces,
  listVersions,
} from "./api";
import { readResource, resourceKey } from "./reads";

type Target = { namespace: string; id: string };
type Exact = Target & { version: number };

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

export function readJobResource(
  { namespace, id }: Target,
  signal?: AbortSignal,
) {
  return readResource(resourceKey("job", namespace, id), signal, (nextSignal) =>
    getJob({ namespace, id }, nextSignal),
  );
}

export function readVersionsResource(
  { namespace, id }: Target,
  signal?: AbortSignal,
) {
  return readResource(
    resourceKey("versions", namespace, id),
    signal,
    (nextSignal) => listVersions({ namespace, id }, nextSignal),
  );
}

export function readVersionResource(
  { namespace, id, version }: Exact,
  signal?: AbortSignal,
) {
  return readResource(
    resourceKey("version", namespace, id, version),
    signal,
    (nextSignal) => getVersion({ namespace, id, version }, nextSignal),
  );
}

export function readDependentsResource(
  { namespace, id }: Target,
  signal?: AbortSignal,
) {
  return readResource(
    resourceKey("dependents", namespace, id),
    signal,
    (nextSignal) => listDependents({ namespace, id }, nextSignal),
  );
}
