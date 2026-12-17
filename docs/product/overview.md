# Product overview

Nomad Loom aims to separate defining a HashiCorp Nomad job from operating
it. Operators can run a job without permission to edit its definition.
Teams can register a standalone job or declare dependencies without
first defining an application.

The project is in technical exploration. This document describes intended
behavior. See the [job model](job-model.md) for agreed rules and
[open product questions](open-questions.md) for scenarios under discussion.

## Operating a registered job

Imagine a team that uses a test database only during working hours.

1. A developer registers a native `postgres.nomad` jobspec with Loom.
   The first version becomes the default. Nothing starts.
2. An operator selects the job in Loom and requests a start. Loom submits
   the default version to Nomad. The operator needs no local copy of the
   jobspec or knowledge of HCL.
3. The operator stops the database on Friday. The definition remains
   available in Loom even after Nomad removes its record of the stopped job.
4. On Monday, the operator starts the job again. If the developer has
   changed the default, the new default runs. Merely registering another
   version leaves the default unchanged.

### Portability

Developers can retrieve the original jobspec for any registered version,
including its variable declarations and references. Exporting a fully
resolved `.nomad` file is outside the [MVP scope](mvp.md).

## Coordinating several jobs

In a photo library, the catalog API needs PostgreSQL to accept connections.
A thumbnail worker also needs access to image storage. The developer
registers the database and storage jobs first, then declares the exact
versions each consumer requires when registering the API and worker.

Loom can start the database and storage in parallel when starting all four.
The API can start as soon as the database is ready. If storage remains
unavailable, the operator should see why the worker is blocked.

When stopping all four, the API and worker stop before the database.
The worker also stops before storage. These ordering rules leave open
which other jobs a request to stop one job should include.

## What operators should see

Through a web interface or API, operators should be able to request
starts, stops, and restarts, inspect job health, and see an operation's
progress. After a partial failure, they should be able to tell what
completed, what failed, and what remains blocked.

If Loom restarts mid-operation, the [MVP](mvp.md#failure-handling)
requires it to show which actions completed, which failed, and which
outcomes remain uncertain, separately from current Nomad state. Loom
must not automatically resume the operation, replay uncertain actions,
or undo completed work. Dedicated retry workflows are outside the MVP.
[What to retry](open-questions.md#readiness-and-recovery) remains open.

Nomad reports what is running. Loom should refresh its view without
automatically undoing external changes or rewriting registered versions.
For example, a job stopped directly in Nomad stays stopped when an
operator checks its status in Loom.

## Capabilities under consideration

### Jobspec modularization

Teams often repeat the same prestart task, logging configuration, sidecar,
or service definition across jobs. Reusable, parameterized components could
let developers maintain a shared definition and supply job-specific values
where needed. The project will evaluate existing tools and libraries before
choosing a composition mechanism or configuration language.

#### Reconsider alongside modularization

If Loom introduces reusable components or custom templates, revisit
[resolved jobspec export](#portability) so developers can run the
resulting jobspec directly in Nomad without Loom.

### Persistent execution history

Operators troubleshooting an incident may need information after Nomad has
garbage-collected the relevant records. A searchable timeline could connect
operator requests with job deployments, evaluations, allocations,
scheduling failures, task failures, and restarts.

One approach to investigate is a read-only component that consumes Nomad's
event stream and stores records according to configurable retention policies.

## Scope and design principles

- **Keep Nomad responsible for execution.** Nomad schedules and places
  workloads, manages allocations, and runs tasks. Loom coordinates explicit
  requests across registered jobs.
- **Keep services resilient.** A dependency can fail after startup.
  Applications still need to handle runtime failures, and Nomad lifecycle
  hooks remain useful within a job.
- **Keep runtime decisions separate from releases.** Definitions may live
  in Git. Operators should be able to leave a job stopped without
  changing its definition. Continuous reconciliation from Git is outside
  the core scope.
- **Leave business operations to the application.** Loom can start a
  thumbnail worker. The photo library decides which images to process.
- **Build incrementally.** Validate needs across deployments, reuse
  existing tools where practical, and consider contributing improvements
  upstream before adding new components.
