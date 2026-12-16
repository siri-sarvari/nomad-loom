# ADR-0007 — Keep storage replaceable

## Status

Accepted.

## Context

Installations may need different storage backends. Even one active server
can receive concurrent edits to the same job.

## Decision

Require every storage adapter to provide four guarantees for Loom records.

- **Durability.** Acknowledged writes survive a crash with storage intact.
- **Atomicity.** A version, its dependencies and any associated default
  change commit together or leave no partial registration.
- **Read-after-write consistency.** A new read after a successful update
  sees that change or a later committed change.
- **Concurrency safety.** Detect or coordinate conflicting writes so one
  edit cannot silently overwrite another.

## Alternatives considered

Direct database calls in job logic simplify the first implementation but
tie future backends to its queries and transaction model.

## Consequences

Run the same behavioral tests against each adapter as operations are
introduced. A storage transaction cannot guarantee the outcome of a
Nomad request. Replicated storage alone cannot coordinate multiple servers.

## Conditions for reconsideration

Revisit the contract if new operations need guarantees these tests cannot
express. Changing database engines alone should leave the contract intact.

## References

[Architecture principles](../principles.md) · [Initial backend](0008-sqlite-initial-backend.md)
