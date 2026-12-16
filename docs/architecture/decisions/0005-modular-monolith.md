# ADR-0005 — Run Loom as a modular monolith

## Status

Accepted.

## Context

Nomad executes workloads. Loom needs to coordinate operations that may
outlive the HTTP requests that started them.

## Decision

Run the HTTP server and operation coordination in one process, shipped
as one executable. Keep accepted operations independent of client connections.

## Alternatives considered

A separate worker would isolate failures and allow independent scaling.
It would also require process supervision, a reliable handoff and rules
for ownership of unfinished work.

## Consequences

One process simplifies deployment and local development. A crash can
interrupt both HTTP and coordination. Preserve uncertain outcomes across
restarts and avoid automatic replay.

## Conditions for reconsideration

Revisit if coordination needs independent scaling or failure isolation.

## References

[Architecture principles](../principles.md) · [MVP](../../product/mvp.md)
