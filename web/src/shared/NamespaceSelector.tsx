import {
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type HTMLAttributes,
  type KeyboardEvent,
} from "react";
import {
  Alert,
  Autocomplete,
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

function NamespaceCombobox({
  value,
  options,
  onSelect,
}: {
  value: string;
  options: string[];
  onSelect: (namespace: string) => void;
}) {
  const [input, setInput] = useState(value);
  const [invalid, setInvalid] = useState(false);
  const reset = () => {
    setInput(value);
    setInvalid(false);
  };
  return (
    <Autocomplete
      freeSolo
      disableClearable
      forcePopupIcon
      autoHighlight={false}
      openOnFocus
      openText="Show namespaces"
      closeText="Close namespaces"
      options={options}
      value={value}
      inputValue={input}
      getOptionLabel={(option) => option}
      filterOptions={(available, state) => {
        const query = state.inputValue.toLowerCase();
        return available.filter((option) =>
          option.toLowerCase().includes(query),
        );
      }}
      onChange={(_, next) => {
        if (typeof next !== "string") return;
        if (!validNamespace(next)) {
          setInvalid(true);
          return;
        }
        setInvalid(false);
        setInput(next);
        if (next !== value) onSelect(next);
      }}
      onInputChange={(_, next) => {
        setInput(next);
        setInvalid(false);
      }}
      onClose={(_, reason) => {
        if (reason === "escape" || reason === "blur") reset();
      }}
      renderInput={(params) => {
        const htmlInput = params.slotProps?.htmlInput as
          HTMLAttributes<HTMLInputElement> | undefined;
        return (
          <TextField
            {...params}
            label="Namespace"
            size="small"
            error={invalid}
            helperText={
              invalid ? "Use 1–128 letters, digits or hyphens." : undefined
            }
            slotProps={{
              ...params.slotProps,
              htmlInput: {
                ...htmlInput,
                onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
                  htmlInput?.onKeyDown?.(event);
                  if (event.key === "Escape" && !event.defaultPrevented)
                    reset();
                },
                onBlur: (event: FocusEvent<HTMLInputElement>) => {
                  htmlInput?.onBlur?.(event);
                  reset();
                },
              },
            }}
          />
        );
      }}
      sx={{ width: { xs: "100%", sm: 280 } }}
    />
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
      <NamespaceCombobox
        key={value}
        value={value}
        options={options}
        onSelect={onSelect}
      />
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
