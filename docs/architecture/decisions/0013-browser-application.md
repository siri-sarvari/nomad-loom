# ADR-0013 — Build the browser interface as a React application

## Status

Accepted.

## Context

Developers need to keep an unfinished registration intact while checking
dependencies. Operators need to follow changing job status without losing
their selection. Both workflows combine local edits with data that the
server can refresh independently.

## Decision

Render a single-page application in the browser with React and strict
TypeScript. Use the same HTTP API as other clients. Keep business rules
and durable changes on the server.

Use React state for local interactions and route loaders for registry
metadata. This lets a form outlive a metadata refresh without maintaining
a second application-wide copy of registry state.

## Alternatives considered

Go templates simplify initial rendering but still require browser logic
to coordinate partial updates with unsaved edits. Vue and Svelte could
also support this model. React has established integrations with the
[chosen controls](0018-interface-components.md) and lets contributors
use familiar component patterns across features.

## Consequences

The application requires JavaScript and a frontend build. Strict types
make incomplete drafts and missing data visible during development.
The browser must still handle stale responses and server rejections.

## Conditions for reconsideration

Revisit local state ownership if multiple independent views need to
coordinate updates that route refreshes cannot reconcile.

## References

[Architecture principles](../principles.md) and
[embedded distribution](0017-embedded-interface.md)
