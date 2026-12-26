import { useEffect, useRef } from "react";
import { focusWithoutScroll } from "./viewport";

export function useRetryFocus(pending: boolean) {
  const region = useRef<HTMLDivElement>(null);
  const retrying = useRef(false);
  useEffect(() => {
    if (retrying.current && !pending) {
      retrying.current = false;
      focusWithoutScroll(region.current);
    }
  }, [pending]);
  return [
    region,
    () => {
      retrying.current = true;
    },
  ] as const;
}
