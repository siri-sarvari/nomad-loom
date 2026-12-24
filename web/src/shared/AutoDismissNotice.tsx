import { useEffect, useRef, type ReactNode } from "react";
import { Alert } from "@mui/material";

type Props = {
  children: ReactNode;
  onClose: () => void;
  timeout?: number;
};

export function AutoDismissNotice({
  children,
  onClose,
  timeout = 5000,
}: Props) {
  const remaining = useRef(timeout);
  const started = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hovered = useRef(false);
  const focused = useRef(false);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    started.current = Date.now();
    timer.current = setTimeout(() => {
      timer.current = null;
      onCloseRef.current();
    }, remaining.current);
    return () => {
      if (timer.current !== null) {
        clearTimeout(timer.current);
        timer.current = null;
      }
    };
  }, []);

  function pauseTimer() {
    if (timer.current === null) return;
    clearTimeout(timer.current);
    timer.current = null;
    if (started.current !== null) {
      remaining.current = Math.max(
        0,
        remaining.current - (Date.now() - started.current),
      );
    }
    started.current = null;
  }

  function resumeTimer() {
    if (timer.current !== null) return;
    started.current = Date.now();
    timer.current = setTimeout(() => {
      timer.current = null;
      onCloseRef.current();
    }, remaining.current);
  }

  function syncTimer() {
    if (hovered.current || focused.current) pauseTimer();
    else resumeTimer();
  }

  return (
    <Alert
      severity="success"
      role="status"
      variant="outlined"
      onClose={onClose}
      onMouseEnter={() => {
        hovered.current = true;
        syncTimer();
      }}
      onMouseLeave={() => {
        hovered.current = false;
        syncTimer();
      }}
      onFocusCapture={() => {
        focused.current = true;
        syncTimer();
      }}
      onBlurCapture={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        )
          return;
        focused.current = false;
        syncTimer();
      }}
      sx={{ alignItems: "center", mb: 2.5 }}
    >
      {children}
    </Alert>
  );
}
