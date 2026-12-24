import { createTheme } from "@mui/material/styles";
export const theme = createTheme({
  cssVariables: { colorSchemeSelector: "class" },
  colorSchemes: {
    light: {
      palette: {
        primary: { main: "#2655b6" },
        secondary: { main: "#7b3fa0" },
        success: { main: "#1b6e20" },
        warning: { main: "#854d00" },
        info: { main: "#005f8f" },
        error: { main: "#b3261e" },
        background: { default: "#f6f8fb" },
        text: { primary: "#18243a", secondary: "#46566b", disabled: "#5f6b7d" },
        action: { disabled: "#5f6b7d", disabledBackground: "#b9c2ce" },
      },
    },
    dark: {
      palette: {
        primary: { main: "#9fc0ff" },
        secondary: { main: "#d7b3f5" },
        success: { main: "#86d993" },
        warning: { main: "#ffb74d" },
        info: { main: "#81d4fa" },
        error: { main: "#f2b8b5" },
        background: { default: "#101620", paper: "#192230" },
        text: { disabled: "#8d9bb0" },
        action: { disabled: "#8d9bb0", disabledBackground: "#445166" },
      },
    },
  },
  typography: {
    fontFamily: "system-ui, sans-serif",
    h1: { fontWeight: 650, fontSize: "1.75rem" },
    button: { textTransform: "none", fontWeight: 600 },
  },
  shape: { borderRadius: 8 },
  components: {
    MuiAlert: {
      styleOverrides: {
        root: ({ theme }) => ({
          [theme.breakpoints.down("sm")]: {
            flexWrap: "wrap",
          },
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
    MuiTableCell: {
      styleOverrides: {
        root: { overflowWrap: "normal", wordBreak: "normal" },
      },
    },
    MuiCssBaseline: {
      styleOverrides: {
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
