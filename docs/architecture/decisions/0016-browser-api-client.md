# ADR-0016 — Generate browser API types and preserve input precision

## Status

Accepted. Adoption of openapi-fetch depends on integration tests.

## Context

The browser needs to track the registry contract while preserving the
developer's original inputs. Ordinary JavaScript JSON parsing can turn
`9007199254740993` into `9007199254740992` before evaluation or export.
Type checking alone cannot detect that change.

## Decision

Generate TypeScript paths and schemas from the [OpenAPI contract](../../../api/openapi.yaml)
using openapi-typescript. Pin the generator in the npm lockfile. Regenerate
during setup and CI before type checking. Keep generated files out of Git.

Confine generated wire types, HTTP calls, error mapping and serialization
to one handwritten API module. Use openapi-fetch there only after verifying
its path, body and response handling against the Go handlers.

Keep variable input as text until validation. Use lossless-json for variable
objects in evaluation, registration and source retrieval. Read the source
response as text before parsing. Preserve numeric tokens as JSON numbers
through export. Keep uploaded UTF-8 HCL independent of editor rendering
so comments and line endings survive. Use ordinary JSON for metadata.

## Alternatives considered

Handwritten TypeScript declarations duplicate the contract. A generated
runtime SDK adds another layer to customize for escaping and precision.
Quoting large numbers changes their type and can change jobspec evaluation.

## Consequences

Frontend builds require generation. Go handlers remain handwritten.
Test actual request paths, numeric tokens in evaluation and registration,
nested values, precise decimals and source downloads against real handlers.
Verify structured errors, empty responses, cancellation and absence of
automatic retries after an uncertain registration outcome.

## Conditions for reconsideration

Replace the transport if it cannot preserve the reviewed request and
response semantics. Repeat these checks on upgrades.

## References

[OpenAPI verification](0011-openapi-contract.md),
[browser identity](0014-browser-identity.md) and
[registration review](0015-registration-review.md)
