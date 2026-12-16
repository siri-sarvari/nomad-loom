# Job model

This document describes the intended behavior of Nomad Loom. See the
[product overview](overview.md) for the operator workflows behind it.

## Job identity

The initial scope is one Nomad cluster and one configured region per Loom
installation. Within that region, **the Nomad namespace and job ID identify
a registered job**. An omitted namespace resolves to `default`.

| Namespace | Nomad job ID | Registered versions | Default | Running |
| --- | --- | --- | --- | --- |
| development | catalog-api | 1, 2, 3 | 2 | 1 |
| production | catalog-api | 1, 2 | 1 | None |

These are two independent jobs. Every version of a job targets the same
namespace and ID. Changing either identifies a different job. The version
labels here are illustrative.

## Registration and execution

Registering a job version in Loom preserves its definition for later use.
Submitting a job to Nomad requests execution. Registration alone never
starts a job or changes a running workload.

A registered job can exist before its first start and after Nomad has
garbage-collected a stopped job. Its version history therefore belongs to
Loom and cannot be inferred from Nomad's submission history.

| Question | Authority |
| --- | --- |
| Which definitions, defaults, and dependencies are registered? | Loom |
| Which operation did the operator request? | Loom |
| Which jobs and allocations are running? | Nomad |

A status refresh reads runtime state from Nomad. It must leave workloads
and registered definitions untouched. A matching namespace and job ID
alone cannot establish which registered version is running if someone
has edited the job directly in Nomad.

## Version selection

Every registered job has a default version.

- The first registration establishes the default. Later registrations
  preserve it unless the developer explicitly selects a new default.
- Changing the default leaves the running job untouched.
- Start uses the current default when the operator omits the version.
  This also applies after a separate Stop.
- Selecting a specific version requires permission. That selection
  leaves the default unchanged.

In the development example, version 1 is running. After a Stop and Start,
version 2 runs even though version 3 was registered most recently. An
authorized operator can explicitly start version 3 instead.

For the MVP, operators cannot run two versions of the same registered job
independently at the same time. Nomad controls allocation placement and
transitions during deployments.

## Reproducible definitions and dependencies

Each version preserves its jobspec and dependency declarations. A change
requires a new version. If Loom later supports reusable components,
changing a component must leave existing versions reproducible. This
guarantee covers the definition Loom produces. External services and
runtime inputs can still change.

A developer declares prerequisites alongside the native jobspec when
registering a version. Each prerequisite identifies an exact, previously
registered job version. A job can have no prerequisites. These references
form a directed acyclic graph without requiring a separate application
definition or Loom-specific syntax inside the jobspec.

For example, in the same namespace, a developer registers version 4 of
`postgres`, then version 2 of `catalog-api` requiring `postgres` version 4.
Making version 5 of `postgres` the default leaves that requirement intact.
Moving the API to version 5 of `postgres` requires a new API registration.

When an operation includes both jobs, the database must be ready before
the API starts. The API must stop before the database stops. These rules
specify ordering within the operation.

## Open questions

- How are Loom versions named, and what can be removed or retired?
- How should Restart select a version, and which actions require separate
  permissions?
- Should starting a job also start missing prerequisites? What happens
  when a different prerequisite version is already running?
- How should Loom evaluate readiness, handle partial failures, and decide
  which dependents to include in a stop request?
- Which actions should be available after an external change in Nomad?
