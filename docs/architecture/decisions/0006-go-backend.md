# ADR-0006 — Build the server in Go

## Status

Accepted.

## Context

Loom needs to coordinate concurrent operations, integrate with Nomad and
ship a single server executable.

## Decision

Use Go and one Go module. Go offers direct access to Nomad and HCL
libraries, concurrency support and standard build and test tools.

## Alternatives considered

Rust offers stronger type-level guarantees at a higher integration cost.
Python favors rapid iteration and TypeScript could align with the web
client. Both would add runtime packaging work for this deployment.

## Consequences

Contributors share one toolchain and dependency graph. We accept explicit
error handling. Whether builds can be fully static depends on the storage
driver.

## Conditions for reconsideration

Revisit if required integrations or deployment targets become impractical
with the Go toolchain.

## References

[Server architecture](0005-modular-monolith.md) · [Contributor workflow](../../../CONTRIBUTING.md#development)
