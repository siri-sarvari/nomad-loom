import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { validNamespace } from "../urls";

export type NamespaceDiscovery =
  | { status: "loading" }
  | { status: "ready"; namespaces: string[] }
  | { status: "failed"; message: string };

type Props = {
  value: string;
  discovery: NamespaceDiscovery;
  onSelect: (namespace: string) => void;
  onRetry: () => void;
};

function ManualNamespaceEntry({
  current,
  onSelect,
}: {
  current: string;
  onSelect: (namespace: string) => void;
}) {
  const [text, setText] = useState(current);
  const [invalid, setInvalid] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <Box
      component="form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!validNamespace(text)) {
          setInvalid(true);
          input.current?.focus();
          return;
        }
        onSelect(text);
      }}
      sx={{
        display: "flex",
        alignItems: "flex-start",
        gap: 1,
        width: { xs: "100%", sm: "auto" },
      }}
    >
      <TextField
        label="Enter namespace"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setInvalid(false);
        }}
        error={invalid}
        helperText={
          invalid ? "Use 1–128 letters, digits or hyphens." : undefined
        }
        inputRef={input}
        size="small"
        sx={{
          flexGrow: { xs: 1, sm: 0 },
          flexBasis: { xs: 0, sm: "auto" },
          minWidth: 0,
          width: { xs: "auto", sm: 240 },
        }}
        slotProps={{
          htmlInput: { autoComplete: "off", spellCheck: false },
        }}
      />
      <Button type="submit" variant="outlined" size="small">
        Open
      </Button>
    </Box>
  );
}

export function NamespaceSelector({
  value,
  discovery,
  onSelect,
  onRetry,
}: Props) {
  const root = useRef<HTMLDivElement>(null);
  const retrying = useRef(false);
  useEffect(() => {
    if (retrying.current && discovery.status !== "loading") {
      retrying.current = false;
      root.current?.focus();
    }
  }, [discovery.status]);
  const others = new Set<string>();
  if (discovery.status === "ready") {
    for (const namespace of discovery.namespaces) {
      if (namespace !== "default") others.add(namespace);
    }
  }
  if (value !== "default") others.add(value);
  const options = ["default", ...[...others].sort()];
  return (
    <Stack
      ref={root}
      tabIndex={-1}
      role="group"
      aria-label="Namespace selection"
      spacing={1}
    >
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1}
        useFlexGap
        sx={{ alignItems: { sm: "flex-start" }, flexWrap: "wrap" }}
      >
        <TextField
          select
          label="Namespace"
          value={value}
          onChange={(event) => onSelect(event.target.value)}
          size="small"
          sx={{ minWidth: { xs: "100%", sm: 200 } }}
          slotProps={{ select: { native: true } }}
        >
          {options.map((namespace) => (
            <option key={namespace} value={namespace}>
              {namespace}
            </option>
          ))}
        </TextField>
        <ManualNamespaceEntry key={value} current={value} onSelect={onSelect} />
      </Stack>
      {discovery.status === "loading" && (
        <Typography variant="body2" color="text.secondary" role="status">
          Loading namespaces…
        </Typography>
      )}
      {discovery.status === "failed" && (
        <Alert
          severity="warning"
          action={
            <Button
              color="inherit"
              size="small"
              onClick={() => {
                retrying.current = true;
                onRetry();
              }}
            >
              Retry namespaces
            </Button>
          }
        >
          Could not load namespaces. {discovery.message} Enter a namespace
          manually or retry.
        </Alert>
      )}
    </Stack>
  );
}
