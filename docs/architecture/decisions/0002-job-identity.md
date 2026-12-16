# ADR-0002 — Use Nomad namespace and job ID

## Status

Accepted for the MVP.

## Context

An operator needs to recognize the same workload in Loom and Nomad.
Development and production can each have a job named catalog-api.

## Decision

Within one configured region of one cluster, identify a registered job
by its effective Nomad namespace and job ID. Use the default namespace
when omitted. Every version shares this target. A change to either part
identifies a separate job.

## Alternatives considered

- Job ID alone would conflate jobs across namespaces.
- An independent Loom identity could preserve continuity through renames
  or support multiple targets. It would also require mapping each
  identity to Nomad and resolving competing claims to the same target.

## Consequences

Operators can use familiar identifiers. A rename does not automatically
carry history or dependency references to a new target. Identity persists
when a stopped job disappears from Nomad. Identity alone does not establish
who created a live job. This decision does not prescribe storage keys.

## Conditions for reconsideration

Revisit before spanning regions or clusters, or if users need identity
to survive moves between namespaces.

## References

[Job identity](../../product/job-model.md#job-identity) and
[Nomad job specification](https://developer.hashicorp.com/nomad/docs/job-specification/job)
