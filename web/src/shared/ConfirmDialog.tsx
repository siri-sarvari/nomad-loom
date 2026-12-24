import { useId, type ReactNode } from "react";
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
      slotProps={{ paper: { sx: { m: 2, width: "calc(100% - 32px)" } } }}
    >
      <DialogTitle id={label}>{title}</DialogTitle>
      <DialogContent id={description}>{children}</DialogContent>
      <DialogActions>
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
