# Visual identity

Nomad Loom's visual identity keeps the browser interface calm, precise and
legible in light and dark appearance. The palette, typography and brand
assets are implemented by the shared theme. See
[frontend architecture](frontend.md#components-and-styling) for component
ownership and [ADR-0020](decisions/0020-visual-identity-and-design-tokens.md)
for the decision and its trade-offs.

## Mark and wordmark

The **Warp & Weft** mark shows two indigo warp threads woven through two
amber weft threads in an over-under pattern: separate threads tracked in one
fabric. Use the original mark from
[`BrandMark`](../../web/src/shared/BrandMark.tsx). The header pairs it with
the "Nomad Loom" wordmark, with "Loom" in the primary color, and the symbol
is decorative next to the accessible product name.

The favicon is the same mark on the midnight tile in
[`favicon.svg`](../../web/src/assets/brand/favicon.svg). Do not replace it
with a different glyph or export a separate favicon design.

Logo usage:

- Keep clear space around the mark of at least one quarter of its width.
- Use the provided light, dark and monochrome treatments; do not recolor
  the mark outside the palette, stretch it, rotate it, add effects or place
  it on low-contrast backgrounds.
- Use the full wordmark "Nomad Loom"; do not abbreviate it to "NL" or alter
  its capitalization. In prose and code contexts follow
  [naming conventions](naming-conventions.md).
- Do not use HashiCorp or Nomad logos, or imply endorsement or affiliation.
  Nomad is a trademark of HashiCorp; Nomad Loom is independent and not
  affiliated with or endorsed by HashiCorp.

The unmodified Nomad Loom name, wordmark and mark identify the project. You
may use them to refer to Nomad Loom or link to the project. Do not suggest
endorsement, alter the marks or present modified versions as official.
The [license](../../LICENSE) covers the source code; this brand usage note
describes the marks separately.

## Tagline

The official tagline is **"A versioned job registry for Nomad operators"**.
Use the exact wording and sentence case. It is a secondary descriptor for
surfaces that need brief product context, such as the GitHub social preview.
Keep the wordmark as the primary element and set the tagline smaller in
`text.secondary` with sufficient contrast. Do not add it to the primary
README banner, avatar, favicon or application header.

## Palette

[`tokens.ts`](../../web/src/theme/tokens.ts) is the implementation source of
truth for both schemes; [`theme/index.ts`](../../web/src/theme/index.ts)
maps those tokens into Material UI color schemes and CSS variables.

### Surfaces and text

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `background.default` | `#F8FAFC` | `#0F172A` | App background |
| `background.paper` | `#FFFFFF` | `#1E293B` | Cards, controls, header |
| `surface.raised` | `#F1F5F9` | `#334155` | Raised neutral fill |
| `border.default` (also `palette.divider`) | `#CBD5E1` | `#475569` | Subtle dividers and separators |
| `border.strong` | `#7C8BA1` | `#64748B` | Card and section boundaries |
| `border.control` | `#64748B` | `#7C8BA1` | Inputs, selects and outlined controls |
| `text.primary` | `#0F172A` | `#F8FAFC` | Primary text |
| `text.secondary` | `#475569` | `#CBD5E1` | Secondary text |
| `text.disabled` | `#64748B` | `#94A3B8` | Disabled controls |
| `action.hover` (from `surface.raised`) | `#F1F5F9` | `#334155` | Hover fill |
| `action.selected` | `#DDE7FF` | `#3D4C78` | Selected fill and text selection |

### Primary, accent and status

| Role | Light | Dark | Use |
| --- | --- | --- | --- |
| `primary.main` | `#3B5BDB` | `#AABDFF` | Actions, links, focus, selection |
| `primary.subtle` | `#EDF2FF` | `#1E2A4A` | Selected and soft highlight |
| `accent.main` | `#D97706` | `#FBBF24` | Brand mark, active/in-flight highlight, graphics |
| `accent.strong` | `#B45309` | `#FCD34D` | Accent text and emphasis |
| `accent.subtle` | `#FEF3C7` | `#3A2A0A` | Soft accent fill |
| `success.main` / `strong` | `#15803D` | `#4ADE80` | Success |
| `success.subtle` | `#DCFCE7` | `#052E16` | Success notice fill |
| `warning.main` / `strong` | `#B45309` | `#FBBF24` | Warning |
| `warning.subtle` | `#FEF3C7` | `#422006` | Warning notice fill |
| `error.main` | `#DC2626` | `#F87171` | Error graphics and controls |
| `error.strong` | `#B91C1C` | `#F87171` | Error text on subtle or light surfaces |
| `error.subtle` | `#FEE2E2` | `#450A0A` | Error notice fill |
| `info.main` / `strong` | `#1D4ED8` | `#60A5FA` | Informational |
| `info.subtle` | `#DBEAFE` | `#172554` | Info notice fill |

The accent is exposed as `palette.accent` and mirrored in Material UI's
`secondary` palette; the former purple secondary is retired. Use
`accent.strong` for text: `accent.main` on white is suitable for graphics
only. Use `error.strong` for error text on `error.subtle`; `error.main`
alone does not meet text contrast on that fill. Default Material UI alert
tints are overridden to use the `subtle`/`strong` tokens in both schemes.

Active text and status colors, plus `border.control` and `border.strong`
against both app surfaces, are checked in
[`tokens.test.ts`](../../web/src/theme/tokens.test.ts) for WCAG AA contrast
(4.5:1 for normal text, 3:1 for graphics and UI component boundaries).
Update that test whenever tokens change. Decorative dividers are
intentionally subtler than control and container borders. Disabled colors
remain muted but still meet AA contrast against both app surfaces so labels
stay legible while controls transition between enabled and disabled states.

## Typography

Product UI uses the system sans stack `system-ui, sans-serif`. Code and
editor content use the shared monospace token
`ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`, exposed as the
`--loom-font-mono` CSS variable. The project self-hosts no web fonts, so no
external asset host is required. The wordmark uses the UI sans stack in the
application header; if the typography changes, update the tokens, the
editor's variable and this guide together.

## Controls and navigation

Shared controls use the geometry tokens in
[`controls.ts`](../../web/src/theme/controls.ts): a 40px minimum control height
and select padding of 14px inline with room for the dropdown indicator and 8px
block padding. Keep padding inside shared controls or the theme so dropdowns
have comfortable breathing room from their borders; do not hand-style raw
selects in features. Controls use `border.control`, primary focus outlines and
the shared hover/disabled palette.

Primary navigation and job-section tabs use link/tab affordances with a 40px
target, `aria-current` state and a bottom active indicator in `primary.main`.
Do not present navigation as outlined action buttons. The brand mark and
wordmark form one home link with visible hover and focus states. Keep the
global header and the secondary job header visually distinct, and show the
appearance select in the header without a separate visible label.

Cards and expandable cards share the theme shape radius (8px) and
`border.strong` outline on all four corners, regardless of sibling position or
expanded state. Do not let MUI accordion position rules produce square top
corners beside rounded Paper cards. Tabular summaries such as **Job summary**
use background-free rows with delicate 1px `divider`-colored separators,
secondary label text, primary value text, and no border under the last row.

Directional relationship cues combine an icon with accessible direction text
and the semantic palette; never rely on color alone. Status text and badges
follow the contrast and text-alongside-color rules above.

## Repository presentation assets

Tracked exports live in `docs/assets/visual-identity/`. Each has an editable
SVG source and a PNG export:

| Asset | Size | Use |
| --- | --- | --- |
| [`readme-banner.png`](../assets/visual-identity/readme-banner.png) | 1280×240 | Embedded at the top of the repository README; mark and wordmark only |
| [`social-preview.png`](../assets/visual-identity/social-preview.png) | 1280×640 | GitHub repository social preview; includes the official tagline |
| [`avatar.png`](../assets/visual-identity/avatar.png) | 512×512 | GitHub account or organization profile picture |

Repository settings are manual: GitHub does not read these files from the
repository automatically.

- **Social preview:** open the repository on GitHub, then **Settings →
  General → Social preview → Edit → Upload an image** and choose
  `docs/assets/visual-identity/social-preview.png`.
- **Avatar:** GitHub repositories use the owner's account or organization
  avatar. Open the owner's **Settings → Profile → Profile picture** and
  upload `docs/assets/visual-identity/avatar.png`. The avatar is cropped to
  a circle, so the mark is centered inside the safe area. Changing a
  personal account avatar changes it for every repository owned by that
  account.

## Assets and verification

- Runtime mark: `web/src/shared/BrandMark.tsx`.
- Favicon: `web/src/assets/brand/favicon.svg`, linked from `web/index.html`
  and emitted by Vite under `/ui/assets/`. Do not place browser assets in a
  root `public/` directory; the bundle verifier and embedded server require
  `/ui/assets/` paths.
- Palette and theme: `web/src/theme/tokens.ts` and `web/src/theme/index.ts`.
  Shared code references border CSS variables through `borderVars` in
  `web/src/theme/cssVariables.ts` instead of repeating variable strings.
- Lint guard: `web/eslint.config.js` rejects literal colors outside the
  theme module; palette values must come from tokens or theme CSS variables.
- Feature code and shared controls must use semantic palette keys or CSS
  variables. Keep editor styling inside the shared editor boundary and
  derive it from the active scheme.

For verification, run the frontend checks and browser visual review in
light and dark appearance; see [verification](../development/verification.md#verify-interface-changes-visually).
There is no separate brand checklist command; use the existing web and
browser checks.
