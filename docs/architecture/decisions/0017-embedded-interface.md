# ADR-0017 — Embed the web interface in the Loom executable

## Status

Accepted.

## Context

Operators need a single executable that serves the browser interface and
API together. Backend contributors need to build and test Go without Node
or a pre-existing frontend build.

## Decision

Build the production interface with Vite under `/ui/`. Include its output
with Go's `embed` package when the `ui` build tag is enabled. Require the
HTML entry point and compiled assets. Bundle all runtime resources locally,
including fonts, icons and editor extensions. Keep generated assets out of
Git. The default Go build excludes the interface even if local assets exist.

Serve the interface and `/v1/` API from the same origin. Redirect `/` and
`/ui` to `/ui/jobs?namespace=default` in UI builds. Serve the HTML entry
point only for recognized GET and HEAD navigation routes. Preserve escaped
path segments. Return 404 for missing assets and unknown UI paths. Keep
API and health endpoint behavior independent of browser routing.

## Alternatives considered

A separate static host adds deployment and origin configuration. Loading
assets from disk risks mixing server and interface versions. Unconditional
embedding would make ordinary Go builds depend on generated assets.

## Consequences

Interface changes require rebuilding the executable. Revalidate HTML with
`no-cache` and allow immutable caching for content-hashed assets. Preserve
the registry's `no-store` policy.

Verify Go independently of the frontend. In parallel, build the web assets
from a clean checkout. Use those same assets for tagged serving tests and
browser tests against the assembled executable. This catches broken deep
links and missing resources that a development server can conceal.

## Conditions for reconsideration

Revisit packaging if the interface needs an independent release cycle.

## References

[Modular monolith](0005-modular-monolith.md),
[browser application](0013-browser-application.md) and
[browser routes](0014-browser-identity.md)
