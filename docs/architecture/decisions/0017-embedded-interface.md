# ADR-0017 — Embed the web interface in the Loom executable

## Status

Accepted.

## Context

Loom ships as [one executable](0005-modular-monolith.md). A separately
deployed interface could drift from its API. Backend development must
remain possible without Node or previously compiled frontend assets.

## Decision

Build the React application with Vite. Use Go's `embed` package to include
the application and all runtime assets in the executable. Serve the interface
and API from the same origin. Select embedding explicitly at build time
so the default Go build remains API-only regardless of local assets.

## Alternatives considered

Webpack can also produce a static bundle, but requires more configuration
to combine React development, asset handling and a production HTML entry
point. Vite provides a development server and builds the HTML and assets
that Go embeds without requiring a JavaScript runtime in production.

A separate static host adds deployment and origin configuration. Loading
assets from disk requires coordinating file installation with server
upgrades. Unconditional embedding makes every Go build depend on a
frontend build or checked-in generated files.

## Consequences

The interface and server ship and roll back together. No frontend
service or external asset host is required. Interface changes require
rebuilding the executable. The two build variants need independent
verification because only one exercises the embedded application.

## Conditions for reconsideration

Revisit packaging if the interface needs an independent release cycle.

## References

[Go backend](0006-go-backend.md) and
[browser application](0013-browser-application.md)
