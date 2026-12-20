# Technology stack

The [MVP](../product/mvp.md) is in design. Only the accepted choices
below are committed for implementation.

## Accepted choices

One active server runs as a [modular monolith](decisions/0005-modular-monolith.md)
built in [Go](decisions/0006-go-backend.md). Follow the
[architecture principles](principles.md) and
[development workflow](../development/workflow.md).

- **Configuration.** Use one HCL v2 file, conventionally `nomad-loom.hcl`,
  separate from job definitions. Group related settings in blocks. Accept
  an explicit path, apply defaults and validate settings before startup.
  Restart to apply changes. Defer environment overrides, file merging and
  live reload.
- **HTTP.** Use `net/http` with a configurable address and port. Bind to
  `127.0.0.1` by default to limit exposure. Native TLS is deferred.
  Follow the [HTTP API conventions](api-conventions.md). Verify handwritten
  Go handlers against [OpenAPI](decisions/0011-openapi-contract.md) in CI.
- **Jobspecs.** Use Nomad's [jobspec2](https://pkg.go.dev/github.com/hashicorp/nomad/jobspec2)
  with filesystem access disabled for [registration and submission](decisions/0009-jobspec-evaluation.md).
  The standalone parser requires Nomad's HCL variant for its decoder and
  evaluation context. Server configuration shares this dependency. Run
  both configuration and jobspec tests when updating it.
- **Logging.** Use `log/slog` on stderr. Default to JSON at INFO, with
  text output and DEBUG, INFO, WARN and ERROR levels available. Include
  relevant component, job, namespace, version and operation identifiers.
  Keep routine logs concise and reserve verbose diagnostics for DEBUG.
  Never log credentials, tokens, sensitive configuration or raw jobspecs.
  Leave collection and rotation to the deployment environment. Defer
  distributed tracing and audit logging.

## Interfaces

The [Nomad integration](../../internal/nomad) evaluates native HCL with
separate JSON variable values and jobspec defaults. It returns only the
effective namespace, job ID and region to the registry. The parser handles
syntax, decoding, variable checks and expressions. Loom enforces the
[single-region service job scope](../product/mvp.md#release-requirements)
and checks job identity, datacenter names, task groups, counts, task names
and driver presence. These local checks avoid importing Nomad's agent.
Nomad remains responsible for full validation, driver support and placement.

[SQLite](decisions/0008-sqlite-initial-backend.md) is the initial adapter.
Every backend must satisfy the [storage guarantees](decisions/0007-replaceable-storage.md).
Check the [job modification index](decisions/0010-job-modification-index.md)
in the same transaction as the protected write. Check prerequisites when
committing registration and incoming references when removing a job.
Concurrent writes must never leave a dangling reference.

The [SQLite adapter](../../internal/storage/sqlite) uses `database/sql`
with [modernc.org/sqlite](https://pkg.go.dev/modernc.org/sqlite) to keep
builds independent of cgo. It uses a single connection and an immediate
transaction to initialize empty databases from the embedded
[SQLite schema](../../internal/storage/sqlite/schema.sql). SQLite's
[application_id and user_version pragmas](https://sqlite.org/pragma.html)
identify Loom files and their schema version. During
[pre-MVP development](decisions/0012-pre-mvp-schema.md), edit the schema
in place and increment `schemaVersion` in the
[adapter](../../internal/storage/sqlite/sqlite.go) whenever existing
databases would become incompatible. Test fresh initialization, reopening
and rejection of incompatible files with `go test ./internal/storage/...`.
See [storage configuration](../../nomad-loom.hcl.example) and
[restore checks](../development/verification.md#verify-database-restores).

### Availability and coordination

Treat distributed coordination as a separate capability. Replicated
storage alone cannot prevent two Loom servers from submitting conflicting
requests to Nomad. Before supporting multiple active servers, define how
workers establish ownership, handle lost ownership, and reconcile uncertain
outcomes with Nomad. Reject unsupported deployment configurations at startup.

Evaluate searchable execution history separately if it enters scope. Its
retention, query, and write requirements may warrant a different store.

## Provisional technology choices

| Area | Candidate | Rationale |
| --- | --- | --- |
| Nomad integration | Nomad Go API client | Reuse existing job, allocation, and deployment APIs. |
| Orchestration | Go dependency graph executor with durable progress | Allow independent branches to advance and interrupted operations to recover. |
| CLI | Cobra | Organize commands and flags consistently. |
| Web UI | React, TypeScript, Vite, server-sent events | Support interactive dependency views and live operation updates. |
| Observability | Prometheus metrics | Expose operational metrics. |
| Testing | Integration tests against Nomad | Check actual scheduler behavior. |
| Distribution | Go `embed`, OCI image | Ship the UI with the server and avoid a separate frontend runtime. |
| Automation | GoReleaser | Produce repeatable release artifacts. |

## Open decisions

- Decide whether operators need a supported migration path between backends.
