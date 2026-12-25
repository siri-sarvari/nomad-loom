import { useId } from "react";
import { Box } from "@mui/material";

type Props = {
  size?: number;
};

/**
 * The Warp & Weft mark: two indigo warp threads woven through two amber weft
 * threads. Masking creates the over-under gaps; mask white/black are luminance
 * values, not palette colors.
 */
export function BrandMark({ size = 32 }: Props) {
  const maskId = `brand-mark-weave-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <Box
      component="svg"
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 64 64"
      sx={{ width: size, height: size, flexShrink: 0, display: "block" }}
    >
      <defs>
        <mask
          id={maskId}
          maskUnits="userSpaceOnUse"
          x="0"
          y="0"
          width="64"
          height="64"
        >
          <rect width="64" height="64" fill="white" />
          <rect x="33" y="17.5" width="16" height="11" fill="black" />
          <rect x="15" y="35.5" width="16" height="11" fill="black" />
        </mask>
      </defs>
      <g
        fill="none"
        stroke="var(--mui-palette-accent-main)"
        strokeWidth="7"
        strokeLinecap="round"
      >
        <line x1="10" y1="23" x2="54" y2="23" />
        <line x1="10" y1="41" x2="54" y2="41" />
      </g>
      <g
        mask={`url(#${maskId})`}
        fill="none"
        stroke="var(--mui-palette-primary-main)"
        strokeWidth="7"
        strokeLinecap="round"
      >
        <line x1="23" y1="10" x2="23" y2="54" />
        <line x1="41" y1="10" x2="41" y2="54" />
      </g>
    </Box>
  );
}
