# Contributing to Nomad Loom

## Build and run locally

With [Go](https://go.dev/dl/) 1.27 or later and port 8080 available on
localhost, run these commands from the repository root. No Nomad cluster
is required. This default build serves the API and health checks only.
For the browser application, [build the embedded executable](#build-the-embedded-executable).

```sh
go build -o nomad-loom .
./nomad-loom
```

Press Ctrl+C to stop the server before restarting with the same database.

See the [development workflow](docs/development/workflow.md) for issues
and pull requests, and the [documentation guide](docs/README.md) for
project documentation.

## Try the local Nomad sandbox

Docker with the Compose plugin is optional for local Nomad experiments and
is not required to build, run or verify Loom. With Docker available, from
the repository root:

```sh
go run ./tools/loomdev nomad up
```

Follow the printed API and UI addresses. `nomad down` preserves registered
definitions and Nomad state in project volumes; `nomad reset` removes only
that project's volumes and starts a fresh sandbox. See the
[interactive Nomad sandbox](docs/development/loomdev.md#interactive-nomad-sandbox)
for fixture submissions, address discovery after recreation, configuration,
troubleshooting and the supported platform matrix.

## Prepare for verification

Go development and scoped Go verification work without Node.js.
Both repository-wide [verification profiles](docs/development/verification.md#run-loomdev)
require Git and the [frontend prerequisites](#develop-the-browser-application);
full verification and browser checks also need installed Playwright browsers.
No running server or cluster is needed. Use the Go version in
[go.mod](go.mod) or later with a writable Go build cache, temporary files and
loopback listeners. Use a Unix environment such as Linux, macOS or WSL for
process group cancellation. Full Go verification and doctor also need cgo and
a working C compiler on a race-supported platform.

After installing those tools, run these commands from the repository root.
Repeat `go mod download` when Go dependencies change and `npm ci` when the web
lockfile changes.

```sh
go mod download
(cd web && npm ci)
(cd web && npx playwright install chromium firefox webkit)
go run ./tools/loomdev doctor
go run ./tools/loomdev verify quick
```

Install browser binaries only with the explicit command above; loomdev and
doctor never install them. On Linux, install host libraries with
`(cd web && npx playwright install-deps chromium firefox webkit)`.
`verify web`, `verify quick` and Go checks need no browsers. Run
`go run ./tools/loomdev doctor` to check the setup; see
[run loomdev](docs/development/verification.md#run-loomdev) for doctor
results and troubleshooting.

## Develop the browser application

Default Go builds and tests run independently of Node and frontend assets.
The [web interface specification](docs/product/web-interface.md) describes
the browser screens, and the
[frontend architecture](docs/architecture/frontend.md) describes component
boundaries, state ownership and data flow.

Use Node.js 24 and npm 11 for frontend development and verification.
Run `go mod download` for the Go-backed integration test. The
[frontend checks](docs/development/verification.md#verify-the-frontend)
need no browser installation; [browser checks](docs/development/verification.md#verify-in-browsers)
use the production executable.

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

### Run Playwright tests

Build the embedded executable first with `go run ./tools/loomdev build`
(or run `go run ./tools/loomdev verify browser`, which builds it). Playwright
tests run against that production executable with Vite stopped. From
`web/`, run:

```sh
npm run browser
```

Native tests start `./nomad-loom`, or `LOOM_BROWSER_EXECUTABLE` when set,
in an isolated temporary directory and SQLite store; see
[browser verification](docs/development/verification.md#verify-in-browsers)
for fixture lifecycle and restart behavior, and
[build artifacts](docs/development/loomdev.md#build-artifacts) for bundle
reuse rules. Traces and screenshots on failure go to
`web/test-results/playwright-results`.

For native debugging, run the same tests directly from `web/`:

```sh
npx playwright test --project=chromium --headed
npx playwright test --project=chromium --debug
npx playwright test --project=firefox browser/smoke.spec.ts -g "@focused"
npx playwright show-trace test-results/playwright-results/PATH/trace.zip
```

Use `npx playwright test --help` for project, line and UI controls. Native
commands use the repository Playwright projects; see
[browser verification](docs/development/verification.md#verify-in-browsers)
for project coverage and required-project rules.

## Build the embedded executable

With Go, the [frontend prerequisites](#develop-the-browser-application),
Git and downloaded Go modules (`go mod download`), run these commands from
the repository root.

```sh
go run ./tools/loomdev build
./nomad-loom
```

The build reports the resulting executable at `./nomad-loom` and writes the
production bundle and manifest to `web/dist`. See
[build artifacts](docs/development/loomdev.md#build-artifacts) for build
stages, manifest contents, failure behavior and reuse rules.

The direct equivalent, which skips the orchestrator and bundle manifest, is:

```sh
(cd web && npm ci && npm run build)
go build -tags embedded -o nomad-loom .
```

Open <http://127.0.0.1:8080/>. The executable serves the interface and
API on the same origin. Only the executable is needed at runtime.
Rebuild the Vite bundle before compiling Go after frontend changes.
Without the `embedded` tag Go ignores any existing bundle.
