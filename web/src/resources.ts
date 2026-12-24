import {
  getJob,
  getVersion,
  listDependents,
  listJobs,
  listNamespaces,
  listVersions,
} from "./api";
import { readResource, resourceKey, type Read } from "./reads";

type Target = { namespace: string; id: string };
type Exact = Target & { version: number };
type Dependents = Awaited<ReturnType<typeof listDependents>>;

type DependentsSnapshot = {
  fetchKey: object;
  key: string;
  read: Read<Dependents>;
};

let activeDependentsSnapshot: DependentsSnapshot | null = null;
let dependentsGeneration = 0;

function activeFetch() {
  // Isolate snapshots to the active transport implementation.
  const candidate: unknown = Reflect.get(globalThis, "fetch");
  return typeof candidate === "function" ? candidate : null;
}

export function invalidateDependentsResources() {
  activeDependentsSnapshot = null;
  dependentsGeneration += 1;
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
  { fresh = false }: { fresh?: boolean } = {},
) {
  const key = resourceKey("dependents", namespace, id);
  const fetchKey = activeFetch();
  const reusable =
    !fresh &&
    !signal?.aborted &&
    fetchKey !== null &&
    activeDependentsSnapshot?.fetchKey === fetchKey &&
    activeDependentsSnapshot.key === key;
  if (reusable && activeDependentsSnapshot)
    return Promise.resolve(activeDependentsSnapshot.read);
  if (
    activeDependentsSnapshot &&
    (fresh ||
      activeDependentsSnapshot.fetchKey !== fetchKey ||
      activeDependentsSnapshot.key !== key)
  ) {
    activeDependentsSnapshot = null;
    dependentsGeneration += 1;
  }
  const requestGeneration = dependentsGeneration;
  return readResource(key, signal, (nextSignal) =>
    listDependents({ namespace, id }, nextSignal),
  ).then((read) => {
    if (
      read.status === "ready" &&
      !signal?.aborted &&
      fetchKey &&
      activeFetch() === fetchKey &&
      dependentsGeneration === requestGeneration
    )
      activeDependentsSnapshot = { fetchKey, key, read };
    return read;
  });
}
