# Minimum viable release

The first release lets a team delegate the operation of interdependent
Nomad service jobs. A **developer** registers versions and declares
dependencies. An **operator** can bring the services up and down without
editing jobspecs or following a startup runbook.

See the [open decisions and investigations](#open-decisions-and-investigations)
for unresolved MVP requirements.

## Development policy before the first release

Until the MVP ships, intermediate builds are for development only.
These requirements describe the release target. Implement and review
each increment against its issue and phase. Track remaining work and
development limitations in the relevant GitHub issues. Delegated
operation requires access controls to be in place.

Preserve correctness, security and data integrity in every increment.
Keep the implementation maintainable and the documented API in sync
with its handlers. Compatibility with earlier development builds is
optional unless explicitly required. Avoid adding compatibility code or
data migrations for hypothetical consumers. Follow
[ADR-0012](../architecture/decisions/0012-pre-mvp-schema.md) for development
databases.

Keep documentation proportional to the current development stage.
Defer all user-facing guides until the MVP is feature-complete and its
behavior has stabilized. This includes guides for developers registering
jobs and operators managing workloads.

During MVP development, maintain product specifications, architectural
decisions, engineering references, and a minimal contributor guide for
building and running Loom locally.

## Reference workflow

A photo library has ten service jobs. Each row lists the prerequisites
of the jobs in the first column. The example uses short names for the
exact versions registered by the developer.

| Jobs | Prerequisites |
| --- | --- |
| Database, cache, Photo Store, authentication | None |
| Catalog API | Database and cache |
| Gateway | Catalog API and authentication |
| Web | Gateway |
| Worker | Database and Photo Store |
| Scheduler | Worker |
| Reports | Scheduler |

On Monday, an operator needs Web and Reports. Both depend on the same
database. Loom coordinates startup so the operator does not have to issue
ten commands or remember the order. The catalog API can start as soon as
the database and cache are ready, even if Photo Store is still starting.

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

- List and inspect registered jobs and their versions.
- Accept native Nomad HCL jobspecs and optional variable values in a
  separate JSON object. Reject JSON jobspecs. Validate locally without
  requiring a running cluster. Reject malformed or structurally invalid
  definitions without partial writes. Validation cannot guarantee placement.
- Apply [target validation](../architecture/decisions/0023-registration-validation.md)
  at registration through both interfaces. Reject the registration on a
  Nomad validation error, authentication or permission failure, or an
  invalid response. Report a configuration or access problem
  separately from an invalid definition.
- Return Nomad warnings with a successful registration when there are
  no errors. Allow locally valid registration when integration is disabled
  or Nomad is unavailable and warn that the target check could not
  complete. A [confirmed credential failure](#operational-constraints)
  takes precedence over the outage exception while the failure is retained.
- Disable [filesystem functions](../architecture/decisions/0009-jobspec-evaluation.md)
  such as `file()` during HCL evaluation. Explain failures to the developer.
  Nomad still handles runtime templates and artifacts.
- Require source access to retrieve the exact original jobspec and all
  supplied variable values. Loom returns even sensitive values unmasked.
  Keep source and values out of listings, metadata and validation errors.
  See [jobspec portability](overview.md#portability).
- [Unregister a job](job-model.md#unregistration) only when unreferenced
  and confirmed absent, fully stopped or terminal with no active
  allocations and no possibility of automatic rescheduling. Zero running
  allocations alone is insufficient. Block removal when the runtime state
  cannot be verified or any version of another job refers to the target.
- Preserve immutable job versions. Validate that dependency references
  satisfy the [job model](job-model.md#reproducible-definitions-and-dependencies),
  including exact versions, namespace boundaries and conflict checks.

### Web interface

The [web interface specification](web-interface.md) defines the screens
and interactions for these release requirements.

- Developers can [review the evaluated target](web-interface.md#register-a-version)
  before registering a version, correct rejected inputs and
  [manage registered definitions](web-interface.md#manage-registered-definitions)
  from the browser.
- Users can search jobs by ID, filter by namespace and runtime status,
  and [inspect exact versions](web-interface.md#inspect-a-job). Show
  direct dependencies in both directions for each version, including
  historical versions. Distinguish selection from the default and
  identify the running version when known.
- Operators can select several jobs for one Run or Stop request and
  see live progress for each job without refreshing the page.
- Support all workflows on desktop, tablet and mobile in light and dark
  modes. Follow the [accessibility and interaction requirements](web-interface.md#interaction-across-screens)
  with WCAG 2.2 Level AA as the design target.

## Operational constraints

- Run one active Loom server with structured logging and separate
  liveness and readiness checks.
- Keep definitions, dependency declarations, and defaults across Loom
  crashes, restarts and release upgrades with storage intact. The
  [pre-MVP schema policy](../architecture/decisions/0012-pre-mvp-schema.md)
  excludes upgrades between development schemas. A stopped job remains
  registered even after Nomad removes its runtime record.
- Treat Nomad as authoritative for runtime state. Refreshing status
  must leave workloads and registered definitions untouched.
- Preserve the [storage boundary](../architecture/decisions/0007-replaceable-storage.md)
  so a future deployment can use highly available storage. The MVP
  requires one durable backend, [SQLite](../architecture/decisions/0008-sqlite-initial-backend.md).

### Recovery

Operators provide durable storage and maintain backups. A replacement
server must be able to use the surviving store. If storage is lost,
support a documented, tested manual restore from backup. Changes since
the last recoverable backup may be lost. Automatic failover is deferred.

### Server lifecycle

Validate configuration, initialize logging and open or initialize compatible
storage before starting components and accepting requests.
Reject unsupported deployment configurations at startup.
On a required startup failure, explain the error and exit with nonzero status.

An omitted Nomad address disables integration. With an address, require
an explicit authentication mode. Token mode requires a readable file
containing a token. Tokenless mode forbids a token file. Reject invalid
addresses at startup, including the optional Nomad UI address.
Follow the [Nomad credential policy](../architecture/decisions/0022-nomad-request-identity.md).

When a Nomad address is configured, require a nonblank, opaque string
in `nomad.cluster_epoch`. The operator chooses this non-secret value.
Keep it stable through normal restarts, upgrades and credential rotation.
Before reconnecting Loom after a cluster replacement, rollback or
incompatible restore of either system, choose a fresh value never used
with this registry. If continuity is uncertain, change the epoch.
Loom cannot reliably detect an undeclared replacement.

Changing the [cluster epoch](../architecture/decisions/0025-running-versions.md)
preserves registered definitions, versions, defaults and dependencies.
It invalidates earlier runtime evidence without changing workloads or
overriding the database's region restriction.

Do not require a live cluster to start Loom. A Nomad outage must leave
independent registry operations available. Report unavailability for
actions that require Nomad and recover when connectivity returns.

On termination, stop accepting requests, allow a bounded time for
in-flight requests to finish, safely interrupt remaining operations and
release resources. Shutting down Loom must never stop Nomad workloads.

Keep health responses minimal. Omit credentials, configuration and
internal diagnostics.

| Condition while reachable | `/health/live` | `/health/ready` |
| --- | --- | --- |
| Normal or Nomad unavailable with usable storage | 200 | 200 |
| Storage unavailable after startup | 200 | 503 |
| Shutting down | 200 | 503 |

The separate `/health/nomad` probe returns 200 when the configured region
has a reachable leader and the configured credential, if any, is accepted.
Return 503 when integration is disabled or those checks cannot be satisfied.
Within one Loom process, retain a confirmed credential rejection until
Nomad successfully authenticates the configured identity. Neither an
outage nor a successful leader check clears it. Report reachability and
its observation time separately from the retained failure and its time.

Restarting Loom clears this in-memory failure. If Nomad remains unreachable
after restart, locally valid registrations can proceed with the skipped
validation warning. A new rejection blocks registration again.

Report a denial specific to one action or namespace in that context.
It does not fail the global probe. Probe success says nothing about
individual jobs or permissions.

## Authorization

Authenticate users and authorize Loom actions through both interfaces.
A developer can register a version while another user can start and stop
it without permission to register a replacement or change the default.
Selecting an explicit version requires permission beyond starting the
default version.

Nomad applies its ACLs to [Loom's delegated identity](../architecture/decisions/0022-nomad-request-identity.md).
Report a cluster denial separately from a denial of the user's Loom
permissions. Never retry with elevated privileges.

Keep the initial Loom permission model limited to the actions needed for
this workflow. See the [open decisions](#open-decisions-and-investigations)
and the [permission scenarios](open-questions.md#permissions).

## Orchestration

Accept one or more jobs in a single Run or Stop request. Developers
declare prerequisites at registration. For coordinated execution, resolve
all direct and transitive prerequisites of the selected jobs. Include
each job once. Leave unrelated jobs untouched.

Detect and explain version conflicts before changing any workloads.
Compare each explicitly selected job's resolved version with every
dependency pin for that job. Reject the whole request if any versions
conflict or if an unselected prerequisite would replace a different
running version. Identify the conflicting requirements and the running
version when known.

When a selected job is also a prerequisite, apply the
[explicit Run rules](job-model.md#run-and-stop). Submit it once when
its own prerequisites are ready, even if it is already running. A
matching explicit selection may replace an identified running version.
Reuse a ready job without submission only when it is an unselected
prerequisite at the exact required version.

Independent branches can start in parallel. Wait for each job's own
prerequisites to be running and healthy at the required versions using
Nomad's signals. Submission acceptance alone is insufficient. Block
affected dependents on failure or timeout. Workload authors own
application-specific checks. Stop dependents first within the set of jobs
being stopped. The [open decisions](#open-decisions-and-investigations)
cover selection, readiness evidence and timeouts.

## Failure handling

Report the [latest standalone command](../architecture/decisions/0024-lifecycle-operations.md)
for each job separately from its deployment. A successful submission can
be followed by a failed deployment. If Loom loses confirmation, show
the uncertainty and require acknowledgement before another Run or Stop.
A client that loses its response must not automatically retry.

Show operation progress for each job. Distinguish successful actions,
failures, and jobs blocked by a failed prerequisite.
Preserve successful independent branches. For example, if Photo Store
fails after Web is ready, leave Web running. Identify Photo Store as
the failed job and explain why Worker, Scheduler and Reports are blocked.

After a Loom restart, show which actions completed, which failed and
which outcomes remain uncertain. Show current Nomad state separately
from the interrupted request's outcome. Do not automatically resume
the operation, replay uncertain actions or undo completed work.

When a Nomad UI address is configured and the job exists, link to that
job with its namespace and region. Otherwise omit the link. Explain
failures in Loom even when no link is available. Nomad controls access to
the destination.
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

Defer the following capabilities.

- **Registry.** Export fully resolved jobspecs, import existing Nomad
  jobs, delete individual versions or configure retention policies.
- **Operations.** Dedicated Restart, upgrade, rollback, scaling and
  runtime parameter overrides.
- **Dependencies.** Optional dependencies, custom readiness scripts and
  automatic conflict resolution.
- **Access control.** Multiple authentication providers, advanced policy
  inheritance, enterprise identity integrations and graphical permission
  administration.
- **Interface and deployment.** Interactive dependency visualization,
  advanced dashboards and advanced observability.
- **Recovery.** Automatic resumption of interrupted operations.

## Open decisions and investigations

Make these decisions and complete these investigations during MVP
development. Use the working interface from phase 4 and the
[ten-job reference workflow](#reference-workflow)
to evaluate which jobs to include in Run and Stop requests.

| Decision or investigation | When to address |
| --- | --- |
| [Starting prerequisites](open-questions.md#starting-dependencies) | After trying the initial lifecycle controls |
| [Stopping shared dependencies](open-questions.md#stopping-dependencies) | During orchestration design |
| [Readiness signals and timeouts](open-questions.md#readiness) | During orchestration design |
| [Job-level authorization](open-questions.md#job-level-authorization) | During authorization design |
| [Dependency permissions](open-questions.md#dependency-permissions) | During authorization and orchestration design |

## Delivery plan

This sequence is provisional. Each phase has a demonstrable outcome.
Test each phase as it lands.

| Phase | Outcome |
| --- | --- |
| 1. Project foundation and architecture | A contributor can run the service and verify its configuration and storage connection. |
| 2. Job registry and version management | A developer can register and retrieve durable versions through the API. |
| 3. Initial web interface | A developer can manage the registry and inspect exact dependencies in the browser without a Nomad connection. |
| 4. Nomad integration and lifecycle | An operator can start, stop, and inspect a single service from the browser and API. |
| 5. Authentication and authorization | Two users can exercise distinct permissions through both interfaces. |
| 6. Dependency orchestration | An operator can run the ten-job workflow and identify blocked work. |
| 7. Hardening and release readiness | A fresh installation passes the release checks below. |

Use the working interface from phase 4 to evaluate the open orchestration
choices before phase 6.

## Release acceptance criteria

**Release readiness.** Document the first supported API contract and
storage schema as baselines for future upgrades. Verify that documented
access controls are enforced and retire the temporary development policy
above before publishing the release.

Verify these outcomes against a Nomad cluster using the reference workflow.

- **Registration.** Register jobs through both interfaces. Confirm that
  registration starts nothing. Restart Loom and verify that the versions,
  defaults, and exact dependency references are intact. Verify that an
  unknown prerequisite version cannot become a registered dependency.
- **Validation.** Submit an invalid jobspec through each interface.
  Verify that Loom explains the error and creates no registered version.
  Repeat with a locally valid definition that the cluster rejects.
  Verify that access denial blocks registration, while an outage allows
  registration with a warning. Check that warnings reveal no job inputs.
- **Source retrieval.** Retrieve the original jobspec for an earlier
  version and verify that it matches the submitted file byte for byte.
  Verify supplied variable values separately, including exact numeric
  tokens, while allowing normalized JSON whitespace and line endings.
- **Unregistration.** Reject removal of a running job and of a stopped
  database referenced by another registered job. Unregister a stopped,
  unreferenced job and verify it disappears from the registry. Verify
  that a concurrent Run or a failed runtime check blocks removal.
- **Delegation.** A user with only start and stop permissions can operate
  an approved job. Both interfaces reject attempts by that user to register
  a replacement or change the default. A Nomad denial is visible in Loom.
- **Version selection.** Register a new version while an earlier one runs.
  Changing the default leaves the running version alone. After a stop,
  Run without a version uses the new default. Explicitly run a different
  version of the active service. Verify that Nomad receives the submission
  without a preceding Stop and the default stays unchanged. A user allowed
  to run only the default cannot select another version.
- **Discovery.** Search for a registered job, filter by namespace and
  runtime status and inspect its versions. Verify that both Worker and
  Catalog API list Database as a prerequisite and Database lists both
  as dependents. Make a second Database version the default and follow
  an existing prerequisite link. It must still open the version the consumer requires.
- **Browser access.** Complete registration and version inspection by
  keyboard. Verify that controls, errors and status remain accessible
  on narrow screens and in both color schemes.
- **Coordinated operation.** Select Web and Reports together. Bring up
  all ten jobs without manual sequencing. Watch per-job progress update
  live. Verify the database starts once and each dependent waits for
  readiness. Select all ten for one Stop and check reverse dependency order.
- **Reuse.** Repeat startup with the required database version already
  ready. Verify neither branch submits it. Then also select that database
  version explicitly. Verify one database submission and a readiness
  check before either branch proceeds.
- **Conflicts.** Try a coordinated Run with incompatible database
  requirements across branches. Then run a consumer whose prerequisite
  would replace a different running database version. Also select the
  consumer together with a database version that contradicts its pin.
  In each case verify Loom identifies the versions and changes no workloads.
- **Failure reporting.** With Web ready, make Photo Store unavailable
  during startup of the Reports branch. Verify Web stays available.
  Verify Loom identifies the failed operation and the blocked worker.
  With the UI address configured, verify that the link targets the
  correct job, namespace and region. Verify that Loom reports a submission
  error without a link if no job exists.
- **Interruption.** Restart Loom mid-operation with completed, failed
  and uncertain actions. Verify the operator can distinguish these
  outcomes from current Nomad state. Check that Loom issues no automatic
  retries, continuations or reversals.
- **Deployment.** Verify all three health probes and structured logs.
  Start Loom without Nomad and retrieve a registered job. Confirm that
  shutdown leaves running workloads untouched.
- **Recovery.** Start a replacement server with the surviving store.
  Then simulate storage loss and follow the documented restore procedure.
  Verify registered versions, defaults and dependencies at backup time.
- **Observation.** Stop a job directly in Nomad and refresh Loom. The job
  stays stopped and its registered definition remains available.
  During a rolling update, verify that running versions follow the
  allocations. Change the job externally and confirm that Loom reports
  [unidentified versions](job-model.md#running-versions-and-external-changes)
  without rewriting the registry. With one identified and one unidentified
  running allocation, verify Run is blocked and Stop requires confirmation.
  Change the Nomad job modification index before confirming. Verify Loom
  requests fresh confirmation without sending the Stop.
