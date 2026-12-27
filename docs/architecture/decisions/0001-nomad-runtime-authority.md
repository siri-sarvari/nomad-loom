# ADR-0001 — Nomad is authoritative for runtime state

## Status

Accepted.

## Context

A job can be registered in Loom without ever running. It can also be
stopped or changed directly in Nomad. The last request Loom recorded
cannot tell an operator what is running now.

## Decision

Loom owns registered definitions, defaults, dependency declarations and
explicit operator requests. Nomad executes workloads and reports their
runtime state. A refresh updates Loom's observations without changing
workloads or overwriting registered definitions.

## Alternatives considered

- Infer status from the last request. This is cheap but misses external
  changes and failed execution.
- Continually restore the last requested state. This could undo a
  deliberate stop performed directly in Nomad and would require an
  ownership policy for competing changes.
- Adopt the observed definition on refresh. This could change what an
  operator is allowed to start without a developer's registration.

## Consequences

If a database is stopped in Nomad, viewing its status in Loom leaves it
stopped. A matching job ID does not prove which version is running.
The [job model](../../product/job-model.md#running-versions-and-external-changes)
defines permitted actions after external changes. The
[web interface](../../product/web-interface.md#interaction-across-screens)
distinguishes stale observations from fresh state.

## Conditions for reconsideration

Revisit intervention only if operators request continuous enforcement
and can define who owns the workload when tools disagree.

## References

[Registration and execution](../../product/job-model.md#registration-and-execution)
