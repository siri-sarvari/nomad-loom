# Technology stack

Nomad Loom is in technical exploration. **Support for multiple storage
backends is a design requirement.** The technologies below are provisional
choices for evaluation. The [job model](../product/job-model.md) describes
registry behavior. The Loom server topology remains open.

## Storage and deployment profiles

Operators should be able to select a supported storage backend through
deployment configuration without changing Loom's lifecycle logic. The first
release can implement one backend while preserving this boundary.

| Candidate | Deployment to evaluate | Key question |
| --- | --- | --- |
| SQLite | One active Loom server with durable local storage | Can operators restore service after losing the host? |
| Consul KV | An installation with an existing Consul cluster | Do record sizes, atomic updates, and write volume fit the cluster's limits and workload? |
| PostgreSQL | An installation with shared relational storage | Do concurrency and query needs justify operating a database service? |

### Storage interfaces

Define small Go interfaces around the operations each component needs as
the domain model becomes clearer. Keep SQL, key layouts, client types, and
backend-specific migrations inside adapters. Select adapters at startup.

Specify the behavior callers can rely on, including atomicity, consistency,
conflicts, and recovery after an interrupted write. For example, if two
workers try to advance the same operation from the same revision, only one
update should succeed. A SQL adapter could use a conditional update and a
Consul adapter could use compare-and-swap. Run the same contract tests
against each adapter to verify observable behavior.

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
| Server | Go modular monolith | Keep components separate within one deployable process. |
| Nomad integration | Nomad Go API client | Reuse existing job, allocation, and deployment APIs. |
| Configuration | HCL v2 alongside native Nomad jobspecs | Preserve familiar authoring tools while the Loom schema evolves. |
| Orchestration | Go dependency graph executor with durable progress | Allow independent branches to advance and interrupted operations to recover. |
| HTTP API | Go `net/http`, REST, JSON, OpenAPI | Give the CLI, UI, and external clients a common contract. |
| CLI | Cobra | Organize commands and flags consistently. |
| Web UI | React, TypeScript, Vite, server-sent events | Support interactive dependency views and live operation updates. |
| Observability | Go `log/slog` and Prometheus metrics | Expose structured diagnostics and operational signals. |
| Testing | Go tests, adapter contract tests, integration tests against Nomad | Check backend compatibility and actual scheduler behavior. |
| Distribution | Go `embed`, single binary, OCI image | Ship the UI with the server and avoid a separate frontend runtime. |
| Automation | GitHub Actions and GoReleaser | Automate checks and produce repeatable release artifacts. |

## Open decisions

- Derive required storage operations from the job model before
  choosing the first backend, drivers, and migration tools.
- Decide which deployment profiles to support initially and what recovery
  guarantees each must provide.
- Decide whether operators need a supported migration path between backends.
