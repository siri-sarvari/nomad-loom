import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
} from "@mui/material";

type Props = {
  open: boolean;
  title: string;
  children: ReactNode;
  action: string;
  pending?: boolean;
  confirmDisabled?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

export function ConfirmDialog({
  open,
  title,
  children,
  action,
  pending,
  confirmDisabled,
  onCancel,
  onConfirm,
}: Props) {
  const label = useId();
  const description = useId();
  const paper = useRef<HTMLDivElement | null>(null);
  const [paperNode, setPaperNode] = useState<HTMLDivElement | null>(null);
  const attachPaper = useCallback((node: HTMLDivElement | null) => {
    paper.current = node;
    if (node) setPaperNode(node);
  }, []);
  const actions = useRef<HTMLDivElement>(null);
  const anchor = useRef<{
    top: number;
    offset: number;
    maxHeight: number;
  } | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      anchor.current = null;
      return;
    }
    if (!paperNode) return;
    const paperElement = paper.current;
    const actionsElement = actions.current;
    if (!paperElement || !actionsElement) return;
    if (!anchor.current) {
      paperElement.style.transform = "";
      paperElement.style.maxHeight = "";
      const paperRect = paperElement.getBoundingClientRect();
      const actionsRect = actionsElement.getBoundingClientRect();
      if (actionsRect.height === 0) return;
      anchor.current = {
        top: actionsRect.top,
        offset: 0,
        maxHeight: Math.max(
          160,
          Math.min(window.innerHeight - 16, paperRect.bottom - 8),
        ),
      };
      paperElement.style.maxHeight = `min(${anchor.current.maxHeight}px, calc(100vh - 16px))`;
      return;
    }
    const actionsTop = actionsElement.getBoundingClientRect().top;
    const adjustment = anchor.current.top - actionsTop;
    if (Math.abs(adjustment) > 0.5) {
      const previousOffset = anchor.current.offset;
      let nextOffset = previousOffset + adjustment;
      const paperTop = paperElement.getBoundingClientRect().top;
      const nextTop = paperTop + (nextOffset - previousOffset);
      if (nextTop < 8) nextOffset += 8 - nextTop;
      anchor.current.offset = nextOffset;
      paperElement.style.transform = `translateY(${nextOffset}px)`;
    }
    paperElement.style.maxHeight = `min(${anchor.current.maxHeight}px, calc(100vh - 16px))`;
  });

  return (
    <Dialog
      open={open}
      aria-labelledby={label}
      aria-describedby={description}
      onClose={() => {
        if (!pending) onCancel();
      }}
      fullWidth
      maxWidth="sm"
      slotProps={{
        paper: {
          ref: attachPaper,
          sx: { m: 2, width: "calc(100% - 32px)" },
        },
      }}
    >
      <DialogTitle id={label}>{title}</DialogTitle>
      <DialogContent id={description}>{children}</DialogContent>
      <DialogActions ref={actions}>
        <Button autoFocus onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button
          variant="contained"
          loading={pending}
          disabled={pending || confirmDisabled}
          onClick={onConfirm}
        >
          {action}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
