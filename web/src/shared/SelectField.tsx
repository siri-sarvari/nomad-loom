import { TextField } from "@mui/material";
import { controlGeometry } from "../theme/controls";

export type SelectOption = { value: string; label: string };

type Props = {
  /** Accessible name; the select has no visible label unless supplied by context. */
  label: string;
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  id?: string;
  minWidth?: number | string;
};

export function SelectField({
  label,
  value,
  options,
  onChange,
  disabled,
  id,
  minWidth = 120,
}: Props) {
  const { minHeight, select } = controlGeometry;
  return (
    <TextField
      select
      id={id}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      size="small"
      disabled={disabled}
      slotProps={{
        select: {
          native: true,
          inputProps: { "aria-label": label },
        },
      }}
      sx={{
        minWidth,
        "& .MuiSelect-select, & .MuiNativeSelect-select": {
          minHeight,
          boxSizing: "border-box",
          paddingTop: `${select.paddingBlock}px`,
          paddingBottom: `${select.paddingBlock}px`,
          paddingLeft: `${select.paddingInline}px`,
          paddingRight: `${select.paddingEnd}px`,
        },
      }}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </TextField>
  );
}
