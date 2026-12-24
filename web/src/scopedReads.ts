import { useEffect, useRef, useState } from "react";
import { failedRead, type Read } from "./reads";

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

const resourceMismatch = () =>
  new Error("Registry read did not match the requested resource.");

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
        const settled =
          result.resource === requestedBase.resource
            ? result
            : failedRead<T>(requestedBase.resource, resourceMismatch());
        setState((current) =>
          current.base === requestedBase
            ? { base: requestedBase, pending: false, result: settled }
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
                result: failedRead<T>(requestedBase.resource, error),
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
