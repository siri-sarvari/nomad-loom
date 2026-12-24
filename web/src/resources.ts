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
  entries: Map<string, Read<Dependents>>;
  generation: number;
};

const dependentsSnapshots = new WeakMap<object, DependentsSnapshot>();

function activeFetch() {
  // Scope snapshots to the active transport implementation so isolated test
  // transports never share registry data.
  const candidate: unknown = Reflect.get(globalThis, "fetch");
  return typeof candidate === "function" ? candidate : null;
}

function dependentsCache() {
  const fetchKey = activeFetch();
  if (!fetchKey) return null;
  let snapshot = dependentsSnapshots.get(fetchKey);
  if (!snapshot) {
    snapshot = { entries: new Map(), generation: 0 };
    dependentsSnapshots.set(fetchKey, snapshot);
  }
  return snapshot;
}

export function invalidateDependentsResources() {
  const fetchKey = activeFetch();
  if (fetchKey) dependentsSnapshots.delete(fetchKey);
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
  const snapshot = dependentsCache();
  if (fresh && snapshot) {
    snapshot.entries.delete(key);
    snapshot.generation += 1;
  } else if (!signal?.aborted) {
    const cached = snapshot?.entries.get(key);
    if (cached) return Promise.resolve(cached);
  }
  const generation = snapshot?.generation;
  return readResource(key, signal, (nextSignal) =>
    listDependents({ namespace, id }, nextSignal),
  ).then((read) => {
    const current = dependentsCache();
    if (
      read.status === "ready" &&
      !signal?.aborted &&
      current &&
      current === snapshot &&
      current.generation === generation
    )
      current.entries.set(key, read);
    return read;
  });
}
