# Architecture principles

Loom runs as a [modular monolith](decisions/0005-modular-monolith.md).
These boundaries guide implementation without prescribing a package layout.

- **Separate operations from transport.** A handler translates requests
  and responses. Registration, Run and Stop must be testable without an
  HTTP server. Keep [single-job commands](decisions/0024-lifecycle-operations.md)
  independent of the caller and any subsequent readiness wait.
- **Keep business rules on the server.** All clients use the same
  [HTTP contract](../../api/openapi.yaml). The [browser](frontend.md#application-boundary)
  owns presentation and draft state. The server enforces permissions
  and validates each change independently of earlier client checks.
- **Separate reads from writes.** Navigation, inspection
  and refresh must never change registered definitions, start or stop
  workloads, or replay a write whose outcome is uncertain. See
  [runtime authority](decisions/0001-nomad-runtime-authority.md) and
  [client handling of writes](frontend.md#drafts-and-writes).
- **Keep storage replaceable.** Define small interfaces where callers
  need them. Select the adapter from configuration at startup. Keep
  queries, schema management, driver types and backend errors inside
  the adapter. Adding a backend must leave registry and operation logic
  unchanged. See the [storage guarantees](decisions/0007-replaceable-storage.md).
- **Isolate Nomad integration.** Keep client calls and client-specific
  types behind a boundary so tests can simulate Nomad responses locally.
  Construct one reusable client with the configured region and
  [installation identity](decisions/0022-nomad-request-identity.md).
  Keep the API address and credentials private. Build browser links
  only from the separately configured Nomad UI address.
  Loom checks jobspec structure locally without importing Nomad's agent.
  Nomad remains responsible for full validation, driver support and placement.
- **Keep coordination separate from storage.** Replicated storage alone
  cannot prevent conflicting requests to Nomad. Before supporting multiple
  active servers, define how workers acquire ownership of operations,
  respond to loss of ownership and reconcile uncertain outcomes with Nomad.
- **Keep observations separate from commands.** Share recent observations
  only across reads with the same target and access scope. Use fresh,
  exact reads for command safeguards and removal. Do not rely on a cached
  list, connectivity indicator or last command to authorize a change.
- **Give logs enough context to trace an operation.** Include relevant
  component, namespace, job, version and operation identifiers in structured
  logs. Keep routine entries concise and reserve verbose diagnostics for
  `DEBUG`.
- **Make dependencies explicit.** Pass dependencies to components at
  construction time. Avoid mutable globals and hidden initialization.

Introduce an interface when it protects a concrete boundary. A hypothetical
second implementation alone is insufficient reason to add one.
