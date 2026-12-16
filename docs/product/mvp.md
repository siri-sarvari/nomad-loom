# Minimum viable release

**Draft scope.** A developer registers interdependent Nomad service jobs.
An operator can start and stop the jobs without editing jobspecs or
manually working through a ten-job startup sequence. If a job fails,
the operator can identify it in Loom and open it in Nomad.

## Release requirements

- Support service jobs in one Nomad cluster and one configured region.
  Use the namespace and job ID to identify each registered job.
- Provide an HTTP API and a web interface. Developers can register native
  jobspecs through either interface, declare exact dependency versions,
  and designate a default version. Registration starts nothing.
- Let operators inspect status and request starts and stops. Follow the
  [job model](job-model.md) for version selection, dependency ordering,
  and the limit of one independently active version per job.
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

Show which jobs completed, which failed, and which remain blocked.
For example, if storage fails and a worker depends on it, identify
storage as the failure and explain why the worker could not start.

Link to the affected job in the Nomad UI when it exists, preserving
its namespace and region. If submission failed before Nomad created a
job, show the error in Loom. Nomad controls access to the
destination. A Loom operator may need a Nomad administrator to resolve
the issue. Refreshing status in Loom after the fix leaves workloads and
registered definitions untouched.

The MVP does not require in-app troubleshooting, dedicated retry
workflows, automatic rollback, or remediation.

## Outside the release criteria

A CLI can ship independently. Evaluate other Nomad workload types after
service jobs. Multiple storage implementations and coordination between
multiple active Loom servers can wait.
