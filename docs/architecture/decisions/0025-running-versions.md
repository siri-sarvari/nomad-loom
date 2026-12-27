# ADR-0025 — Identify running versions from allocation evidence

## Status

Accepted for the MVP.

## Context

Nomad assigns its own revisions. One service can have allocations from
several revisions during a rollout. An external edit can introduce a
revision that Loom never submitted. A job recreated under the same name
can also reuse revision numbers.

Two Loom versions can evaluate to the same job while pinning different
dependencies. Conversely, repeated evaluation of one version can produce
different values. A successful Run therefore does not tell Loom which
version is running.

## Decision

Keep durable associations between Loom versions and Nomad revisions
independently of the latest command. Record an association only when
submission evidence ties the exact revision to that version. Scope it
to the configured cluster epoch and region, namespace, job ID and incarnation
of the Nomad job. An observation of the latest revision after a write is
insufficient on its own because another writer may have intervened.

Use the operator's [cluster epoch](../../product/mvp.md#operational-constraints)
as the boundary for runtime evidence. Store it with revision associations
and command attempts. Only use records from the current epoch for
attribution, latest-operation reads and interrupted command recovery.
Changing it requires no deletion. Rebuild observations from Nomad and
report unidentified versions until new evidence establishes a mapping.
An epoch match alone never proves attribution.

For each running allocation, verify that it belongs to the observed job
incarnation and resolve its own revision. Report only proven associations.
Treat ambiguous or missing evidence as unknown. Do not infer identity
from version numbers across systems or from the last operator request.

For example, v2 is running and Run v3 submits identical evaluated content.
If Nomad leaves the allocations on the same proven revision, v2 remains
the running version. Record the request for v3 separately. It cannot
satisfy a requirement for v3 simply because Nomad accepted it.

## Alternatives considered

Clearing all runtime records on replacement would require a destructive
reset procedure. Addresses and server membership can change during normal
operation. A replacement cluster can reuse revision indices, and a restored
snapshot can reproduce even allocation identifiers. These signals cannot
establish continuity automatically with the delegated permissions.

Injecting a version marker into the submitted job changes the workload
definition and an external editor can copy that marker. Comparing
evaluated definitions cannot distinguish identical inputs with different
dependency declarations.

## Consequences

An interrupted submission can leave a running allocation without a known
Loom version. A rollout can have both identified and unidentified
allocations. Never infer that all allocations match a prerequisite from
a partial result. Reusing an epoch across unrelated cluster histories
can misattribute workloads even when the address and region match.

## Conditions for reconsideration

Revisit if Nomad exposes a durable, unambiguous link from each running
allocation to a caller-supplied submission identity.

## References

[Runtime authority](0001-nomad-runtime-authority.md),
[immutable versions](0003-immutable-job-versions.md),
[dependency declarations](0004-dependencies-at-registration.md) and
[lifecycle operations](0024-lifecycle-operations.md).
