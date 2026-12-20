# Contributing to Nomad Loom

## Build and run locally

With [Go](https://go.dev/dl/) 1.27 or later and port 8080 available on
localhost, run these commands from the repository root. No Nomad cluster
is required.

```sh
go build -o nomad-loom .
./nomad-loom
```

Press Ctrl+C to stop the server before restarting with the same database.

See the [development workflow](docs/development/workflow.md) for issues
and pull requests, and the [documentation guide](docs/README.md) for
project documentation.
