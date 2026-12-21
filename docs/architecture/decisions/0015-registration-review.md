# ADR-0015 — Verify the reviewed job identity at registration

## Status

Accepted. The API extensions are planned.

## Context

A jobspec can derive its namespace from a variable. Developers need that
namespace before choosing prerequisites. Expressions can also yield
different results on successive evaluations, even with identical inputs.

## Decision

Offer a stateless, read-only evaluation using the registration evaluator.
The browser submits the resulting namespace, job ID and region as an
assertion alongside the original inputs at registration.

The server independently evaluates those inputs and rejects any mismatch
before writing. Only the evaluated jobspec determines the target. Clients
that do not need prior review can omit the assertion and register directly.

## Alternatives considered

Manual namespace selection can disagree with HCL. Browser-side evaluation
duplicates Nomad semantics. Retaining an evaluated job behind a server
token would avoid repeat evaluation but require temporary storage of
sensitive data, access controls and expiry rules.

## Consequences

Browser registration incurs an extra request and a second evaluation,
even for standalone jobs. A mismatch requires fresh review. The assertion
protects the target only. It neither freezes other evaluated values nor
reserves prerequisites or the current default.

## Conditions for reconsideration

Revisit server-side drafts if measured evaluation cost justifies the
additional state and confidentiality risks.

## References

[Native evaluation](0009-jobspec-evaluation.md),
[exact dependencies](0004-dependencies-at-registration.md) and
[concurrent edits](0010-job-modification-index.md)
