import { describe, expect, it } from "vitest";
import { theme } from "./index";
import {
  themeTokens,
  type SemanticColorTokens,
  type SchemeTokens,
} from "./tokens";

type Rgb = [number, number, number];

function toRgb(hex: string): Rgb {
  const value = hex.replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(value)) {
    throw new Error(`Expected a six-digit hex color, received ${hex}`);
  }
  return [0, 2, 4].map(
    (index) => parseInt(value.slice(index, index + 2), 16) / 255,
  ) as Rgb;
}

function luminance(hex: string) {
  const [red, green, blue] = toRgb(hex).map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(foreground: string, background: string) {
  const [lighter, darker] = [luminance(foreground), luminance(background)].sort(
    (a, b) => b - a,
  );
  return (lighter + 0.05) / (darker + 0.05);
}

function expectContrast(
  label: string,
  foreground: string,
  background: string,
  minimum = 4.5,
) {
  expect(
    contrast(foreground, background),
    `${label}: ${foreground} on ${background}`,
  ).toBeGreaterThanOrEqual(minimum);
}

const schemes = [
  ["light", themeTokens.light],
  ["dark", themeTokens.dark],
] as const satisfies readonly [string, SchemeTokens][];

describe.each(schemes)("%s theme tokens", (_name, tokens) => {
  const semanticEntries = Object.entries({
    success: tokens.success,
    warning: tokens.warning,
    error: tokens.error,
    info: tokens.info,
  }) satisfies [string, SemanticColorTokens][];

  it("define every semantic role", () => {
    for (const [role, color] of semanticEntries) {
      expect(color.main, `${role}.main`).toMatch(/^#[0-9A-F]{6}$/);
      expect(color.strong, `${role}.strong`).toMatch(/^#[0-9A-F]{6}$/);
      expect(color.subtle, `${role}.subtle`).toMatch(/^#[0-9A-F]{6}$/);
      expect(color.contrastText, `${role}.contrastText`).toMatch(
        /^#[0-9A-F]{6}$/,
      );
    }
    expect(tokens.accent.strong).toMatch(/^#[0-9A-F]{6}$/);
    expect(tokens.accent.subtle).toMatch(/^#[0-9A-F]{6}$/);
    expect(tokens.primary.subtle).toMatch(/^#[0-9A-F]{6}$/);
    expect(tokens.surface.raised).toMatch(/^#[0-9A-F]{6}$/);
    expect(tokens.border.default).toMatch(/^#[0-9A-F]{6}$/);
    expect(tokens.border.strong).toMatch(/^#[0-9A-F]{6}$/);
    expect(tokens.border.control).toMatch(/^#[0-9A-F]{6}$/);
  });

  it("meets AA contrast for body, secondary and disabled text on app surfaces", () => {
    for (const surface of [
      tokens.background.default,
      tokens.background.paper,
    ]) {
      expectContrast("text.primary", tokens.text.primary, surface);
      expectContrast("text.secondary", tokens.text.secondary, surface);
      expectContrast("text.disabled", tokens.text.disabled, surface);
    }
  });

  it("meets AA contrast for primary actions and links", () => {
    for (const surface of [
      tokens.background.default,
      tokens.background.paper,
    ]) {
      expectContrast("primary.main on surface", tokens.primary.main, surface);
    }
    expectContrast(
      "primary.contrastText on primary.main",
      tokens.primary.contrastText,
      tokens.primary.main,
    );
    expectContrast(
      "primary.contrastText on primary.dark",
      tokens.primary.contrastText,
      tokens.primary.dark,
    );
    expectContrast(
      "primary.main on primary.subtle",
      tokens.primary.main,
      tokens.primary.subtle,
    );
  });

  it("meets AA contrast for control and container borders", () => {
    for (const surface of [
      tokens.background.default,
      tokens.background.paper,
    ]) {
      expectContrast("border.control", tokens.border.control, surface, 3);
      expectContrast("border.strong", tokens.border.strong, surface, 3);
    }
  });

  it("keeps hover and selection states distinct from paper", () => {
    expect(tokens.action.hover).toBe(tokens.surface.raised);
    expectContrast(
      "action.selected against paper",
      tokens.action.selected,
      tokens.background.paper,
      1.2,
    );
    expectContrast(
      "primary.main on action.selected",
      tokens.primary.main,
      tokens.action.selected,
    );
    expectContrast(
      "text.primary on action.selected",
      tokens.text.primary,
      tokens.action.selected,
    );
    expectContrast(
      "text.secondary on action.selected",
      tokens.text.secondary,
      tokens.action.selected,
    );
  });

  it("meets AA contrast for the amber thread accent", () => {
    for (const surface of [
      tokens.background.default,
      tokens.background.paper,
      tokens.accent.subtle,
    ]) {
      expectContrast("accent.strong on surface", tokens.accent.strong, surface);
    }
    expectContrast(
      "accent.strong on accent.subtle",
      tokens.accent.strong,
      tokens.accent.subtle,
    );
    expectContrast(
      "accent.contrastText on accent.main",
      tokens.accent.contrastText,
      tokens.accent.main,
    );
    for (const surface of [
      tokens.background.default,
      tokens.background.paper,
    ]) {
      expectContrast("accent.main graphic", tokens.accent.main, surface, 3);
    }
  });

  it("meets AA contrast for semantic colors on surfaces and alerts", () => {
    for (const [role, color] of semanticEntries) {
      for (const surface of [
        tokens.background.default,
        tokens.background.paper,
      ]) {
        expectContrast(`${role}.main on surface`, color.main, surface);
      }
      expectContrast(
        `${role}.contrastText on ${role}.main`,
        color.contrastText,
        color.main,
      );
      expectContrast(
        `${role}.strong on ${role}.subtle`,
        color.strong,
        color.subtle,
      );
    }
  });
});

describe("MUI theme", () => {
  it.each([
    ["light", themeTokens.light],
    ["dark", themeTokens.dark],
  ] as const)("maps %s tokens into the MUI color scheme", (name, tokens) => {
    const scheme = theme.colorSchemes?.[name];
    expect(scheme).toBeDefined();
    const palette = scheme?.palette;
    expect(palette?.primary.main).toBe(tokens.primary.main);
    expect(palette?.primary.contrastText).toBe(tokens.primary.contrastText);
    expect(palette?.secondary.main).toBe(tokens.accent.main);
    expect(palette?.accent.main).toBe(tokens.accent.main);
    expect(palette?.accent.strong).toBe(tokens.accent.strong);
    expect(palette?.accent.subtle).toBe(tokens.accent.subtle);
    expect(palette?.background.default).toBe(tokens.background.default);
    expect(palette?.background.paper).toBe(tokens.background.paper);
    expect(palette?.surface.raised).toBe(tokens.surface.raised);
    expect(palette?.border.default).toBe(tokens.border.default);
    expect(palette?.border.strong).toBe(tokens.border.strong);
    expect(palette?.border.control).toBe(tokens.border.control);
    expect(palette?.text.primary).toBe(tokens.text.primary);
    expect(palette?.text.secondary).toBe(tokens.text.secondary);
    expect(palette?.text.disabled).toBe(tokens.text.disabled);
    expect(palette?.divider).toBe(tokens.border.default);
    expect(palette?.success.main).toBe(tokens.success.main);
    expect(palette?.success.subtle).toBe(tokens.success.subtle);
    expect(palette?.success.strong).toBe(tokens.success.strong);
    expect(palette?.warning.main).toBe(tokens.warning.main);
    expect(palette?.warning.subtle).toBe(tokens.warning.subtle);
    expect(palette?.error.main).toBe(tokens.error.main);
    expect(palette?.error.strong).toBe(tokens.error.strong);
    expect(palette?.info.main).toBe(tokens.info.main);
  });

  it("exposes token-backed CSS variables for schemes and the mono font", () => {
    const accent = theme.vars?.palette.accent;
    expect(accent?.main).toContain("var(--mui-palette-accent-main");
    expect(accent?.strong).toContain("var(--mui-palette-accent-strong");
    expect(theme.vars?.palette.success.subtle).toContain(
      "var(--mui-palette-success-subtle",
    );
    expect(theme.vars?.palette.border.control).toContain(
      "var(--mui-palette-border-control",
    );
    expect(theme.vars?.palette.border.strong).toContain(
      "var(--mui-palette-border-strong",
    );
    expect(theme.vars?.palette.surface.raised).toContain(
      "var(--mui-palette-surface-raised",
    );
    const baseline = JSON.stringify(theme.components?.MuiCssBaseline);
    expect(baseline).toContain("--loom-font-mono");
  });
});
