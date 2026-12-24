import { listJobs, listNamespaces } from "./api";
import { readResource, resourceKey } from "./reads";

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
