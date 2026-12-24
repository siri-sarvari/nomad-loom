import {
  useState,
  type FocusEvent,
  type HTMLAttributes,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { Autocomplete, Stack, TextField, Typography } from "@mui/material";
import { validNamespace } from "../namespace";

export type NamespaceDiscovery =
  | { status: "loading" }
  | { status: "ready"; namespaces: string[] }
  | { status: "failed"; message: string };

type Props = {
  value: string;
  discovery: NamespaceDiscovery;
  onSelect: (namespace: string) => void;
  rootRef?: RefObject<HTMLDivElement | null>;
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
                  if (event.defaultPrevented) return;
                  if (event.key === "Escape") {
                    reset();
                  } else if (event.key === "Enter" && !validNamespace(input)) {
                    event.preventDefault();
                    setInvalid(true);
                  }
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
  rootRef,
}: Props) {
  const others = new Set<string>();
  if (discovery.status === "ready") {
    for (const namespace of discovery.namespaces) {
      if (namespace !== "default") others.add(namespace);
    }
  }
  const options = ["default", ...[...others].sort()];
  return (
    <Stack
      ref={rootRef}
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
    </Stack>
  );
}
