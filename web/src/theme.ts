import { createTheme } from "@mui/material/styles";
export const theme = createTheme({
  cssVariables: { colorSchemeSelector: "class" },
  colorSchemes: {
    light: {
      palette: {
        primary: { main: "#2655b6" },
        background: { default: "#f6f8fb" },
        text: { primary: "#18243a", secondary: "#46566b" },
      },
    },
    dark: {
      palette: {
        primary: { main: "#9fc0ff" },
        background: { default: "#101620", paper: "#192230" },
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
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: { root: { minHeight: 40 } },
    },
    MuiCssBaseline: {
      styleOverrides: {
        body: { overflowWrap: "anywhere" },
        ":focus-visible, .Mui-focusVisible": {
          outline: "3px solid var(--mui-palette-primary-main) !important",
          outlineOffset: 3,
        },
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
