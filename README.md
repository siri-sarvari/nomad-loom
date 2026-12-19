# Nomad Loom

Nomad Loom is an open-source project that aims to let operators start and
stop HashiCorp Nomad jobs without needing the jobspec or permission to edit
it. Developers register job versions and declare their dependencies.
Operators choose when to run them.

**Project status** — Nomad Loom is in early development. The server runs
locally with SQLite, HTTP health checks and a job registry. Starting and
stopping workloads are still planned.
See the [MVP scope](docs/product/mvp.md) for all currently planned
capabilities, release requirements and the proposed delivery sequence.

## Why Loom?

An operator shuts down a test database on Friday. On Monday, they should
be able to select the registered job and start it again without tracking
down a `.nomad` file, asking for a new release, or making a Git commit.

Loom keeps the job definitions and coordinates operator requests. **Nomad
runs the workloads and is the source of truth for runtime state.** If
someone stops a job directly in Nomad, refreshing its status in Loom
should show that it stopped and leave it stopped.

## Example use case

Consider a photo library. The catalog API needs PostgreSQL, while the
thumbnail worker needs both PostgreSQL and access to image storage.
Each arrow shows a readiness requirement.

```mermaid
flowchart LR
    DB[PostgreSQL] -->|Accepting connections| API[Catalog API]
    DB -->|Accepting connections| Worker[Thumbnail worker]
    Store[Image storage] -->|Ready| Worker
```

When an operator starts all four jobs, Loom can start PostgreSQL and
image storage in parallel. The catalog API can start as soon as
PostgreSQL accepts connections. If the storage check times out, the API
can still serve photo metadata while Loom shows the operator why the
thumbnail worker is blocked.

## Getting Started

With [Go](https://go.dev/dl/) 1.27 or later and port 8080 available on
localhost, run these commands from the repository root. No Nomad cluster
is required.

```sh
go build -o nomad-loom .
./nomad-loom
```

## Documentation

- [Product overview](docs/product/overview.md) covers use cases, scope, and design principles.
- [Job model](docs/product/job-model.md) defines identity, versions, and dependencies.
- [Open product questions](docs/product/open-questions.md) lists unresolved scenarios.
- [Architecture principles](docs/architecture/principles.md) describe component boundaries.
- [HTTP API conventions](docs/architecture/api-conventions.md) cover versioning and health endpoints.
- [Technology stack](docs/architecture/tech-stack.md) distinguishes accepted choices from candidates.
- [Architecture decisions](docs/architecture/decisions/README.md) explain the reasoning behind key design choices.
- [Naming conventions](docs/architecture/naming-conventions.md) lists names for the CLI, configuration, and other public identifiers.

## Contributing

Feedback on real Nomad workflows is especially useful at this stage.
What checks do you run before starting a dependent job? How do you recover
when only part of a system starts? See the [contribution guide](CONTRIBUTING.md)
for the pull request workflow.

## License

Nomad Loom is licensed under the [Mozilla Public License 2.0](LICENSE).

Nomad Loom is an independent project. It is not affiliated with or endorsed
by HashiCorp. Nomad is a trademark of HashiCorp.
