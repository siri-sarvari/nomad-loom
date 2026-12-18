# ADR-0011 — Verify handwritten Go handlers against OpenAPI

## Status

Accepted.

## Context

The web interface and other clients need a shared contract that stays
accurate as handlers change.

## Decision

Define the business API in `api/openapi.yaml` before implementing endpoints.
Handwrite Go request and response types, routes and handlers. Run contract
tests against the real HTTP handlers in CI.

## Alternatives considered

Generating types and handlers reduces duplication but adds a toolchain
and generated code to review. Handwritten documentation alone cannot
detect drift automatically.

## Consequences

Tests exercise valid requests and rejection cases and check response
status and body against the contract. Untested cases can drift. Domain
tests still need to verify behavior such as atomic registration.

## Conditions for reconsideration

Revisit generation if manual synchronization causes recurring defects.

## References

[API conventions](../api-conventions.md) and
[testing principles](../../../CONTRIBUTING.md#testing-principles)
