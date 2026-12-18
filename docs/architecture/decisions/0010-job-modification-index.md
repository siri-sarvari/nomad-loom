# ADR-0010 — Detect stale edits with one modification index per job

## Status

Accepted for the MVP.

## Context

Two developers can read the same default and choose different replacements.
Serializing writes alone still lets the second overwrite the first silently.

## Decision

Use one Loom `modify_index` per namespace and job ID. Advance it on every
registry change to the job. For [protected writes](../api-conventions.md#concurrent-edits),
compare the supplied index and apply the change atomically. Preserve the
counter across removal so an old edit cannot target a re-registered job.

## Alternatives considered

Separate revisions or ETags for labels and defaults reduce conflicts but
require clients to track more state. A shared index also covers changing
the default during registration.

## Consequences

Unrelated edits can conflict. Clients must refresh before retrying.
Independent version additions can both succeed. The index is separate
from version numbers and Nomad's runtime indexes.

## Conditions for reconsideration

Revisit if conflicts between independent edits regularly interrupt users.

## References

[Storage guarantees](0007-replaceable-storage.md) and
[Nomad's job update precedent](https://developer.hashicorp.com/nomad/api-docs/jobs#update-job)
