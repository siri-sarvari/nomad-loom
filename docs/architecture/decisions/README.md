# Architecture decision records

The [job model](../../product/job-model.md) describes intended behavior.
Use this index to find the reasoning, alternatives, and trade-offs behind
a specific decision.

| Topic | Decision record |
| --- | --- |
| Status refresh and external changes | [0001 — Nomad runtime authority](0001-nomad-runtime-authority.md) |
| Target mapping, region and namespace | [0002 — Job identity](0002-job-identity.md) |
| Reproducibility and version changes | [0003 — Immutable versions](0003-immutable-job-versions.md) |
| Graph publication and exact references | [0004 — Dependencies at registration](0004-dependencies-at-registration.md) |
| Process boundary | [0005 — Modular monolith](0005-modular-monolith.md) |
| Server language | [0006 — Go backend](0006-go-backend.md) |
| Storage guarantees | [0007 — Replaceable storage](0007-replaceable-storage.md) |
| Initial database | [0008 — SQLite](0008-sqlite-initial-backend.md) |
