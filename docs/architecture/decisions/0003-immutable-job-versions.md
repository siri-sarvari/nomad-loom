# ADR-0003 — Preserve registered job versions

## Status

Accepted.

## Context

An operator can stop a job on Friday and run the same version on Monday.
A developer might change a shared component over the weekend. Resolving
against its latest contents could silently change the approved workload.

## Decision

Preserve the original jobspec, supplied variable values and dependency
declarations of each registered version. Changes require a new version.
The default can change independently. Registration leaves running
workloads untouched.

## Alternatives considered

- Editing a registered version in place simplifies corrections but makes
  it difficult to reproduce an earlier start or export.
- Resolving mutable inputs on every start propagates fixes broadly but
  also changes unrelated registered workloads without explicit review.

## Consequences

If Loom supports shared tasks, changes to a task must leave earlier
versions bound to their original inputs. [Native evaluation](0009-jobspec-evaluation.md)
can produce different results on each submission. Display labels may
change independently of the definition.

## Conditions for reconsideration

If frequent corrections become costly, evaluate reusing unchanged content
and improving registration workflows before relaxing reproducibility.

## References

[Job model](../../product/job-model.md#reproducible-definitions-and-dependencies)
and [dependency declarations](0004-dependencies-at-registration.md)
