import { useEffect, useRef } from "react";

export function useRetryFocus(pending: boolean) {
  const region = useRef<HTMLDivElement>(null);
  const retrying = useRef(false);
  useEffect(() => {
    if (retrying.current && !pending) {
      retrying.current = false;
      region.current?.focus();
    }
  }, [pending]);
  return [
    region,
    () => {
      retrying.current = true;
    },
  ] as const;
}
