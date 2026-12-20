# ADR-0012 — Maintain one SQLite schema during MVP development

## Status

Accepted until MVP completion.

## Context

The registry schema can change as the MVP takes shape. Supporting every
development schema would require maintaining and testing upgrade paths
before there is a release baseline.

## Decision

Keep one [schema](../../../internal/storage/sqlite/schema.sql) in the SQLite
adapter. Initialize empty databases atomically. Reopen Loom databases with
the current schema version and reject other versions without modifying them.
Defer migrations until MVP completion.

## Alternatives considered

Sequential migrations would preserve local development data across schema
changes. Automatically recreating incompatible databases could destroy it.

## Consequences

Developers can use a fresh database path or keep using a matching build.
A backup preserves the original database but cannot make it compatible
with a different schema. Restart and recovery with a matching schema
remain subject to the [storage guarantees](0007-replaceable-storage.md).

## Conditions for reconsideration

At MVP completion, establish the first supported schema baseline and
review how to preserve data across [release upgrades](../../product/mvp.md#operational-constraints).

## References

[SQLite backend](0008-sqlite-initial-backend.md) ·
[Schema checks](../../development/verification.md#verify-sqlite-schema-changes) ·
[Storage configuration](../../../nomad-loom.hcl.example)
