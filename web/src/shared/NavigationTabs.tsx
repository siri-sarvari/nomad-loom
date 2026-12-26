import type { ReactNode } from "react";
import { Box, Link, Stack } from "@mui/material";
import type { SxProps, Theme } from "@mui/material/styles";
import { Link as RouterLink } from "react-router";

function tabSx(current: boolean, disabled: boolean) {
  return {
    display: "inline-flex",
    alignItems: "center",
    minHeight: 40,
    px: 1.5,
    borderBottomStyle: "solid" as const,
    borderBottomWidth: 2,
    borderBottomColor: current ? "primary.main" : "transparent",
    borderRadius: 0,
    color: disabled
      ? "text.secondary"
      : current
        ? "primary.main"
        : "text.secondary",
    fontWeight: current ? 600 : 500,
    textDecoration: "none",
    cursor: disabled ? "default" : "pointer",
    opacity: disabled ? 0.65 : 1,
    "&:hover": disabled
      ? {
          color: "text.secondary",
          borderBottomColor: "transparent",
          backgroundColor: "transparent",
        }
      : {
          color: current ? "primary.main" : "text.primary",
          borderBottomColor: current ? "primary.main" : "divider",
          backgroundColor: "action.hover",
        },
  };
}

export function NavTabs({
  label,
  children,
  sx,
}: {
  label: string;
  children: ReactNode;
  sx?: SxProps<Theme>;
}) {
  return (
    <Stack
      component="nav"
      aria-label={label}
      direction="row"
      spacing={0.5}
      sx={{
        alignItems: "center",
        flexWrap: "wrap",
        borderBottom: 1,
        borderColor: "divider",
        ...sx,
      }}
    >
      {children}
    </Stack>
  );
}

export function NavTabLink({
  to,
  current = false,
  children,
}: {
  to: string;
  current?: boolean;
  children: ReactNode;
}) {
  return (
    <Link
      component={RouterLink}
      to={to}
      aria-current={current ? "page" : undefined}
      underline="none"
      sx={tabSx(current, false)}
    >
      {children}
    </Link>
  );
}

export function NavTabText({
  current = false,
  disabled = false,
  children,
}: {
  current?: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <Box
      component="span"
      aria-current={current ? "page" : undefined}
      aria-disabled={disabled || undefined}
      sx={tabSx(current, disabled)}
    >
      {children}
    </Box>
  );
}
