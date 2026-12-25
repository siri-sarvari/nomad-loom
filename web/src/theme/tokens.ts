export type SchemeName = "light" | "dark";

export type SemanticColorTokens = {
  main: string;
  strong: string;
  subtle: string;
  contrastText: string;
};

export type PrimaryColorTokens = {
  main: string;
  light: string;
  dark: string;
  subtle: string;
  contrastText: string;
};

export type AccentColorTokens = SemanticColorTokens;

export type SchemeTokens = {
  primary: PrimaryColorTokens;
  accent: AccentColorTokens;
  background: {
    default: string;
    paper: string;
  };
  surface: {
    raised: string;
  };
  border: {
    default: string;
    strong: string;
    control: string;
  };
  text: {
    primary: string;
    secondary: string;
    disabled: string;
  };
  action: {
    hover: string;
    selected: string;
    disabled: string;
    disabledBackground: string;
  };
  success: SemanticColorTokens;
  warning: SemanticColorTokens;
  error: SemanticColorTokens;
  info: SemanticColorTokens;
};

export const fonts = {
  sans: "system-ui, sans-serif",
  mono: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
} as const;

const lightSurface: SchemeTokens["surface"] = { raised: "#F1F5F9" };
const darkSurface: SchemeTokens["surface"] = { raised: "#334155" };

export const themeTokens = {
  fonts,
  light: {
    primary: {
      main: "#3B5BDB",
      light: "#5C7CFA",
      dark: "#364FC7",
      subtle: "#EDF2FF",
      contrastText: "#FFFFFF",
    },
    accent: {
      main: "#D97706",
      strong: "#B45309",
      subtle: "#FEF3C7",
      contrastText: "#0F172A",
    },
    background: {
      default: "#F8FAFC",
      paper: "#FFFFFF",
    },
    surface: lightSurface,
    border: {
      default: "#CBD5E1",
      strong: "#7C8BA1",
      control: "#64748B",
    },
    text: {
      primary: "#0F172A",
      secondary: "#475569",
      disabled: "#64748B",
    },
    action: {
      hover: lightSurface.raised,
      selected: "#DDE7FF",
      disabled: "#64748B",
      disabledBackground: "#E2E8F0",
    },
    success: {
      main: "#15803D",
      strong: "#15803D",
      subtle: "#DCFCE7",
      contrastText: "#FFFFFF",
    },
    warning: {
      main: "#B45309",
      strong: "#B45309",
      subtle: "#FEF3C7",
      contrastText: "#FFFFFF",
    },
    error: {
      main: "#DC2626",
      strong: "#B91C1C",
      subtle: "#FEE2E2",
      contrastText: "#FFFFFF",
    },
    info: {
      main: "#1D4ED8",
      strong: "#1D4ED8",
      subtle: "#DBEAFE",
      contrastText: "#FFFFFF",
    },
  },
  dark: {
    primary: {
      main: "#AABDFF",
      light: "#C0D0FF",
      dark: "#8EA4F5",
      subtle: "#1E2A4A",
      contrastText: "#0F172A",
    },
    accent: {
      main: "#FBBF24",
      strong: "#FCD34D",
      subtle: "#3A2A0A",
      contrastText: "#0F172A",
    },
    background: {
      default: "#0F172A",
      paper: "#1E293B",
    },
    surface: darkSurface,
    border: {
      default: "#475569",
      strong: "#64748B",
      control: "#7C8BA1",
    },
    text: {
      primary: "#F8FAFC",
      secondary: "#CBD5E1",
      disabled: "#94A3B8",
    },
    action: {
      hover: darkSurface.raised,
      selected: "#3D4C78",
      disabled: "#94A3B8",
      disabledBackground: "#334155",
    },
    success: {
      main: "#4ADE80",
      strong: "#4ADE80",
      subtle: "#052E16",
      contrastText: "#0F172A",
    },
    warning: {
      main: "#FBBF24",
      strong: "#FBBF24",
      subtle: "#422006",
      contrastText: "#0F172A",
    },
    error: {
      main: "#F87171",
      strong: "#F87171",
      subtle: "#450A0A",
      contrastText: "#0F172A",
    },
    info: {
      main: "#60A5FA",
      strong: "#60A5FA",
      subtle: "#172554",
      contrastText: "#0F172A",
    },
  },
} as const satisfies {
  fonts: { sans: string; mono: string };
  light: SchemeTokens;
  dark: SchemeTokens;
};

export type ThemeTokens = typeof themeTokens;
