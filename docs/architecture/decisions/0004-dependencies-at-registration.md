# ADR-0004 — Declare dependencies when registering a job version

## Status

Accepted for the initial design on 2026-12-16.

## Context

Developers define jobs and know which services they require. Operators
need to run those jobs without deciding which prerequisites to start.
Different versions of a job can have different requirements.

One option was to register jobs independently and connect them afterward.
The first registered version automatically becomes the default. Until the
developer finishes linking jobs, an operator cannot distinguish a standalone
job from one with incomplete dependencies.

## Decision

Developers declare prerequisites alongside the native Nomad jobspec when
registering a version. Each declaration identifies an exact, previously
registered version of another job. A standalone job has no prerequisites.
Registration starts nothing.

Loom derives the graph from those declarations. Changing a requirement
requires a new version of the dependent job, even when its jobspec stays
the same. Existing versions keep their requirements.

Developers can still author the declarations separately. A separate input
file or a visual editor could support this workflow without changing the
native jobspec or introducing an application bundle.

## Alternatives considered

Suppose version 2 of a catalog API requires PostgreSQL 16. A developer
later changes a separate graph to require PostgreSQL 17. If an operator
returns to API version 2 after trying version 3, which database should
Loom require?

- **Edit a live graph independently.** Fixing a missing dependency or
  changing several relationships is easy. The same API version can then
  start or stop differently. Loom would need rules for who can edit the
  graph and which changes affect operations already underway.
- **Keep drafts until publication.** Developers could register jobs in
  any order, then connect them visually. Loom would need to distinguish
  drafts from runnable versions, establish the first default at publication,
  and decide when to validate references and detect cycles.
- **Version the graph separately.** Teams could share a jobspec across
  environments or coordinate many changes while retaining history.
  Reproducibility requires a stable, recoverable pairing of job and graph
  versions. Someone must approve that pairing and define how Start,
  Restart, and rollback select it.

Most required services are known during development. For the initial
design, the convenience of linking jobs later does not justify another
publication workflow.

## Consequences

- Teams must coordinate registration order. Prerequisites need to be
  registered first, even though they need not be running.
- A service already running can hide a missing declaration. Registration
  removes the gap before linking but cannot detect forgotten requirements.
  Correcting an omission requires a new registration and an explicit
  default change if operators should use the correction by default.
- Moving to a new shared prerequisite can require new versions of several
  dependents, potentially extending up a chain of exact references.

## Conditions for reconsideration

Revisit if teams routinely need different graphs for the same release,
frequent dependency corrections, coordinated changes across many jobs,
or authoring before prerequisites exist. Check whether better authoring
tools alone would address those needs.

## References

- [Job model](../../product/job-model.md#reproducible-definitions-and-dependencies)
- [Immutable job versions](0003-immutable-job-versions.md)
- [Open questions about starting dependencies](../../product/open-questions.md#starting-dependencies)
