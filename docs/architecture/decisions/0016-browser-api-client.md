# ADR-0016 — Generate browser API types and own the HTTP client

## Status

Accepted. Adoption of openapi-fetch depends on integration tests against
the Go handlers.

## Context

The [OpenAPI contract](../../../api/openapi.yaml) already describes the
registry. Browser features need compile-time feedback when that contract
changes. The schema alone cannot determine how a browser library escapes
paths or represents numeric values.

## Decision

Generate TypeScript path and schema types from OpenAPI. Keep generated
types, HTTP transport, serialization and error mapping inside one
handwritten browser API module. Expose application operations to features.

## Alternatives considered

Handwritten declarations duplicate the schema and can drift silently.
A generated runtime SDK would also own request construction and response
parsing. Customizing that code for Loom's identity and input guarantees
would couple the application to the generator's extension points.

## Consequences

Building the browser application requires type generation. Contract
changes surface at the module boundary. Contributors still maintain
runtime handling and must verify it independently of type checking.
The existing Go handler strategy is unchanged.

## Conditions for reconsideration

Replace the transport if it cannot preserve exact paths or input values.
Reconsider runtime generation if maintaining the adapter becomes a
recurring source of contract defects.

## References

[Go contract verification](0011-openapi-contract.md),
[browser identity](0014-browser-identity.md) and
[original inputs](0019-browser-inputs.md)
