import { useEffect, useRef, useState } from "react";
import type { Read } from "./reads";

export type ScopedRead<T> = {
  read: Read<T>;
  pending: boolean;
  retry: () => void;
};

type State<T> = {
  base: Read<T>;
  pending: boolean;
  result: Read<T> | null;
};

function failure<T>(resource: string, error: unknown): Read<T> {
  return {
    resource,
    status: "failed",
    message:
      error instanceof Error && error.message
        ? error.message
        : "Registry request failed.",
    error,
  };
}

// Keeps a retried resource local to its consumer so unrelated loader reads
// remain untouched and the route loader stays the source of shared metadata.
export function useScopedRead<T>(
  base: Read<T>,
  load: (signal?: AbortSignal) => Promise<Read<T>>,
): ScopedRead<T> {
  const [state, setState] = useState<State<T>>({
    base,
    pending: false,
    result: null,
  });
  const active =
    state.base === base ? state : { base, pending: false, result: null };
  const controllerRef = useRef<AbortController | null>(null);
  const attemptRef = useRef(0);

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
      attemptRef.current += 1;
    };
  }, [base]);

  const retry = () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const attempt = ++attemptRef.current;
    const requestedBase = base;
    setState({ base: requestedBase, pending: true, result: null });
    void load(controller.signal).then(
      (result) => {
        if (attemptRef.current !== attempt || controller.signal.aborted) return;
        controllerRef.current = null;
        setState((current) =>
          current.base === requestedBase
            ? { base: requestedBase, pending: false, result }
            : current,
        );
      },
      (error) => {
        if (attemptRef.current !== attempt || controller.signal.aborted) return;
        controllerRef.current = null;
        setState((current) =>
          current.base === requestedBase
            ? {
                base: requestedBase,
                pending: false,
                result: failure(requestedBase.resource, error),
              }
            : current,
        );
      },
    );
  };

  return {
    read: active.result ?? base,
    pending: active.pending,
    retry,
  };
}
