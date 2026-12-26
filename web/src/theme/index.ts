import { createTheme, type CssVarsTheme } from "@mui/material/styles";
import { borderVars } from "./cssVariables";
import { fonts, themeTokens, type SchemeTokens } from "./tokens";

declare module "@mui/material/styles" {
  interface PaletteColor {
    strong?: string;
    subtle?: string;
  }

  interface SimplePaletteColorOptions {
    strong?: string;
    subtle?: string;
  }

  interface Palette {
    accent: PaletteColor;
    border: {
      default: string;
      strong: string;
      control: string;
    };
    surface: {
      raised: string;
    };
  }

  interface PaletteOptions {
    accent?: SimplePaletteColorOptions;
    border?: {
      default?: string;
      strong?: string;
      control?: string;
    };
    surface?: {
      raised?: string;
    };
  }
}

function schemePalette(tokens: SchemeTokens) {
  return {
    primary: tokens.primary,
    secondary: tokens.accent,
    accent: tokens.accent,
    background: tokens.background,
    surface: tokens.surface,
    border: tokens.border,
    text: tokens.text,
    divider: tokens.border.default,
    action: tokens.action,
    success: tokens.success,
    warning: tokens.warning,
    error: tokens.error,
    info: tokens.info,
  };
}

function alertColorStyles(color: "success" | "warning" | "error" | "info") {
  const name = color[0].toUpperCase() + color.slice(1);
  return {
    [`&.MuiAlert-standard.MuiAlert-color${name}`]: {
      backgroundColor: `var(--mui-palette-${color}-subtle)`,
      color: `var(--mui-palette-${color}-strong)`,
      "& .MuiAlert-icon": { color: `var(--mui-palette-${color}-strong)` },
    },
    [`&.MuiAlert-outlined.MuiAlert-color${name}`]: {
      color: `var(--mui-palette-${color}-strong)`,
      borderColor: `var(--mui-palette-${color}-main)`,
      "& .MuiAlert-icon": { color: `var(--mui-palette-${color}-main)` },
    },
    [`&.MuiAlert-filled.MuiAlert-color${name}`]: {
      backgroundColor: `var(--mui-palette-${color}-main)`,
      color: `var(--mui-palette-${color}-contrastText)`,
      "& .MuiAlert-icon": { color: `var(--mui-palette-${color}-contrastText)` },
    },
  };
}

const baseTheme = createTheme({
  cssVariables: { colorSchemeSelector: "class" },
  colorSchemes: {
    light: { palette: schemePalette(themeTokens.light) },
    dark: { palette: schemePalette(themeTokens.dark) },
  },
  typography: {
    fontFamily: fonts.sans,
    h1: { fontWeight: 650, fontSize: "1.75rem" },
    button: { textTransform: "none", fontWeight: 600 },
  },
  shape: { borderRadius: 8 },
  components: {
    MuiAccordion: {
      styleOverrides: {
        root: ({ theme }) => ({
          borderColor: borderVars.strong,
          borderRadius: theme.shape.borderRadius,
          "&::before": { display: "none" },
          "&:first-of-type": {
            borderTopLeftRadius: theme.shape.borderRadius,
            borderTopRightRadius: theme.shape.borderRadius,
          },
          "&:last-of-type": {
            borderBottomLeftRadius: theme.shape.borderRadius,
            borderBottomRightRadius: theme.shape.borderRadius,
          },
        }),
      },
    },
    MuiAlert: {
      styleOverrides: {
        root: ({ theme }) => ({
          [theme.breakpoints.down("sm")]: {
            flexWrap: "wrap",
          },
          ...alertColorStyles("success"),
          ...alertColorStyles("warning"),
          ...alertColorStyles("error"),
          ...alertColorStyles("info"),
        }),
        message: { overflowWrap: "anywhere" },
        action: ({ theme }) => ({
          flexShrink: 0,
          [theme.breakpoints.down("sm")]: {
            flexBasis: "100%",
            marginLeft: 0,
            marginRight: 0,
            padding: "4px 0 0 34px",
          },
        }),
      },
    },
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: { root: { minHeight: 40 } },
    },
    MuiIconButton: {
      styleOverrides: {
        root: {
          color: "var(--mui-palette-text-secondary)",
          padding: 4,
          cursor: "pointer",
          "&:hover": {
            color: "var(--mui-palette-text-primary)",
            backgroundColor: "var(--mui-palette-action-hover)",
          },
        },
      },
    },
    MuiLink: {
      styleOverrides: { root: { overflowWrap: "anywhere" } },
    },
    MuiTypography: {
      styleOverrides: { root: { overflowWrap: "anywhere" } },
    },
    MuiOutlinedInput: {
      styleOverrides: {
        notchedOutline: {
          borderColor: borderVars.control,
        },
        root: {
          "&.Mui-focused .MuiOutlinedInput-notchedOutline": {
            borderWidth: 2,
          },
          "&.Mui-error.Mui-focused .MuiOutlinedInput-notchedOutline": {
            borderColor: "var(--mui-palette-primary-main)",
          },
        },
      },
    },
    MuiPaper: {
      styleOverrides: {
        root: {
          "&.MuiPaper-outlined": {
            borderColor: borderVars.strong,
          },
        },
      },
    },
    MuiTableCell: {
      styleOverrides: {
        root: { overflowWrap: "normal", wordBreak: "normal" },
      },
    },
    MuiCssBaseline: {
      styleOverrides: {
        ":root": {
          "--loom-font-mono": fonts.mono,
        },
        ":focus-visible:not(.MuiInputBase-input), .Mui-focusVisible:not(.MuiInputBase-input)":
          {
            outline: "3px solid var(--mui-palette-primary-main) !important",
            outlineOffset: 3,
          },
        "h1[tabindex='-1']:focus-visible": { outline: "none !important" },
        "@media (prefers-reduced-motion: reduce)": {
          "*, *::before, *::after": {
            transitionDuration: "0s !important",
            animationDuration: "0s !important",
          },
        },
      },
    },
  },
});

export const theme = baseTheme as typeof baseTheme & CssVarsTheme;
