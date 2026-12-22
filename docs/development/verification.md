# Verification

## Run loomdev

This guide covers the commands available in this checkout. When extending
the tool, follow the [loomdev interface design](loomdev.md).

Run [loomdev](../../tools/loomdev/) from the repository root with the
Go version in [go.mod](../../go.mod) or later. Use a Unix environment
such as Linux, macOS or WSL for process group cancellation. Allow a
writable Go build cache, temporary files and loopback listeners. Full Go
verification and doctor also need a race-supported platform, cgo and a
working C compiler. No running server or cluster is needed.

Provision module dependencies once with `go mod download` and repeat
when dependencies change. From the repository root, use
`go run ./tools/loomdev <command>` with one command from the table.

| Command | When to use |
| --- | --- |
| `doctor` | Check prerequisites on a new checkout or troubleshoot setup. |
| `verify quick` | Run quick Go, quick web and documentation checks before committing. |
| `verify all` | Run full Go, full web and documentation checks, then build the embedded executable for [final PR verification](workflow.md#pull-requests). |
| `verify go --quick` | Check Go formatting, compilation, vet and ordinary module tests. |
| `verify go` | Check formatting, compilation and vet, then run module tests with coverage and again with the race detector. |
| `verify web --quick` | [Check the frontend](#verify-the-frontend) with installed dependencies, without bundling or integration. |
| `verify web` | Install locked dependencies and run all [frontend checks](#verify-the-frontend). |
| `test web FILE TITLE` | [Run a single ordinary Vitest test](#verify-the-frontend). |
| `verify docs` | [Check documentation links and indexes](#check-documentation). |
| `build` | [Build the embedded executable](#build-the-embedded-executable) and reusable web bundle manifest. |
| `coverage go` | [Inspect Go test coverage](#inspect-test-coverage) independently. |
| `test go PACKAGE TEST` | [Run a specific Go test or subtest](#run-a-focused-go-test). |

Use `--help` to list commands. Profiles run Go, web and docs in order and
stop on the first failure; `verify all` then runs `build`. Both profiles
need [frontend tools](#verify-the-frontend) and a Git checkout. Quick reuses
installed web dependencies. Full replaces them with `npm ci`. Neither
requires browsers. `verify all` reuses the fresh production bundle from
`verify web` without repeating installation, generation or bundling. Full
web verification builds and runs the
[embedded executable](../../CONTRIBUTING.md#build-the-embedded-executable)
and records the production bundle manifest.

Doctor checks offline Go dependency resolution and a race build that
compiles fresh C code with the configured compiler. It checks Node.js,
npm, installed dependencies against the lock and Go prerequisites for
integration. For build manifests it checks that Git resolves a source
commit. For docs it checks Git discovery of tracked Markdown.
It reports each scope even after failures and installs nothing.
Missing web tools leave both Go commands and `verify docs` available.
If Go cannot launch loomdev,
check `go version`, `go env GOCACHE GOMODCACHE` and sandbox permissions.
A blocked cache write can resemble a build error.

[Pull request CI](../../.github/workflows/ci.yml) runs `verify go`,
`verify web` and `verify docs` in independent jobs. Together they cover
`verify all`; the web job's integration suite compiles and exercises the
embedded executable, and full web verification records the reusable bundle
manifest. The Go job also runs the toolkit race tests separately.
For formatting failures, format the listed files and retry.

Read the final verdict on stderr, such as `PASS verify all` or `FAIL test go`.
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

`verify all` runs `verify go`, `verify web`, `verify docs` and `build`.
Its build step reuses the fresh bundle produced by `verify web` without
repeating installation, generation or bundling, then validates the bundle,
writes the manifest and compiles the executable. `verify quick` omits
`build`.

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

To check navigation in a browser, [start the embedded executable](../../CONTRIBUTING.md#build-the-embedded-executable)
with Vite stopped. Visit `/ui/jobs/a%2Fb/versions/2?namespace=dev` directly
and refresh. Confirm the heading remains `a/b v2` and the script loads
from the same origin.
