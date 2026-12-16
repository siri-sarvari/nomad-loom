# Minimum viable release

The first release lets a team delegate the operation of interdependent
Nomad service jobs. A **developer** registers versions and declares
dependencies. An **operator** can bring the services up and down without
editing jobspecs or following a startup runbook.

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

## Operational constraints

- Keep definitions, dependency declarations, and defaults across Loom
  restarts. A stopped job remains registered even after Nomad removes
  its runtime record.
- Treat Nomad as authoritative for runtime state. Refreshing status
  must leave workloads and registered definitions untouched.
- Preserve the [storage boundary](../architecture/tech-stack.md#storage-interfaces)
  so a future deployment can use highly available storage. One durable
  backend is sufficient for the first release.

## Access control

Authenticate users and authorize Loom actions through both interfaces.
A developer can register a version while another user can start and stop
it without permission to register a replacement or change the default.

Loom must respect Nomad ACLs for every request it makes to Nomad.
A permitted action in Loom can still be denied by Nomad. Loom must
report that denial and must never retry with elevated privileges.

The [identity and credential model](open-questions.md#delegated-permissions)
remains open. Decide whose permissions Nomad evaluates before implementing
the integration. Keep the initial Loom permission model limited to the
actions needed for this workflow.

## Dependency orchestration

**In scope, interaction still open.** Developers declare prerequisites at
registration. Within an operation, Loom waits for prerequisites before
starting dependents and stops dependents first during shutdown.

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
Define the exact signals and timeout behavior during feature design.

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
workflows, automatic rollback, or remediation.

## Outside the release criteria

A CLI can ship independently. Evaluate other Nomad workload types after
service jobs. Multiple storage implementations and coordination between
multiple active Loom servers can wait.

The workflow must work with native jobspecs and without a separate
application entity. A template language, visual graph editor, searchable
execution history, and continuous enforcement of workload state are
outside the release criteria.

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
  defaults, and exact dependency references are intact.
- **Delegation.** A user with only start and stop permissions can operate
  an approved job. Both interfaces reject attempts by that user to register
  a replacement or change the default. A Nomad denial is visible in Loom.
- **Version selection.** Register a new version while an earlier one runs.
  Changing the default leaves the running version alone. After a stop,
  a start without a version uses the new default. An authorized explicit
  selection preserves that default.
- **Coordinated operation.** Bring up the ten jobs without manual sequencing.
  Both branches use the same database. Verify readiness before dependent
  jobs start and reverse dependency order during full shutdown.
- **Failure reporting.** Make storage unavailable. Loom identifies the
  failed operation and the blocked worker. Verify the Nomad link targets
  the correct job, or that Loom reports a submission error if no job exists.
- **Observation.** Stop a job directly in Nomad and refresh Loom. The job
  stays stopped and its registered definition remains available.
