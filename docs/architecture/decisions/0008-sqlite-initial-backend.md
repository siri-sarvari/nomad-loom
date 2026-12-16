# ADR-0008 — Use SQLite for the first release

## Status

Accepted.

## Context

One active server needs durable storage for job versions and their
relationships. Operators can restore from backup after storage loss.

## Decision

Ship SQLite as the only required MVP adapter. Relational queries suit
dependency lookups, and operators can deploy Loom without a database service.

## Alternatives considered

PostgreSQL supports more concurrent writers but adds a service to operate.
Consul KV can reuse an existing cluster but requires a key layout and
lookup strategy for queries such as finding every dependent of a version.

## Consequences

Operators must provide durable storage and backups. SQLite serializes
writes. Verify that short transactions suffice as concurrent progress
updates arrive. Serialized writes alone do not prevent stale edits.

## Conditions for reconsideration

Revisit if measured write contention delays operations or deployments
require external storage.

## References

[Storage guarantees](0007-replaceable-storage.md) · [SQLite deployment guidance](https://sqlite.org/whentouse.html)
