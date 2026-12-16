# Nomad Loom

Nomad Loom is an open-source project that aims to let operators manage a
collection of HashiCorp Nomad jobs as one application. Developers define
which jobs belong together and when each is ready. Operators decide when to
start, stop, or restart the application.

The project is in technical exploration. This document describes intended
behavior. Jobspec reuse and persistent execution history are still under
consideration.

## Motivation

When a team delivers software that runs on Nomad, the people who operate
it may have little experience with Nomad or HCL. Starting the software may
require them to submit several jobs, check that each dependency is ready,
and decide what to do if a step fails.

Loom's central idea is that **an application remains registered even when
all its jobs are stopped**. An operator should be able to start the same
version again without a new software release or Git commit.

## How an application would work

Consider two jobs in a photo library. The catalog API needs PostgreSQL
to accept connections before the API starts.

1. A developer registers `postgres.nomad` and `catalog-api.nomad` as one application,
   declares the dependency, and defines how to check database readiness.
   Registration leaves the application stopped.
2. An operator starts the application. Loom submits the PostgreSQL job to
   Nomad and waits for the readiness check to pass.
3. Once PostgreSQL is ready, Loom submits the catalog API job. If the
   check times out, Loom shows the operator why the API is blocked.
4. When the operator stops the application, Loom stops the catalog API
   before PostgreSQL. The application definition remains available for the
   next start.

The same pattern applies to a QA environment used during a test cycle or
a demonstration environment that stays stopped between sessions.

## Core capabilities

### Application registry and lifecycle

Developers should be able to register versioned application definitions
that include jobs, configuration, and dependencies. Registering a version
and starting it are separate operations.

Operators should be able to use a web interface or API to start, stop,
and restart an application, inspect its health, and see the progress and
outcome of a lifecycle operation.

### Dependency management

Developers should be able to declare a dependency graph across jobs and
specify the readiness conditions that allow dependent jobs to start.
Independent jobs can start in parallel. Each job waits only for its own
dependencies.

For example, the catalog API can start as soon as PostgreSQL is ready,
even if a thumbnail worker is still waiting for image storage.

During shutdown, dependents should stop before the services they rely on.
If an operation fails partway through, Loom should show what completed,
what failed, and what remains blocked so operators can recover. The exact
recovery behavior is an open design question.

## Capabilities under consideration

### Jobspec modularization

Teams often repeat the same prestart task, logging configuration, sidecar,
or service definition across jobs. Reusable, parameterized components could
let developers maintain a shared definition and supply job-specific values
where needed. The project will evaluate existing tools and libraries before
choosing a composition mechanism or configuration language.

### Persistent execution history

Operators troubleshooting an incident may need information after Nomad has
garbage-collected the relevant records. A searchable timeline could connect
application operations with job deployments, evaluations, allocations,
scheduling failures, task failures, and restarts.

One approach to investigate is a read-only component that consumes Nomad's
event stream and stores records according to configurable retention policies.

## Scope and design principles

- **Keep Nomad responsible for execution.** Nomad schedules and places
  workloads, manages allocations, and runs tasks. Loom coordinates jobs
  at the application level.
- **Keep services resilient.** A dependency can fail after startup.
  Applications still need to handle runtime failures, and Nomad lifecycle
  hooks remain useful within a job.
- **Keep runtime decisions separate from releases.** Definitions may live
  in Git. Operators should be able to leave an application stopped without
  changing its definition. Continuous reconciliation from Git is outside
  the core scope.
- **Leave business operations to the application.** Loom can start a
  thumbnail worker. The photo library decides which images to process.
- **Build incrementally.** Validate needs across deployments, reuse
  existing tools where practical, and consider contributing improvements
  upstream before adding new components.
