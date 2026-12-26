import { MenuItem, TextField } from "@mui/material";
import type { SxProps, Theme } from "@mui/material/styles";
import { controlGeometry } from "../theme/controls";

export type SelectOption = {
  value: string;
  label: string;
  disabled?: boolean;
};

type Props = {
  /** Accessible name; rendered as a visible label only when showLabel is set. */
  label: string;
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  error?: boolean;
  id?: string;
  minWidth?: number | string;
  native?: boolean;
  showLabel?: boolean;
  sx?: SxProps<Theme>;
};

export function SelectField({
  label,
  value,
  options,
  onChange,
  disabled,
  error,
  id,
  minWidth = 120,
  native = true,
  showLabel = false,
  sx,
}: Props) {
  const { minHeight, select } = controlGeometry;
  return (
    <TextField
      select
      id={id}
      label={showLabel ? label : undefined}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      size="small"
      disabled={disabled}
      error={error}
      slotProps={{
        select: native
          ? {
              native: true,
              inputProps: { "aria-label": label },
            }
          : {
              displayEmpty: true,
              inputProps: { "aria-label": label },
              renderValue: (selected: unknown) => {
                const value = String(selected);
                return (
                  options.find((option) => option.value === value)?.label ??
                  value
                );
              },
            },
      }}
      sx={[
        {
          minWidth,
          "& .MuiSelect-select, & .MuiNativeSelect-select": {
            minHeight,
            boxSizing: "border-box",
            paddingTop: `${select.paddingBlock}px`,
            paddingBottom: `${select.paddingBlock}px`,
            paddingLeft: `${select.paddingInline}px`,
            paddingRight: `${select.paddingEnd}px`,
          },
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      {options.map((option) =>
        native ? (
          <option
            key={option.value}
            value={option.value}
            disabled={option.disabled}
          >
            {option.label}
          </option>
        ) : (
          <MenuItem
            key={option.value}
            value={option.value}
            disabled={option.disabled}
          >
            {option.label}
          </MenuItem>
        ),
      )}
    </TextField>
  );
}
