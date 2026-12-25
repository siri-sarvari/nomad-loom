# Verification

## Verification map

Use the linked sections to select applicable checks; several may apply to
one change. Each section owns its requirements, and the
[loomdev commands](#run-loomdev) apply to every change.

| If the change affects... | Relevant sections |
| --- | --- |
| Documentation | [Check documentation](#check-documentation) |
| Registry API contract or handlers | [Validate the registry API](#validate-the-registry-api), [Verify the frontend](#verify-the-frontend) |
| Configuration, startup, shutdown or health | [Check configuration and server lifecycle](#check-configuration-and-server-lifecycle) |
| SQLite schema or storage behavior | [Verify SQLite schema changes](#verify-sqlite-schema-changes), [Reproduce the registry restart workflow](#reproduce-the-registry-restart-workflow) |
| Frontend behavior, browser state or layout | [Verify the frontend](#verify-the-frontend), [Verify in browsers](#verify-in-browsers), [Verify interface changes visually](#verify-interface-changes-visually) |
| Embedded executable or browser bundle | [Build the embedded executable](#build-the-embedded-executable), [Verify in browsers](#verify-in-browsers) |
| Test coverage investigation | [Inspect test coverage](#inspect-test-coverage) |

## Run loomdev

This guide covers the commands available in this checkout. When extending
the tool, follow the [loomdev interface design](loomdev.md).

Run [loomdev](../../tools/loomdev/) from the repository root with the
Go version in [go.mod](../../go.mod) or later. Use a Unix environment
such as Linux, macOS or WSL for process group cancellation. Allow a
writable Go build cache, temporary files and loopback listeners. Full Go
verification and doctor also need a race-supported platform, cgo and a
working C compiler. Browser verification and doctor also need the
[Playwright browser prerequisites](#verify-in-browsers). No running server
or cluster is needed.

Provision module dependencies once with `go mod download` and repeat
when dependencies change. From the repository root, use
`go run ./tools/loomdev <command>` with one command from the table.

| Command | When to use |
| --- | --- |
| `doctor` | Check prerequisites on a new checkout or troubleshoot setup. |
| `verify quick` | Run quick Go, quick web and documentation checks before committing. |
| `verify all` | Run full Go, full web and documentation checks, then build the embedded executable and verify it in browsers for [final PR verification](workflow.md#pull-requests). |
| `verify go --quick` | Check Go formatting, compilation, vet and ordinary module tests. |
| `verify go` | Check formatting, compilation and vet, then run module tests with coverage and again with the race detector. |
| `verify web --quick` | [Check the frontend](#verify-the-frontend) with installed dependencies, without bundling or integration. |
| `verify web` | Install locked dependencies and run all [frontend checks](#verify-the-frontend). |
| `verify browser [--reuse]` | [Verify the embedded application in browsers](#verify-in-browsers), optionally reusing a verified production bundle. |
| `test web FILE TITLE` | [Run a single ordinary Vitest test](#verify-the-frontend). |
| `verify docs` | [Check documentation links and indexes](#check-documentation). |
| `build` | [Build the embedded executable](#build-the-embedded-executable) and reusable web bundle manifest. |
| `coverage go` | [Inspect Go test coverage](#inspect-test-coverage) independently. |
| `test go PACKAGE TEST` | [Run a specific Go test or subtest](#run-a-focused-go-test). |

Use `--help` to list commands. Profiles run their checks in order and
stop on the first failure. `verify quick` runs quick Go, quick web and
docs. `verify all` runs full Go, full web, docs, `build` and
`verify browser`. Both profiles need [frontend tools](#verify-the-frontend)
and a Git checkout. Quick reuses installed web dependencies; full
replaces them with `npm ci`. Quick and web verification need no browsers.
`verify all` reuses the fresh production bundle from `verify web` without
repeating installation, generation or bundling, and reuses the executable
from `build` without compiling it again. Full web verification builds and
runs the [embedded executable](../../CONTRIBUTING.md#build-the-embedded-executable)
and records the production bundle manifest.

Doctor checks offline Go dependency resolution and a race build that
compiles fresh C code with the configured compiler. It checks Node.js,
npm, installed dependencies against the lock and Go prerequisites for
integration. It reports browser packages, browser binaries and host
prerequisites separately. For build manifests it checks that Git resolves
a source commit. For docs it checks Git discovery of tracked Markdown.
It reports each scope even after failures and installs nothing.
Missing web tools leave both Go commands and `verify docs` available.
Missing browser prerequisites fail doctor but leave `verify web` and
`verify quick` available.
If Go cannot launch loomdev,
check `go version`, `go env GOCACHE GOMODCACHE` and sandbox permissions.
A blocked cache write can resemble a build error.

[Pull request CI](../../.github/workflows/ci.yml) runs `verify go`,
`verify web`, `verify browser --reuse` and `verify docs` in separate
jobs. The Go job remains independent. The browser job depends on the
frontend job in the same workflow run: the frontend job publishes its
fresh `web/dist` bundle and manifest from `verify web`, and the browser
job downloads that bundle, installs the locked frontend dependencies and
Playwright browsers explicitly, and runs `verify browser --reuse`.
Together the jobs cover `verify all`, including production compilation
and browser verification, without repeating the aggregate. The Go job
also runs the toolkit race tests separately. For formatting failures,
format the listed files and retry.

Read the final verdict on stderr, such as `PASS verify all` or `FAIL test go`.
When stderr is a terminal, loomdev colors the `RUN`, `PASS`, `FAIL` and
`SKIP` labels. Set `NO_COLOR=1` or `TERM=dumb` to disable color.
See [result guarantees](loomdev.md#results) for exit status, exact test
matches and how skips affect the verdict. On failure,
read the preceding diagnostics for the failed check, setup errors,
timeouts or incomplete results. Counts include subtests.
Go suite totals span the whole module.
Packages without runnable tests are allowed. If a package reports no
test runs, loomdev checks the active test files for tests, fuzz targets
and executable examples. Check that `TestMain` calls `m.Run()` if any
were found. This detects a silent package, but cannot prove that every
test in a partially executed package ran.

Go tests run fresh. Go commands use the
local toolchain and module cache offline, override GOFLAGS, disable workspace
mode and have a 15-minute deadline each. Go caches may grow. loomdev removes
temporary output, including coverage profiles, on completion or cancellation.

Keep integration tests in the module suite. Test the
[storage guarantees](../architecture/decisions/0007-replaceable-storage.md)
against each adapter as operations are introduced.

### Run a focused Go test

Choose one local package directory (`.` or `./path`) and one literal ASCII
Go test name, as in the [registry restart example](#reproduce-the-registry-restart-workflow).
Append `/child` segments as printed by Go to select a subtest. Quote shell
metacharacters. Globs and regular expressions are unsupported. Subtest
punctuation matches literally. Go can run parents and descendants.

## Check documentation

Run `go run ./tools/loomdev verify docs` from the repository root with Git
available. After module download this read-only check runs offline.

Git lists tracked `.md` and `.markdown` files, including skills and templates.
The check reads their working-tree contents, so stage new files for discovery.
Relative Markdown links and images must match tracked files or directories
with exact case. Paths outside the checkout and symlinks are unsupported.
Markdown fragments use GitHub-style heading IDs. Other targets only need
to exist. Goldmark parses Markdown with tables and strikethrough. Raw HTML
links, custom anchors and exact rendering parity with GitHub are outside
scope.

The first column of tables in the [Document Map](../README.md#document-map)
must cover root and `docs/` Markdown files and the agent skills directory.
Templates and test fixtures need no rows. The
[ADR index](../architecture/decisions/README.md) represents individual
decisions. Link each decision once in its table and match the four-digit
number in the filename, first level-one heading (`ADR-0001`) and link label
(`0001`). Numbers may have gaps.

Fix reported paths, headings or index entries and rerun the command.
Review external links, writing quality, duplication and whether each link
leads to the intended explanation separately.

## Check configuration and server lifecycle

Document server settings and accepted values in the
[annotated example](../../nomad-loom.hcl.example). Keep every setting uncommented
at its default value. Run
`go run ./tools/loomdev test go ./internal/config TestExampleConfig` to verify the example.

Test file discovery and explicit selection in temporary directories.
A missing explicit path must fail even when the working directory contains
a valid configuration. Exercise invalid configuration, startup, health checks,
graceful shutdown and restart with a temporary SQLite database.

When updating the shared HCL dependency, check both server configuration
and jobspec evaluation in [quick verification](#run-loomdev).

## Validate the registry API

Consult the [OpenAPI contract](../../api/openapi.yaml) before implementing or
changing registry endpoints. Keep the contract and handlers synchronized.

Exercise the real routes with the [contract helper](../../internal/server/contract_test.go)
in the server tests. It validates requests without applying schema
defaults, so handlers receive the original body. Check domain outcomes and
rejected writes separately.

When changing the contract, check the schema, references and examples
from the repository root.

```sh
go run github.com/getkin/kin-openapi/cmd/validate@v0.154.0 --examples -- api/openapi.yaml
```

Check the examples against the [API conventions](../architecture/api-conventions.md)
and [job model](../product/job-model.md) too. Schema validation alone
cannot check registry state or prove that handlers reject undeclared query
parameters.

## Reproduce the registry restart workflow

### Through the registry API

From the repository root, run the [integration test](../../registry_restart_test.go)
without starting Loom or Nomad first.

```sh
go run ./tools/loomdev test go . TestRegistryRestart
```

The test starts Loom on a loopback port with a temporary SQLite database.
It pins Catalog API v1 to Database v1, registers Database v2, selects it
as the default and edits its label. It verifies that switching from
`east` to `west` prevents startup. After restarting in `east` with the
same database, it compares the job and version listings, modification indexes,
defaults, labels, dependencies, original HCL and supplied variables over HTTP.

Catalog API v2 becomes the default without a dependency. The test checks
that v1 still blocks Database removal, removes Catalog API followed by
Database, then re-registers Database and checks both counters advance.
The coverage and race checks in [CI](../../.github/workflows/ci.yml) both run
this test.

### Through the browser

Run [browser verification](#verify-in-browsers) to exercise the restart
workflow through the embedded production application. The
[restart workflow test](../../web/browser/restart.spec.ts) shares the
fixture lifecycle and runs locally through `loomdev verify browser` and in
the [browser CI job](../../.github/workflows/ci.yml). To reproduce only this
scenario, build the executable with `go run ./tools/loomdev build`, then run
`(cd web && npx playwright test browser/restart.spec.ts)`.

From an empty installation, the test registers Database v1 from an uploaded
CRLF jobspec with variables and Catalog API v1 pinned to Database v1. It
registers Database v2, makes it the default and edits its label. It searches
across namespace selections, inspects both sides of the unchanged pin and
downloads the historical version's original jobspec and variables. It
rejects an invalid registration and verifies that the historical pin blocks
Database removal. After restarting Loom with the same SQLite store, it
confirms that definitions, defaults, labels, relationships and exact source
survive. It then removes Catalog API followed by Database, checks that the
newly empty namespace remains selected with the empty registry state, and
re-registers Database to confirm version counters continue.

The browser workflow is a development check, not a release acceptance
substitute. It shares the limits of the
[initial registry interface](../product/web-interface.md): there is no Nomad
connection, so it cannot verify running state, workload actions or runtime
indicators, and the development build offers no access control guarantees.
The fixture uses an isolated temporary SQLite store on an ephemeral loopback
port and removes it during teardown. Restarting the process with that store
does not cover backups, storage loss or restore, which remain the separate
Phase 7 check, or schema upgrades, which the
[pre-MVP schema policy](../architecture/decisions/0012-pre-mvp-schema.md)
excludes.

## Inspect test coverage

Run this from the repository root for fresh module tests with cross-package
instrumentation. It omits the separate formatting, build, vet and race checks.

```sh
go run ./tools/loomdev coverage go
```

`coverage go`, `verify go` and `verify all` print a Markdown table on stdout.
GitHub Actions publishes the table from `verify go` in the job summary.
See [result guarantees](loomdev.md#results) for how coverage affects success.
Each package gets credit for statements exercised by any package's tests. The
statement-weighted **Total** includes all packages. **Product** excludes
development packages under `tools/`.

For manual investigation beyond the summary, create a separate profile
in a fresh directory and inspect it by function or source line.

```sh
report=$(mktemp -d) &&
  go test -coverpkg=./... -coverprofile="$report/profile" ./... &&
  go tool cover -func="$report/profile" &&
  go tool cover -html="$report/profile" -o "$report/coverage.html"
```

Open `coverage.html` in that directory. Uncovered statements appear in red.
Remove the temporary directory after inspection.

## Verify SQLite schema changes

During [MVP development](../architecture/decisions/0012-pre-mvp-schema.md),
check that changes update the [embedded schema](../../internal/storage/sqlite/schema.sql)
in place. If a change makes existing databases incompatible, verify that
the [SQLite adapter](../../internal/storage/sqlite/sqlite.go) increments
`schemaVersion`.

Use the storage tests in [quick verification](#run-loomdev) to check that
Loom initializes an empty database, reopens a compatible database and
rejects incompatible files without modifying them.

## Build the embedded executable

Run `go run ./tools/loomdev build` from the repository root using the
[local build setup and direct equivalent](../../CONTRIBUTING.md#build-the-embedded-executable).
The command checks Go, Node.js, npm and a Git checkout with a commit without
requiring race support or browsers. It clears `web/dist`, runs `npm ci` and
`npm run build` (OpenAPI declaration generation, strict type checking and
the Vite production bundle), verifies the fresh `index.html` entry point and
every local `/ui/assets/` reference, writes the bundle manifest, and
compiles the server with `go build -tags embedded -o nomad-loom .`. Success
reports `./nomad-loom`.

The production bundle in `web/dist` is the reusable artifact format for CI
and browser verification. `web/dist/manifest.json` contains `format` set to
`loom-web-bundle/v1`, entry point `index.html`, source `commit`, a `dirty`
flag and sorted `files` entries with each relative path and SHA-256 digest.
The manifest does not list itself. Builds with local changes remain usable
and record `dirty: true`; only a clean checkout records a clean source
revision.

Once prerequisite checks pass, the build removes any previous executable and
clears `web/dist` before installing. An install, generation, type-checking,
bundling or bundle-verification failure stops at that stage and leaves
neither a fresh manifest nor a stale executable. A Go compilation failure
leaves the verified bundle and manifest in `web/dist` but no executable.
Nested `npm run build` failures report the combined build stage rather than
guessing which inner command failed.

`verify all` runs `verify go`, `verify web`, `verify docs`, `build` and
`verify browser`. Its build step reuses the fresh bundle produced by
`verify web` without repeating installation, generation or bundling, then
validates the bundle, writes the manifest and compiles the executable.
`verify browser` then reuses that executable without a second build.
`verify quick` omits `build` and `verify browser`.

## Verify the frontend

With the [frontend prerequisites](../../CONTRIBUTING.md#develop-the-browser-application)
installed, run these from the repository root. No browser binaries are
needed. Quick and focused runs reuse installed dependencies. Full web
verification also needs downloaded Go modules and a Git checkout with a
commit for integration and bundle provenance.

```sh
go run ./tools/loomdev verify web
go run ./tools/loomdev verify web --quick
go run ./tools/loomdev test web eslint.test.js 'ts source > rejects conditional Hooks'
```

Full web verification and the frontend CI job use the same command. It replaces
`web/node_modules` with a clean `npm ci` installation, runs `npm run check`,
verifies the fresh bundle and writes its manifest, and then runs `npm run integration`. Allow registry access for uncached packages.
Each Vitest suite must report at least one pass independently.

Quick (`npm run check:quick`) and focused runs reuse installed dependencies. Run `npm ci` in
`web/` first or after lock changes. Both verification modes check Prettier
formatting, run ESLint with zero warnings allowed, run ordinary Vitest
tests including ESLint configuration and React Testing Library tests,
and regenerate OpenAPI declarations before strict type checking. Only
full verification clears `web/dist`, bundles production assets with Vite,
verifies the entry point and assets, writes the bundle manifest and runs
integration.

For a focused test, give the path relative to `web/` and the literal,
case-sensitive test title including enclosing suite names separated by
` > `. Use a `.test` or `.spec` file with a js, jsx, ts or tsx extension.
Exactly one matching test must pass. Missing, duplicate and skipped
targets fail. This runs only Vitest.

Loomdev suppresses raw frontend output. Skip numbers refer to file and
test positions in the Vitest report. For local diagnostics run the failed
script in `web/`, such as `npm run format:check`, `npm run lint`, `npm test`,
`npm run build` or `npm run integration`. Use `npm run format` to apply
Prettier. Keep job contents, variable values and credentials out of
published diagnostics.

When changing registry operations or errors, run `npm run typecheck` in
`web/` to regenerate types and check the
[write outcome mapping](../../web/src/api/writeOutcomes.ts).
Classify new operations and review each affected write against the
[commit guarantees](../architecture/api-conventions.md#errors-and-diagnostics).
Type checking catches missing or obsolete entries but cannot detect a
change in meaning behind an unchanged code. Test recovery outcomes in the
API module, including unexpected responses and the absence of retries.

Run `npm run build` before running `npm run integration` separately.
The integration tests launch the embedded executable with temporary
storage on an ephemeral loopback port. They check direct visits, HTTP
revalidation, assets, health and error responses alongside registry
operations, escaped identities, source fidelity and stale writes.
Router tests exercise links and history in jsdom.

## Verify in browsers

Run `go run ./tools/loomdev verify browser` from the repository root. It
exercises the production executable with embedded assets and never uses the
Vite development server. It needs downloaded Go modules, a Git checkout
with a commit, locked frontend dependencies, Playwright packages, browser
binaries and host prerequisites. [Install those prerequisites explicitly](../../CONTRIBUTING.md#prepare-for-verification);
loomdev and doctor never install Playwright browser binaries or system
libraries. Standalone `verify web`, `verify browser` and `build` provision
locked npm packages with `npm ci`.

A standalone run provisions locked dependencies with `npm ci`, checks
browser prerequisites, then removes any previous executable and clears
`web/dist`. It generates OpenAPI declarations, type-checks and builds a
fresh Vite production bundle (`npm run build`), verifies the entry point
and assets, and writes the bundle manifest. It then compiles Go with
`-tags embedded`, runs the tagged serving checks in `web/embedded_test.go`,
and runs the Playwright smoke suite against the executable. The final
artifact report names `./nomad-loom` and the web bundle revision. A dirty
checkout builds and tests fresh local changes and reports them without
claiming a clean revision. Missing browser prerequisites leave existing
artifacts untouched; once preparation starts, build, bundle or compile
failures do not leave a stale executable alongside a cleared or unverified
bundle.

`verify browser --reuse` reuses the bundle already in `web/dist` and the
installed locked dependencies. It requires a clean checkout whose commit
matches the manifest `commit` with `dirty: false`. Before embedding it
verifies that the bundle matches the manifest's exact file list and
SHA-256 digests, and verifies the entry point and referenced assets.
Missing, extra, modified or mismatched files, invalid manifests, dirty
bundles and mismatched revisions fail before compilation. CI uses this mode
after the frontend job publishes the `web/dist` bundle.

`verify all` uses the executable already produced by `build`. Its browser
step repeats no installation, generation, bundling or Go compilation, but
still runs the tagged serving checks and Playwright suite.

[Playwright fixtures](../../web/browser/fixture.ts) own each test's
ephemeral port, isolated SQLite store and temporary configuration
directory. The fixture starts the tested executable with `http { port = 0 }`,
reads the assigned port from structured stderr, supports restart on the
same store, stops the child process and removes the directory during
teardown. [Smoke tests](../../web/browser/smoke.spec.ts) cover the existing
shell, navigation controls, a direct route reload, an axe-core accessibility
scan and restart without registry features or a Nomad server.
[Job browsing browser tests](../../web/browser/jobs.spec.ts) register
identical job IDs in different namespaces and verify namespace selection,
local search, job links, manual namespace entry and history restoration.
[Job inspection browser tests](../../web/browser/inspection.spec.ts) verify
default and historical version inspection, exact prerequisites and dependents
across historical versions, escaped job identities, missing jobs and versions,
metadata-only requests, scoped retries, narrow history navigation and
relationship layout, pending feedback, default changes, inline label editing,
stale two-tab label conflicts that preserve newer changes and registered
inputs, and job unregistration with cancellation, blockers from non-default
consumer versions, stale-index refresh, preserved namespace and search,
removal notices and advancing version counters after re-registration.
[Registration browser tests](../../web/browser/registration.spec.ts) verify
uploaded and pasted jobspecs, exact variable values, standalone and dependent
registrations, subsequent versions, prerequisite conflicts and missing pins,
concurrent edits, validation, pending duplicate prevention, capacity, timeout,
request-size and uncertain outcomes, discard warnings and narrow registration
layouts.
[Source browser tests](../../web/browser/source.spec.ts) verify explicit source
retrieval, separate read-only HCL and variable views, byte-exact HCL and
lossless JSON downloads, exact escaped download filenames for colliding job
identities, omitted variables, local source failures with retry, close and
navigation cleanup, and browser storage, URL and console hygiene. Exact
filename escaping is also covered by the source viewer component tests.
[Restart workflow browser tests](../../web/browser/restart.spec.ts) drive the
complete registry workflow through browser controls from an empty
installation, including registration, exact pins, default and label changes,
namespace search, historical source and variable downloads, invalid
registration, blocked removal, persistence across a Loom restart, removal
order and advancing version counters.

The repository-pinned Playwright projects run full Chromium coverage,
including axe-core checks, and focused `@focused` checks in Firefox and
WebKit. Loomdev reads Playwright's JSON report, requires at least one pass
in each required project, and fails on a missing project, an empty or
entirely skipped project, test failures or an incomplete report. It
reports failed and skipped test titles and project counts, suppresses raw
child output and tells you to rerun the command in `web/` for diagnostics.
It propagates cancellation to child process groups and removes temporary
files.

For native debugging, run the same tests directly from `web/`; see
[run Playwright smoke tests](../../CONTRIBUTING.md#run-playwright-smoke-tests)
for commands. To check navigation manually, start the embedded executable
with Vite stopped, visit
`/ui/jobs/a%2Fb/versions/2?namespace=dev` directly and refresh. Confirm
the heading remains `a/b v2` and the script loads from the same origin.

## Verify interface changes visually

Automated DOM, accessibility and interaction checks do not establish that
the interface looks right. For changes that can affect rendered output,
inspect the rendered interface yourself in a browser using synthetic data
and isolated temporary storage. This supplements the [browser
checks](#verify-in-browsers); it does not replace them.

- Cover the currently implemented states and interactions the change
  affects, as defined by the [web interface specification](../product/web-interface.md):
  for example populated, loading, empty, no-match, error/retry, stale or
  uncertain outcomes, dialogs, menus, notices, disabled or focused controls,
  and long content. Keep the matrix proportional to the change.
- Inspect a desktop and a narrow viewport in light and dark appearance,
  plus any zoom, reduced-motion or long-content case the change can affect.
  Include any browser engine whose behavior the change can affect; otherwise
  one representative engine is sufficient. Record the actual widths and
  engines inspected.
- Check overflow, clipping, wrapping, spacing, hierarchy, contrast, focus
  visibility and consistency with the specification. A passing axe-core
  scan or DOM assertion does not replace this inspection. Inspect live
  interaction or a trace where motion, timed feedback or transient states
  make a still image insufficient.
- Iterate with the [Vite development server](../../CONTRIBUTING.md#develop-the-browser-application)
  and perform the final inspection against the
  [production executable](../../CONTRIBUTING.md#build-the-embedded-executable).
- Capture screenshots of the affected states and inspect them yourself.
  Use Playwright or another available browser and local image inspection;
  do not depend on a specific coding-agent product's browser or image
  features. If the environment cannot launch a browser or cannot inspect
  images, do not claim visual verification: disclose the gap and request
  review from a human or another reviewer able to inspect the rendered
  interface.
- Fix visual defects and repeat the affected checks. Keep temporary
  screenshots and traces out of version control in an ignored or temporary
  location, such as `web/test-results/`, unless an intentional visual
  regression test owns them.
- Record in the pull request the states, widths, appearances and browser
  engines inspected, the screenshot or trace location or reproduction
  command, and any remaining visual gaps.
