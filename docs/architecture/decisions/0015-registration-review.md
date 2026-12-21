# ADR-0015 — Verify the reviewed job identity at registration

## Status

Accepted. The API extensions are planned.

## Context

A jobspec can derive its namespace from a variable. The browser needs the
effective namespace to offer valid prerequisite choices. Evaluation and
registration are separate requests, so the server must ensure that the
version it saves targets the job the developer reviewed.

## Decision

Use two steps for both new jobs and additional versions.

1. Evaluate the original HCL and optional JSON variables through
   `POST /v1/jobs/evaluate`. Use the registration evaluator and its limits.
   Return only the effective namespace, job ID and region. Allocate no
   version, write no registry data and make no Nomad request.
2. Show that identity read-only. Let the developer choose exact prerequisite
   versions in that namespace. Submit the original inputs and the reviewed
   identity as `expected_identity` to `POST /v1/jobs`, even for standalone jobs.

Registration independently evaluates the inputs. If any asserted field
differs, return `409 identity_mismatch` before writing or advancing a version
counter. Require fresh evaluation and review. Direct API clients can omit
the assertion and register in one request. In all cases the server validates
the dependencies and applies the existing concurrency rules.

Allow both operations to report a safe diagnostic identifying the input
field and, when reliable, its line and column. Keep the stable error code
and message. Never echo source, variable values or raw parser output.

## Alternatives considered

Manual namespace selection can disagree with HCL. Browser-side evaluation
duplicates Nomad semantics. A server-side draft token could avoid repeat
evaluation but introduces sensitive temporary state and expiry handling.

## Consequences

Standalone jobs also take two steps and the server evaluates inputs twice.
Editing the inputs invalidates the review. A changed target clears prior
pins. A matching identity guarantees neither unchanged registry metadata
nor available prerequisites. Preserve drafts on rejection and never replay
a registration automatically after an uncertain response.

## Conditions for reconsideration

Revisit temporary evaluation state if measured evaluation cost justifies
its lifecycle and confidentiality risks.

## References

[Native evaluation](0009-jobspec-evaluation.md),
[exact dependencies](0004-dependencies-at-registration.md) and
[concurrent edits](0010-job-modification-index.md)
