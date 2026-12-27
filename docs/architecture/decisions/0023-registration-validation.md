# ADR-0023 — Check the target cluster when registering a version

## Status

Accepted for the MVP.

## Context

Local evaluation catches malformed input and checks Loom's service-job
rules. A developer can still choose a missing node pool or exceed a
cluster limit. Discovering this at registration lets the author correct
the definition before an operator tries to run it. Developers also need
to register versions while the cluster is unreachable.

## Decision

Keep review local. On registration, evaluate the submitted inputs again
and check the target. When integration is configured, send that evaluated
job to Nomad's validation endpoint once per eligible registration attempt
outside the storage transaction. Recheck registry preconditions and
dependency references atomically with the write.

Apply the [registry acceptance rules](../../product/mvp.md#registry) to
the actual validation result. Inspect the response for errors even on
HTTP success. A connectivity indicator or an earlier review cannot
establish that a particular job passed validation. A timeout cannot clear
a credential rejection retained by the [running process](../../product/mvp.md#operational-constraints).

## Alternatives considered

Duplicating Nomad's validation in Loom would couple the registry to
server releases and policy settings. Requiring a positive cluster result
for every registration would prevent offline work. Checking at review
would send drafts to Nomad and still leave a gap if evaluation produces
different values at registration.

## Consequences

Registering can transmit sensitive evaluated values to the configured
cluster. Sanitize warnings, errors and logs. A successful response cannot
guarantee driver compatibility, permission to submit, placement or task
startup. The validation result describes the registration attempt only.

Run evaluates the saved inputs again and submits the checked job once.
Nomad applies its admission rules at submission. A separate preflight
call at Run would add latency and could still disagree with submission.

## Conditions for reconsideration

Revisit if coordinated operations need a preflight across several jobs
before any submission, or if policy requires validation evidence that
survives changes to the target cluster.

## References

[Jobspec evaluation](0009-jobspec-evaluation.md),
[registration review](0015-registration-review.md),
[Nomad identity](0022-nomad-request-identity.md) and
[Nomad job validation](https://developer.hashicorp.com/nomad/api-docs/validate).
