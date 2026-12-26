import { useEffect, useRef } from "react";
import { focusWithReveal } from "./viewport";

export function useRetryFocus(pending: boolean) {
  const region = useRef<HTMLDivElement>(null);
  const retrying = useRef(false);
  useEffect(() => {
    if (retrying.current && !pending) {
      retrying.current = false;
      focusWithReveal(region.current, { requireFullyVisible: false });
    }
  }, [pending]);
  return [
    region,
    () => {
      retrying.current = true;
    },
  ] as const;
}
