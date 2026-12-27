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
namespace and ID. Changing either identifies a different job.
Loom records the effective identity at registration. An omitted region
uses the configured region. Loom rejects other regions.

Loom rejects an evaluated job ID that is empty, contains a space, null
character or [forward slash](../architecture/decisions/0021-job-id-slashes.md),
or is exactly `.`, `..` or `...`. Other IDs can contain dots, for example
`catalog.api`. A literal `%2F` in an ID remains literal text.

Loom records the configured region when it initializes the database.
If the configured region changes, Loom refuses to start and leaves the
database unchanged, even if it contains no jobs.

Before submission, Loom checks the evaluated job against the registered
namespace and ID and the configured region. A mismatch fails the operation
before Loom submits anything to Nomad for that job.

[ADR-0002 — Use Nomad namespace and job ID](../architecture/decisions/0002-job-identity.md)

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

[ADR-0001 — Nomad is authoritative for runtime state](../architecture/decisions/0001-nomad-runtime-authority.md)

## Running versions and external changes

Show every [identifiable running version](../architecture/decisions/0025-running-versions.md)
with its allocation count. During a rollout, report the versions that
actually have running allocations. Account for unidentified allocations
separately. The selected, default and submitted versions can all differ
from what is running.

For Run and Stop, the active revision is the current Nomad definition
unless it is marked stopped. Evaluate non-terminal allocations separately,
including those from older revisions. A stopped definition can still
have draining allocations.

- Block Run if the active Nomad revision or any non-terminal allocation
  cannot be attributed to a Loom version. This includes a rollout with
  both identified and unidentified allocations. Allow Stop only after
  explicit [confirmation](../architecture/api-conventions.md#concurrent-edits)
  of the observed job. Never import an external definition on refresh.
- If Loom cannot verify the target's state, report that uncertainty and
  block operations that require a fresh observation. Only confirmed
  absence establishes that a missing job is stopped. An incomplete list
  or a denied read cannot establish absence.

## Delegated permissions

Loom uses access control lists (ACLs) to authorize individual actions.
One user can register a job and declare its dependencies while another
can start and stop it. Permission to start or stop a job alone grants
no authority to register new versions or change the default.
Operators can perform these actions without direct Nomad credentials.
The [installation identity](../architecture/decisions/0022-nomad-request-identity.md)
limits what Loom can do on their behalf.

## Version selection

Every successful registration gets the next integer version number for
that job, even for identical inputs. Numbers continue after unregistration
so old references cannot select new definitions. Optional labels are for
display only. Editing or clearing a label leaves the version number,
default and dependencies unchanged.

Every registered job has a default version.

- The first registration establishes the default. Later registrations
  preserve it unless the developer explicitly selects a new default.
- Changing the default leaves the running job untouched.
- Run uses the current default when the operator omits the version.
  This also applies after a separate Stop.
- Selecting a specific version requires permission. That selection
  leaves the default unchanged.

In the development example, version 1 is running. After a Stop and Run,
version 2 runs even though version 3 was registered most recently. An
authorized operator can explicitly start version 3 instead.

## Run and Stop

Each explicit Run re-evaluates and submits the selected version once,
even when that version is already running. A Run can replace an identified
running version without a preceding Stop. The operator targets one service.
Nomad controls whether its definition changes and how allocations overlap
during deployment. Versions cannot run as independent services at the same
target.

Stop requests a non-purging stop in Nomad. A fresh observation of a
completed stop or confirmed absence satisfies Stop without another write.
Report a stop still draining as in progress. Pending or degraded jobs
can still require a Stop. Block the command if the target state cannot
be verified.

A revision created by Stop carries no new Loom version association.
Keep earlier associations for observing allocations as they drain. Once
a fresh read confirms a completed stop, an unidentified stopped revision
no longer blocks Run. The same rule applies to an external stop.

Once Nomad accepts a submission, an ongoing deployment alone does not
block another command. See [lifecycle operations](../architecture/decisions/0024-lifecycle-operations.md)
for concurrency and uncertain outcomes.

## Unregistration

Require [removal eligibility](mvp.md#registry) at confirmation time. Check
the exact Nomad target again under the same per-job guard as Run and Stop.
Then check the registry modification index and incoming references in
the removal transaction. Unregistration never stops or purges a workload.

Use the ordinary removal confirmation even if the latest Run or Stop
has an uncertain outcome. No operation ID is required for removal.
An uncertain record alone neither blocks removal nor establishes
eligibility. A fresh check cannot rule out a
[delayed write](../architecture/decisions/0024-lifecycle-operations.md#consequences).

Remove the definitions, default, outgoing dependency declarations, latest
operation and version associations together. Retain the version counter
and advance the [modification index](../architecture/decisions/0010-job-modification-index.md).
Discard cached observations so a new registration cannot inherit them.

## Reproducible definitions and dependencies

Each version preserves the original HCL byte for byte, the supplied
variable values with exact numeric tokens, and exact dependencies.
Variable JSON formatting and line endings may be normalized, and
changing any preserved value requires a new version. Loom
[re-evaluates the saved inputs](../architecture/decisions/0009-jobspec-evaluation.md)
for each submission. Expressions such as `uuidv4()` can yield fresh values.

[ADR-0003 — Preserve registered job versions](../architecture/decisions/0003-immutable-job-versions.md)

A developer declares prerequisites alongside the native jobspec when
registering a version. Each prerequisite identifies an exact, previously
registered version of another job in the same namespace. A job may stand
alone. These references form a directed acyclic graph.

Every prerequisite version must still exist when registration commits.
If registration and removal of a prerequisite race, only one can succeed.
If removal succeeds first, registration fails because the version is
missing. If registration succeeds first, the new reference blocks removal.

Loom rejects any path back to the registering job, even through an older
version. Multiple paths may require the same prerequisite version. If
they require different versions of one job, registration fails and
identifies the conflict.

For example, in the same namespace, a developer registers version 4 of
`postgres`, then version 2 of `catalog-api` requiring `postgres` version 4.
Making version 5 of `postgres` the default leaves that requirement intact.
Moving the API to version 5 of `postgres` requires a new API registration.

When an operation includes both jobs, the database must be ready before
the API starts. The API must stop before the database stops. These rules
specify ordering within the operation.

[ADR-0004 — Declare dependencies when registering a job version](../architecture/decisions/0004-dependencies-at-registration.md)

## Open questions

See [open product questions](open-questions.md) for unresolved lifecycle,
authorization, and dependency scenarios.
