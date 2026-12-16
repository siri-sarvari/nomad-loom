# Minimum viable release

The first release lets a team delegate the operation of interdependent
Nomad service jobs. A **developer** registers versions and declares
dependencies. An **operator** can bring the services up and down without
editing jobspecs or following a startup runbook.

The [scope proposals](#proposals) still need a release decision.
The acceptance criteria cover the agreed workflow.

## Reference workflow

A photo library has ten service jobs. Each row lists the prerequisites
of the jobs in the first column. The example uses short names for the
exact versions registered by the developer.

| Jobs | Prerequisites |
| --- | --- |
| Database, cache, storage, authentication | None |
| Catalog API | Database and cache |
| Gateway | Catalog API and authentication |
| Web | Gateway |
| Worker | Database and storage |
| Scheduler | Worker |
| Reports | Scheduler |

On Monday, an operator needs Web and Reports. Both depend on the same
database. Loom coordinates startup so the operator does not have to issue
ten commands or remember the order. The catalog API can start as soon as
the database and cache are ready, even if storage is still starting.

On Friday, the operator shuts down the full environment. Both the worker
and the catalog API must stop before the database. All ten registrations
remain available for the next start.

## Release requirements

- Support service jobs in one Nomad cluster and one configured region.
  Use the namespace and job ID to identify each registered job.
- Provide an HTTP API and a web interface. Developers can register native
  jobspecs through either interface, declare exact dependency versions,
  and designate a default version. Registration starts nothing.
- Let operators inspect status and request starts and stops. Follow the
  [job model](job-model.md) for version selection, dependency ordering,
  and the limit of one independently active version per job.

### Registry

- Validate native jobspecs before registration. Reject malformed or
  structurally invalid definitions. Passing validation does not guarantee
  that Nomad can place or run the job.
- For each registered version, let authorized users retrieve original
  source and export a resolved jobspec usable independently of Loom.
  See [jobspec portability](overview.md#portability).
- Unregister jobs only when stopped and unreferenced. A reference from
  any registered version of another job prevents removal, even when
  that version is no longer the default.
- Preserve immutable job versions. Validate that dependency references
  identify previously registered versions and form an acyclic graph.
  Version ranges cannot replace exact references.

## Operational constraints

- Keep definitions, dependency declarations, and defaults across Loom
  restarts. A stopped job remains registered even after Nomad removes
  its runtime record.
- Treat Nomad as authoritative for runtime state. Refreshing status
  must leave workloads and registered definitions untouched.
- Preserve the [storage boundary](../architecture/tech-stack.md#interfaces)
  so a future deployment can use highly available storage. One durable
  backend is sufficient for the first release.

## Authorization

Authenticate users and authorize Loom actions through both interfaces.
A developer can register a version while another user can start and stop
it without permission to register a replacement or change the default.
Selecting an explicit version requires permission beyond starting the
default version.

Loom must respect Nomad ACLs for every request it makes to Nomad.
A permitted action in Loom can still be denied by Nomad. Loom must
report that denial and must never retry with elevated privileges.

The [identity and credential model](open-questions.md#permissions)
remains open. Decide whose permissions Nomad evaluates before implementing
the integration. Keep the initial Loom permission model limited to the
actions needed for this workflow. Decide during MVP development whether
to restrict actions to particular jobs. The granularity of those rules
can evolve within the MVP.

## Orchestration

**In scope, interaction still open.** Developers declare prerequisites at
registration. Within an operation, independent branches can start in
parallel. Each job waits only for its own prerequisites to become ready.
Stop dependents first during shutdown.

Revisit the following choices after trying the first working job list
and lifecycle controls, before finalizing the MVP workflow.

- Can an operator select several jobs and issue one request? This is the
  preferred direction. Try selecting Web and Reports with a shared database.
- If the database is stopped, should Start include it automatically or
  ask the operator to include it? What if permission is missing?
- When stopping Web, which jobs should be included if Reports still
  needs the database?

Evaluate the workflow against the ten-job scenario. Operators should
not need to issue ten separate commands or remember dependency order.
Nomad-reported health is the starting point for the readiness discussion.
Define the exact signals and whether readiness timeouts are configurable
during feature design.

## Failure handling

Show operation progress for each job. Distinguish successful actions,
failures, and jobs blocked by a failed prerequisite.
For example, if storage fails and a worker depends on it, identify
storage as the failure and explain why the worker could not start.

Link to the affected job in the Nomad UI when it exists, preserving
its namespace and region. If submission failed before Nomad created a
job, show the error in Loom. Nomad controls access to the destination.
An operator may need a Nomad administrator to resolve the issue.

The MVP does not require in-app troubleshooting, dedicated retry
workflows, configurable retry strategies, automatic rollback, or remediation.

## Outside the release criteria

A CLI may ship with the MVP but cannot block release. Evaluate other
Nomad workload types after service jobs. Multiple storage implementations,
high availability for Loom, and distributed coordination can wait.

The workflow must work with native jobspecs and without a separate
application entity. Jobspec modularization, a template language, a visual
graph editor, searchable execution history, and continuous enforcement
of workload state or dependency health are outside the release criteria.

Individual version deletion and configurable retention policies can wait.

## Proposals

These remaining proposals need a release decision. Neither column sets
a release requirement.

| Area | Proposed for the MVP | Proposed for later |
| --- | --- | --- |
| Registry | List and inspect registered jobs. | Import existing Nomad jobs. |
| Operations | — | Dedicated Restart, upgrade, rollback, scaling, and runtime parameter overrides. |
| Dependencies | Resolve transitive prerequisites for selected jobs. Reuse ready prerequisites at the exact required version. Detect and explain version conflicts. | Optional dependencies, custom readiness scripts, and automatic conflict resolution. |
| Access control | See [authorization](#authorization) for the open decision on job permissions. | Multiple authentication providers, advanced policy inheritance, enterprise identity integrations, and graphical permission administration. |
| Web interface | Search and filter the job list, inspect dependencies, and see live progress updates. | Interactive dependency visualization and advanced dashboards. |
| Failure handling | Preserve successful independent branches and handle interrupted operations safely. | — |
| Deployment | Run one active Loom server with structured logging and a health endpoint. | Advanced observability. |

Use the working product to evaluate these cases alongside the
[orchestration choices](#orchestration).

- If the shared database is already ready, can both branches reuse it?
  If the running version differs, what should the operator see?
- If storage fails, can Web stay available while Worker, Scheduler, and
  Reports remain blocked?
- If Loom restarts during startup, how can the operator tell which
  actions completed and which outcomes are uncertain?

## Delivery plan

This sequence is provisional. Each phase has a demonstrable outcome.
Resolve the Nomad credential model before connecting to Nomad and test
each phase as it lands.

| Phase | Outcome |
| --- | --- |
| 1. Project foundation and architecture | A contributor can run the service and verify its configuration and storage connection. |
| 2. Job registry and version management | A developer can register and retrieve durable versions through the API. |
| 3. Initial web interface | A developer can register a job in the browser and inspect its versions. |
| 4. Nomad integration and lifecycle | An operator can start, stop, and inspect a single service from the browser and API. |
| 5. Authentication and authorization | Two users can exercise distinct permissions through both interfaces. |
| 6. Dependency orchestration | An operator can run the ten-job workflow and identify blocked work. |
| 7. Hardening and release readiness | A fresh installation passes the release checks below. |

Use the working interface from phase 4 to evaluate the open orchestration
choices before phase 6. Earlier increments are for development. Delegated
operation requires access controls to be in place.

## Release acceptance criteria

Verify these outcomes against a Nomad cluster using the reference workflow.

- **Registration.** Register jobs through both interfaces. Confirm that
  registration starts nothing. Restart Loom and verify that the versions,
  defaults, and exact dependency references are intact. Verify that an
  unknown prerequisite version cannot become a registered dependency.
- **Validation.** Submit an invalid jobspec through each interface.
  Verify that Loom explains the error and creates no registered version.
- **Portability.** Retrieve the original source for an earlier version.
  Compare it with the submitted file and verify that Nomad can validate
  the resolved export without Loom.
- **Unregistration.** Reject removal of a running job and of a stopped
  database referenced by another registered job. Unregister a stopped,
  unreferenced job and verify it disappears from the registry.
- **Delegation.** A user with only start and stop permissions can operate
  an approved job. Both interfaces reject attempts by that user to register
  a replacement or change the default. A Nomad denial is visible in Loom.
- **Version selection.** Register a new version while an earlier one runs.
  Changing the default leaves the running version alone. After a stop,
  a start without a version uses the new default. An authorized explicit
  selection preserves that default. A user allowed to start only the
  default cannot select another version.
- **Coordinated operation.** Bring up the ten jobs without manual sequencing.
  Both branches use the same database. Verify readiness before dependent
  jobs start and reverse dependency order during full shutdown.
- **Failure reporting.** Make storage unavailable. Loom identifies the
  failed operation and the blocked worker. Verify the Nomad link targets
  the correct job, or that Loom reports a submission error if no job exists.
- **Observation.** Stop a job directly in Nomad and refresh Loom. The job
  stays stopped and its registered definition remains available.
