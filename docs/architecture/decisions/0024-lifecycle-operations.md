# ADR-0024 — Separate command outcomes from workload state and readiness

## Status

Accepted for the MVP.

## Context

Nomad can accept a Run and later fail to place an allocation. A response
can also be lost after the cluster has acted. A subsequent observation of
a running service cannot establish which request started it. Retrying
could evaluate a different definition or overwrite an external change.

## Decision

Use the same single-job operations for HTTP requests and coordinated
execution. For a single job, wait for Nomad's response within a bounded
deadline. Report the submission outcome separately from the workload's
current state. A coordinator can wait for readiness after submission.

On the single active Loom server, exclude overlapping Run, Stop and
unregistration commands for the same namespace and job ID. Reject a
conflict immediately. Release the guard after handling the command
outcome, without waiting for a deployment or dependent jobs. Allow
operations on other jobs to proceed independently.

Keep the latest admitted Run or Stop per job in the
[current cluster epoch](0025-running-versions.md) in durable storage. Assign
an operation ID and record the action, target, resolved version when
applicable and timestamps. A rejected precondition leaves that record
untouched. Before sending a write to Nomad, persist the attempt as
`Submitting`. Finish only the matching attempt. Store available Nomad
evaluation identifiers and sanitized diagnostics with the outcome.

| State | Evidence |
| --- | --- |
| Submitting | Loom has recorded the attempt and has no final outcome yet. |
| Accepted | Nomad acknowledged the command, or a fresh read established that Stop needed no write. Distinguish those results. |
| Failed | Loom can establish that the command failed, including an explicit rejection. |
| Uncertain | Loom cannot establish whether the cluster accepted the write. |

Never hold a storage transaction across a network call. If the initial
record cannot be saved, send no write. On startup mark unfinished
submissions uncertain. Never resume, replay or reverse them automatically.
Allow a new Run or Stop after the operator acknowledges the specific
uncertain attempt. The new record replaces the previous one.
[Unregistration](../../product/job-model.md#unregistration) has its own
confirmation and eligibility checks.

## Alternatives considered

Waiting for healthy allocations in the HTTP request would tie its lifetime
to scheduler delays. A background queue would add recovery and ownership
rules to every standalone command. A Nomad evaluation alone cannot record
a request whose response never reached Loom.

## Consequences

Loom can explain the most recent attempt after a restart. A later command
can supersede that evidence, so a client that lost a response cannot infer
its own outcome from the latest record. The per-job guard coordinates Loom
callers only. An external change or a delayed Nomad write can take
effect after the final eligibility check. A workload can therefore
start after Loom removes its registered definition.

## Conditions for reconsideration

Revisit retention for auditing or searchable history and coordination
before allowing multiple active Loom servers.

## References

[Runtime authority](0001-nomad-runtime-authority.md),
[storage guarantees](0007-replaceable-storage.md) and
[failure handling](../../product/mvp.md#failure-handling).
