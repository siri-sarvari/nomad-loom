![Nomad Loom — versioned job definitions and explicit operator control](docs/assets/visual-identity/readme-banner.png)

# Nomad Loom

Nomad Loom is an open-source project designed to let operators start and
stop HashiCorp Nomad jobs without needing access to the jobspecs or
permission to edit them. Nomad remains the source of truth for runtime
state.

## Current status

We’re working toward the [minimum viable release](docs/product/mvp.md).
Until the MVP ships, all builds are **for development only**.

## Documentation

See the [product overview](docs/product/overview.md) for Loom’s goals and
scope, or browse the [document map](docs/README.md#document-map) for
product, architecture and development documentation. The
[visual identity guide](docs/architecture/visual-identity.md) describes the
marks, palette and brand usage.

## Contributing

Feedback on real Nomad workflows is especially useful at this stage.
What checks do you run before starting a dependent job? How do you recover
when only part of a system starts? See how to [build and run Loom locally](CONTRIBUTING.md)
or follow the [contribution workflow](docs/development/workflow.md).

## License

Nomad Loom is licensed under the [Mozilla Public License 2.0](LICENSE).

Nomad Loom is an independent project. It is not affiliated with or endorsed
by HashiCorp. Nomad is a trademark of HashiCorp.
