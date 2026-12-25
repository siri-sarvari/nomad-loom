# ADR-0020 — Establish visual identity and design tokens

## Status

Accepted.

## Context

The browser interface needs one coherent identity across light and dark
appearance, including a recognizable mark and favicon. [ADR-0018](0018-interface-components.md)
made the Material UI theme the styling authority, but colors were raw values
inside one theme file, the header logo was an inline path and the application
had no favicon. Unexplained literals or feature-specific styling would make a
palette or brand change spread across components and risk contrast drift.

The product specification asks for neutral surfaces, subtle dividers, a
primary action color and status colors accompanied by text. Fonts remain the
system UI and monospace stacks; adopting webfonts is outside this decision.

## Decision

Adopt the Warp & Thread palette and the Warp & Weft mark described in the
[visual identity guide](../visual-identity.md).

- Keep named light and dark palette tokens in `web/src/theme/tokens.ts` and
  build Material UI color schemes and CSS variables from them in
  `web/src/theme/index.ts`.
- Use primary indigo for actions, links, focus and selection; use the amber
  accent for the brand mark, active/in-flight emphasis and graphics, with a
  darker strong shade for text. Expose the accent as `palette.accent` and
  mirror it in MUI's `secondary` palette; retire the unused purple secondary.
- Keep semantic success, warning, error and info roles explicit in both
  schemes, including `strong` text and `subtle` alert-fill tokens. Override
  Material UI's default alert tints so notices use those tokens without
  losing contrast.
- Put the mark in one shared `BrandMark` component and use the same mark on
  a midnight tile as the SVG favicon. Serve browser assets through Vite's
  `/ui/assets/` output because the embedded server and bundle verifier only
  serve that prefix.
- Keep the existing system fonts, but expose the monospace stack as a shared
  CSS variable for the editor.
- Enforce the boundary with token/contrast tests, a lint restriction against
  literal colors outside the theme module and light/dark browser checks.
  Keep logo and wordmark usage rules in the visual identity guide.

## Alternatives considered

Keeping the previous blue/slate theme and inline logo would avoid this
change, but leaves brand assets unmanaged, no favicon and no shared test for
contrast. A separate CSS framework or feature-level color values would
duplicate the theme and complicate scheme switching, especially for the
editor. Self-hosted display and text webfonts could strengthen typography
but add assets, licensing and loading concerns without resolving the core
identity problem; the system stacks remain sufficient for now.

## Consequences

Palette changes concentrate in the token module and theme builder rather
than feature components. The new lint rule and contrast tests catch drift,
and CSS variables keep the shared editor aligned with the active scheme.
Browser assets must go through Vite so embedded builds and bundle
verification continue to work. Accent and error text need their strong
shades rather than the main graphic color; disabled colors are muted by
design. Future features must consume theme tokens rather than literals.
Adding webfonts or another brand surface requires revisiting this decision.

## Conditions for reconsideration

Revisit typography or asset packaging if self-hosted fonts or additional
brand surfaces become necessary. Revisit the palette tokens or mark if
brand usage, accessibility requirements or the product's visual direction
change.

## References

[Interface components](0018-interface-components.md),
[embedded interface](0017-embedded-interface.md),
[frontend architecture](../frontend.md#components-and-styling),
[visual identity](../visual-identity.md) and
[web interface](../../product/web-interface.md#interaction-across-screens)
