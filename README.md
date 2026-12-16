# Nomad Loom

Nomad Loom is an open-source project that aims to help operators start,
stop, and monitor interdependent jobs on HashiCorp Nomad. Developers define
when each dependency is ready. Operators decide when to run the software.
Nomad handles scheduling, placement, and execution.

**Project status** — Nomad Loom is in technical exploration. This repository
contains design documents. There is no runnable release yet.

## Motivation

Starting a system can mean working through a runbook, submitting jobs in
order, and checking each service by hand. A database process can be running
while the database is still recovering and unable to accept connections.

The goal is to capture those checks once and reuse them on every start.
An operator should be able to shut down a test environment on Friday and
start the same registered version on Monday without a new release or Git commit.

## Planned capabilities

- Register versioned application definitions without starting any jobs.
- Start independent jobs in parallel and wait for each dependency's
  readiness check before starting the jobs that depend on it.
- Stop dependent jobs before shutting down the services they need.
- Use a web interface or API to start, stop, and restart applications,
  inspect their health, and see why an operation is blocked.

Reusable jobspec components and searchable execution history are also
under consideration.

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

Loom would start PostgreSQL and image storage in parallel. As soon as
PostgreSQL accepts connections, the catalog API can start. If the storage
check times out, the API can still serve photo metadata while Loom shows
the operator why the thumbnail worker is blocked.

## Documentation

- [Product overview](docs/product/overview.md) covers use cases, scope, and design principles.
- [Technology stack](docs/architecture/tech-stack.md) explains provisional choices and open questions.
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
