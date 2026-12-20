# Open product questions

The [job model](job-model.md) records agreed behavior. The scenarios below
are unresolved. A **preference** records the direction favored in discussion.
A **proposal** is an option to evaluate. Neither commits Loom to a feature
or an MVP milestone.

When a decision is made, update the job model or relevant feature
specification and remove the resolved question here.

## Job identity

### Addressing job IDs through Nomad's HTTP API

How should Loom handle IDs that pass Nomad validation but are difficult
to address through its HTTP API? Before implementing workload operations,
verify against a running Nomad server that a request for the job
`catalog/versions` reaches that job instead of listing versions of `catalog`.

## Job versions

### Can a version be retired?

An old version may still be running, be the default, or be required by
another registered job. Should Loom allow blocking future starts while
retaining the definition? The MVP permits
[whole-job removal](mvp.md#registry) only for stopped, unreferenced jobs.

**Proposal.** Prevent deletion of running, default, and referenced versions.
Consider how a developer could withdraw a vulnerable version without
silently changing another job's requirements.

## Jobspec inputs after the MVP

### Should Loom accept supplementary files?

Could a version retain a self-contained bundle or use client-side
evaluation while preserving
[native evaluation](../architecture/decisions/0009-jobspec-evaluation.md)
without exposing the server filesystem?

### Should Loom resolve variable values at submission time?

Which sources could supply values, who could change them, and how would a
developer reproduce a previous submission?

## Start and restart

### Which version should Restart run?

Version 1 is running when the developer makes version 2 the default. A
separate Stop and Start would select version 2.

**Preference.** Restart would keep version 1 so that routine maintenance
does not unexpectedly deploy a release. Should moving a running job to
another version require an explicit upgrade operation?

### What happens on repeated requests?

If the requested version is already running, should Start report success
or reject the request? If a batch job already completed, would Start
request a new execution?

## Permissions

### Job-level authorization

Should Loom restrict actions to particular jobs? For example, could an
operator have permission to start Web but not Reports?

### Nomad request identity

Whose identity and credentials should Nomad evaluate for Loom requests?
The [MVP](mvp.md#authorization) must respect Nomad ACLs. Should requests
use the operator's own Nomad identity or an explicitly delegated identity?
How can the chosen approach preserve
[Loom's separation of permissions](job-model.md#delegated-permissions)?

### Dependency permissions

An operator may start the catalog API but lacks permission to start its
database. If the database is stopped, may Loom start it on the operator's
behalf? If it is already ready, what permission does the operator need
to reuse it? Which database details may the operator inspect through
the dependent job?

### Permissions for running versions

An operator can restart a job but cannot select version 1 for a fresh
start. Can they restart it while version 1 is running?

**Proposal.** Allow Restart to preserve the running version without
granting permission to select it again after Stop.

### Permissions after the MVP

Should Loom authorize resolved jobspec export, scaling and runtime
parameter overrides independently?

## Starting dependencies

A developer registers the API with an exact database version. If that
version is stopped, should Start include it automatically or ask the
operator to include it? Should Loom instead explain what must be
started first? Should the operator be able to choose?

## Stopping dependencies

In the [reference workflow](mvp.md#reference-workflow), Web and Reports
share a database. When an operator stops Web while Reports still needs
the database, which prerequisites should also stop?

The Catalog API and Worker both depend directly on the database.
Should stopping the Catalog API leave the database running? Should a
request to stop the database be blocked or offer to stop both dependents
first? If Worker fails to stop, should the database stay up?

## Readiness and recovery

### Readiness

Which Nomad health signals establish readiness? How should timeouts
work while waiting for a prerequisite, and should they be configurable?

The API needs a database that accepts connections. A worker also needs a
particular schema. Should readiness belong to the database or to each
dependency declaration? When does successful completion of a batch job
satisfy a prerequisite?

### Retry after the MVP

The database starts, the API fails, and a worker is still waiting for
storage. Which jobs should keep running? What should a dedicated retry
do after a timeout or interrupted operation?

## Changes outside Loom

### What can an operator do after an external edit?

A status refresh leaves both the workload and registered definitions
untouched. If Loom cannot identify the running version, should the next
Start be blocked, require confirmation, or allow an authorized user to
register the external definition as a new version? Should a developer also
be able to import a job that has never been registered in Loom?

## Loom server

### Which HTTP and health-check timeouts should operators control?

During API design and hardening, consider how request sizes, response
durations, streaming, proxies and storage latency affect timeout choices.

### How should Loom establish storage readiness under load?

When building the registry and job operations, compare active write
probes, cached health observations and the outcomes of recent application
transactions. How should Loom balance check frequency and storage
contention against the time it takes to detect failures and recognize
recovery?
