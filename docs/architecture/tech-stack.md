# Technology stack

## Accepted choices

One active server runs as a [modular monolith](decisions/0005-modular-monolith.md)
built in [Go](decisions/0006-go-backend.md). The
[architecture principles](principles.md) define component boundaries.
See the [annotated configuration](../../nomad-loom.hcl.example) for server
settings, defaults and accepted values.

- **Configuration.** Loom uses a single HCL v2 file with related settings
  grouped in blocks, separate from job definitions. It supports an
  explicit file path and validates configuration at startup. Environment
  overrides, file merging and live reload are deferred.
- **HTTP.** Loom uses `net/http` and follows the
  [HTTP API conventions](api-conventions.md). The
  [handwritten Go handlers](decisions/0011-openapi-contract.md) implement
  the [OpenAPI contract](../../api/openapi.yaml). Native TLS is deferred.
- **Jobspecs.** Use Nomad's [jobspec2](https://pkg.go.dev/github.com/hashicorp/nomad/jobspec2)
  with filesystem access disabled for [registration and submission](decisions/0009-jobspec-evaluation.md).
  The standalone parser requires Nomad's HCL variant for its decoder and
  evaluation context. Server configuration shares this dependency.
- **Logging.** Loom uses `log/slog` on stderr. Include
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
The [job modification index](decisions/0010-job-modification-index.md)
check and the protected write belong in the same transaction.
Prerequisites must exist when registration commits. Incoming references
must block removal, even under concurrent writes.

The [SQLite adapter](../../internal/storage/sqlite) uses `database/sql`
with [modernc.org/sqlite](https://pkg.go.dev/modernc.org/sqlite) to keep
builds independent of cgo. It uses a single connection and an immediate
transaction to initialize empty databases from the embedded
[SQLite schema](../../internal/storage/sqlite/schema.sql). SQLite's
[application_id and user_version pragmas](https://sqlite.org/pragma.html)
identify Loom files and their schema version. See the
[pre-MVP schema policy](decisions/0012-pre-mvp-schema.md) for compatibility
and migration decisions. See [storage verification](../development/verification.md#verify-sqlite-schema-changes)
for schema and restore checks.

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
