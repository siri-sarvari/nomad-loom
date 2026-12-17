# Technology stack

The [MVP](../product/mvp.md) is in design. Only the accepted choices
below are committed for implementation.

## Accepted choices

One active server runs as a [modular monolith](decisions/0005-modular-monolith.md)
built in [Go](decisions/0006-go-backend.md). Follow the
[architecture principles](principles.md) and
[development workflow](../../CONTRIBUTING.md#development).

- **Configuration.** Use one HCL v2 file, conventionally `nomad-loom.hcl`,
  separate from job definitions. Accept an explicit path. Group
  [server settings](../../README.md#server-configuration) in optional,
  unlabeled `http`, `logging` and `storage` blocks. Keep the shared
  `drain_timeout` at the root. Apply defaults for omitted settings.
  Validate evaluated types before conversion and reject nulls, unknown
  fields and duplicate attributes or blocks. Restart to apply changes.
  Defer environment overrides, file merging and live reload.
- **HTTP.** Use `net/http` with a configurable address and port. Bind to
  `127.0.0.1` by default to limit exposure. Native TLS is deferred.
- **Logging.** Use `log/slog` on stderr. Default to JSON at INFO, with
  text output and DEBUG, INFO, WARN and ERROR levels available. Include
  relevant component, job, namespace, version and operation identifiers.
  Keep routine logs concise and reserve verbose diagnostics for DEBUG.
  Never log credentials, tokens, sensitive configuration or raw jobspecs.
  Leave collection and rotation to the deployment environment. Defer
  distributed tracing and audit logging.

## Interfaces

[SQLite](decisions/0008-sqlite-initial-backend.md) is the initial adapter.
Every backend must satisfy the [storage guarantees](decisions/0007-replaceable-storage.md).
For example, if two workers advance the same operation from one revision,
only one update can succeed. The adapter chooses how to enforce this.

The [SQLite adapter](../../internal/storage/sqlite) uses `database/sql`
with [modernc.org/sqlite](https://pkg.go.dev/modernc.org/sqlite) to keep
builds independent of cgo. It uses a single connection and an immediate
transaction to check and migrate the database before startup completes.
SQLite's [application_id and user_version pragmas](https://sqlite.org/pragma.html)
identify Loom files and track the schema version without a separate
migration dependency. See [storage configuration](../../README.md#sqlite-storage)
and [backup and restore](../../README.md#backup-and-restore).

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
| HTTP API | REST, JSON, OpenAPI | Give the CLI, UI, and external clients a common contract. |
| CLI | Cobra | Organize commands and flags consistently. |
| Web UI | React, TypeScript, Vite, server-sent events | Support interactive dependency views and live operation updates. |
| Observability | Prometheus metrics | Expose operational metrics. |
| Testing | Integration tests against Nomad | Check actual scheduler behavior. |
| Distribution | Go `embed`, OCI image | Ship the UI with the server and avoid a separate frontend runtime. |
| Automation | GoReleaser | Produce repeatable release artifacts. |

## Open decisions

- Decide whether operators need a supported migration path between backends.
