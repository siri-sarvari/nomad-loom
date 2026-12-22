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

## Prepare for verification

From the repository root in a Git checkout, install the
[frontend prerequisites](#develop-the-browser-application) and prepare
both [verification profiles](docs/development/verification.md#run-loomdev).

```sh
go mod download
(cd web && npm ci)
go run ./tools/loomdev doctor
go run ./tools/loomdev verify quick
```

Doctor and full verification also require cgo and a working C compiler
on a race-supported platform. For Go work without Node, use
`go run ./tools/loomdev verify go --quick` or omit `--quick` for full Go checks.

## Develop the browser application

Go builds and tests run independently of Node and frontend assets.
The [browser application](docs/architecture/frontend.md) currently
provides navigation and appearance controls. Registry screens and serving
the built application from Go are planned.

Use Node.js 24 and npm 11 for frontend development and verification.
Run `go mod download` for the Go-backed integration test. The
[frontend checks](docs/development/verification.md#verify-the-frontend)
need no browser installation.

Leave the Go server running on its default
loopback address for API requests. In another terminal, from the repository
root, run

```sh
cd web
npm ci
npm run dev
```

Open the local address printed by Vite. It proxies `/v1/` to
`http://127.0.0.1:8080`. Keep both servers local. Stop Vite with Ctrl+C.

From `web/`, run `npm run build` for production assets in `dist/`.
Development startup and builds generate local TypeScript declarations
from [OpenAPI](api/openapi.yaml). Run `npm run generate` after contract
edits during development. See [frontend checks](docs/development/verification.md#verify-the-frontend)
for the full verification sequence.
