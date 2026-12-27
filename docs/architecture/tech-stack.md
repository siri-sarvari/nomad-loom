# Technology stack

The accepted stack includes technologies selected for planned work.
The [architecture principles](principles.md) define component boundaries.
Linked decision records explain the choices and trade-offs.

## Accepted choices

### Server

| Technology | Role and scope |
| --- | --- |
| [Go](decisions/0006-go-backend.md) | Server and operation coordination in a [modular monolith](decisions/0005-modular-monolith.md) with one active server. |
| Nomad's HCL v2 variant | Shared by jobspec evaluation and [server configuration](../../nomad-loom.hcl.example). Configuration uses one file separate from job definitions. Environment overrides, merging and live reload are deferred. |
| `log/slog` | Structured diagnostics on stderr. Exclude credentials, sensitive configuration and job inputs. The deployment environment handles collection and rotation. Tracing and audit logging are deferred. |

### Interfaces

| Technology | Role and scope |
| --- | --- |
| Go `net/http` | Serve the business API, health endpoints and embedded web interface. Native TLS termination for incoming requests is deferred. |
| [OpenAPI](../../api/openapi.yaml) | Shared business API contract for [handwritten Go handlers](decisions/0011-openapi-contract.md) and [generated browser types](decisions/0016-browser-api-client.md). See the [HTTP conventions](api-conventions.md). |
| Nomad Go API client | Server-side validation, submission and runtime reads under the [delegated identity](decisions/0022-nomad-request-identity.md). Keep Nomad-specific types inside the adapter. |
| Nomad `jobspec2` | [Local evaluation](decisions/0009-jobspec-evaluation.md) of native HCL and separate JSON variables for [registration review](decisions/0015-registration-review.md), registration and submission. |
| [SQLite](decisions/0008-sqlite-initial-backend.md) | Initial [registry backend](decisions/0007-replaceable-storage.md). Migration between backends remains undecided. See [concurrent edits](decisions/0010-job-modification-index.md) and [schema compatibility](decisions/0012-pre-mvp-schema.md). |
| Go `database/sql` and `modernc.org/sqlite` | SQL access within the SQLite adapter without requiring cgo. |

### Frontend

| Technology | Role and scope |
| --- | --- |
| [React](decisions/0013-browser-application.md) | Render the single-page application and manage local interaction state. |
| [React Router](decisions/0014-browser-identity.md) | Browser history and navigation. Parse the escaped pathname independently and verify exact identity on upgrades. |
| TypeScript in strict mode | Type checking for browser components, application logic and tests. |
| [Material UI](decisions/0018-interface-components.md) and Emotion | Shared controls and centralized styling for light and dark themes. |
| [CodeMirror 6](decisions/0018-interface-components.md) | Editing and read-only previews through the shared Loom editor. |
| [openapi-typescript](decisions/0016-browser-api-client.md) | Generate TypeScript path and schema types for the browser API module. |
| [lossless-json](decisions/0019-browser-inputs.md) | Preserve numeric values in developer-supplied variables during evaluation, registration, source retrieval and export. |

### Build and distribution

| Technology | Role and scope |
| --- | --- |
| Node.js and npm | Frontend development, dependency management, builds and tests. |
| [Vite](decisions/0017-embedded-interface.md) | Frontend development server and production asset build. |
| [Go `embed`](decisions/0017-embedded-interface.md) | Package the web interface and its runtime assets in the Loom executable while preserving independent Go builds. |

### Nomad development and verification

Use Docker Compose for a local sandbox with one server and one client.
Start the client after leader election. Run both as non-root with
project-owned volumes, dynamic loopback ports and no privileged mode,
added capabilities, host bind mounts or container engine socket.
Use only trusted synthetic fixtures. The `raw_exec` driver gives workloads
the client's own privileges and access to its data.

Opt-in integration tests exercise a real Nomad cluster using the same
topology in a fresh, isolated Compose project. Teardown owns only that
project. Preserve interactive experiments across test runs. Routine
verification stays independent of a running cluster.

### Frontend quality tools

| Technology | Role and scope |
| --- | --- |
| Prettier | Frontend formatting. |
| ESLint, typescript-eslint and React Hooks rules | Static checks for TypeScript, React hooks and module boundaries. |
| Vitest | Test runner for frontend logic and components. |
| React Testing Library | Component interactions and observable behavior. |
| Playwright | Browser workflows against the embedded application in Chromium, Firefox and WebKit. |
| axe-core | Automated accessibility checks in browser tests. |

## Conditional frontend choices

| Candidate | Intended scope and adoption condition |
| --- | --- |
| openapi-fetch | HTTP transport inside the [browser API module](decisions/0016-browser-api-client.md), subject to integration tests with Go handlers for exact paths, lossless inputs and response handling. |

## Provisional technology choices

| Candidate | Intended scope |
| --- | --- |
| Go dependency graph executor | Orchestration with durable operation progress. |
| Cobra | CLI commands and flags. |
| Server-sent events | Live operation updates in the web interface. |
| Prometheus | Operational metrics. |
| Read-only Nomad event-stream consumer | [Persistent execution history](../product/overview.md#persistent-execution-history) beyond Nomad garbage collection. |
| OCI image | Container distribution of Loom. |
| GoReleaser | Release artifact automation. |
