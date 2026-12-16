# Architecture principles

Loom runs as a [modular monolith](decisions/0005-modular-monolith.md).
These boundaries guide implementation without prescribing a package layout.

- **Separate operations from transport.** A handler translates requests
  and responses. Registration rules must be testable without an HTTP server.
- **Keep storage replaceable.** Define small interfaces where callers
  need them. Select the adapter from configuration at startup. Keep
  queries, schemas, migrations, driver types and backend errors inside
  the adapter. Adding a backend must leave registry and operation logic
  unchanged. See the [storage guarantees](decisions/0007-replaceable-storage.md).
- **Isolate Nomad integration.** Keep client calls and client-specific
  types behind a boundary so tests can simulate Nomad responses locally.
- **Make dependencies explicit.** Pass dependencies to components at
  construction time. Avoid mutable globals and hidden initialization.

Introduce an interface when it protects a concrete boundary. A hypothetical
second implementation alone is insufficient reason to add one.
