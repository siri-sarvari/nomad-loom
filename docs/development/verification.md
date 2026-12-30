# Verification

## Verification map

Use the linked sections to select applicable checks; several may apply to
one change. Each section owns its requirements, the linked test files own
individual scenarios, and the [loomdev commands](#run-loomdev) apply to
every change.

| If the change affects... | Relevant sections |
| --- | --- |
| Documentation | [Check documentation](#check-documentation) |
| Registry API contract or handlers | [Validate the registry API](#validate-the-registry-api), [Verify the frontend](#verify-the-frontend) |
| Configuration, startup, shutdown or health | [Check configuration and server lifecycle](#check-configuration-and-server-lifecycle) |
| SQLite schema or storage behavior | [Verify SQLite schema changes](#verify-sqlite-schema-changes), [Reproduce the registry restart workflow](#reproduce-the-registry-restart-workflow) |
| Frontend behavior, browser state or layout | [Verify the frontend](#verify-the-frontend), [Verify in browsers](#verify-in-browsers), [Verify interface changes visually](#verify-interface-changes-visually) |
| Theme, palette or brand assets | [Verify the frontend](#verify-the-frontend), [Verify in browsers](#verify-in-browsers), [Verify interface changes visually](#verify-interface-changes-visually) |
| Embedded executable or browser bundle | [Build the embedded executable](#build-the-embedded-executable), [Verify in browsers](#verify-in-browsers) |
| Test coverage investigation | [Inspect test coverage](#inspect-test-coverage) |
| Interactive Nomad sandbox, fixtures or `loomdev nomad` commands | [Use the interactive Nomad sandbox](#interactive-nomad-sandbox) |

## Run loomdev

This guide covers the commands available in this checkout. When extending
the tool, follow the [loomdev interface design](loomdev.md).

Run [loomdev](../../tools/loomdev/) from the repository root with the Go
version in [go.mod](../../go.mod) or later. See
[prepare for verification](../../CONTRIBUTING.md#prepare-for-verification)
for required Git, frontend, browser, cgo and host prerequisites. No running
server or cluster is needed. Provision module dependencies with
`go mod download` and repeat when dependencies change.

From the repository root, use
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
| `nomad up`, `nomad down`, `nomad reset` | Interactive development only; see [use the interactive Nomad sandbox](#interactive-nomad-sandbox). Never required for verification. |
| `verify docs` | [Check documentation links and indexes](#check-documentation). |
| `build` | [Build the embedded executable](#build-the-embedded-executable) and reusable web bundle manifest. |
| `coverage go` | [Inspect Go test coverage](#inspect-test-coverage) independently. |
| `test go PACKAGE TEST` | [Run a specific Go test or subtest](#run-a-focused-go-test). |

Use `--help` to list commands. See
[verification profiles](loomdev.md#verification-profiles) for profile
composition and [build artifacts](loomdev.md#build-artifacts) for reuse of
the fresh bundle and executable. Quick and web verification need no browsers.

`doctor` checks Go dependency resolution and compiled race support, locked
frontend dependencies, integration prerequisites, browser packages and
binaries, Git resolution and tracked Markdown discovery. It reports readiness
by scope even after failures and installs nothing. Missing web tools leave Go
checks and `verify docs` available; missing browser prerequisites leave
`verify web` and `verify quick` available. If Go cannot launch loomdev, check
`go version`, `go env GOCACHE GOMODCACHE` and sandbox permissions for blocked
cache writes.

[Pull request CI](../../.github/workflows/ci.yml) runs `verify go`,
`verify web`, `verify docs` and `verify browser --reuse` in separate jobs,
covering `verify all` without repeating the aggregate; the workflow file is
authoritative. For formatting failures, format the listed files and retry.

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
[annotated example](../../nomad-loom.hcl.example). Keep every setting with a
default uncommented at its default value; optional Nomad connection settings
have no default and are shown as commented working examples in the `nomad`
block. Run
`go run ./tools/loomdev test go ./internal/config TestExampleConfig` to verify the example.
See the [Nomad integration reference](nomad-integration.md) for connection
modes, credential rotation, least-privilege ACL policy and integration health
scenarios.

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

This representative end-to-end check exercises the registry API and browser
application across a Loom restart with synthetic data and a temporary SQLite
store. The linked API and browser test files define the scenarios it covers.

From the repository root, run the [integration test](../../registry_restart_test.go)
without starting Loom or Nomad first:

```sh
go run ./tools/loomdev test go . TestRegistryRestart
```

The API test starts Loom on a loopback port and restarts it on the same
database; the coverage and race checks in CI both run it. To exercise the
workflow through the browser, run [browser verification](#verify-in-browsers),
or build the executable with `go run ./tools/loomdev build` and run
`(cd web && npx playwright test browser/restart.spec.ts)`. The
[restart workflow test](../../web/browser/restart.spec.ts) uses the shared
Playwright fixture lifecycle and runs in the browser CI job.

This browser workflow checks registry persistence across a Loom restart.
It requires no live Nomad cluster. Verify actual workload actions, runtime
indicators and access control separately during release acceptance.
Restarting with the temporary SQLite store does not cover backups, storage
loss or restore, which remain the separate Phase 7 check, or schema upgrades,
which the [pre-MVP schema policy](../architecture/decisions/0012-pre-mvp-schema.md)
excludes.

## Interactive Nomad sandbox

The interactive sandbox started by `loomdev nomad up` is development
tooling, not a verification profile or CI dependency. It uses persistent
named volumes for its project: `nomad down` preserves definitions and
state across restarts, while `nomad reset` destroys only the selected
project's volumes and starts a fresh cluster. Ordinary verification must
still pass without Docker, a running Loom server or any Nomad cluster and
must not share its storage with an interactive sandbox.

Run manual sandbox checks when changing sandbox assets, fixtures or
`loomdev nomad` commands. Follow the commands, fixture examples and
address discovery in the [loomdev sandbox guide](loomdev.md#interactive-nomad-sandbox).
For disposable real-Nomad verification, when added, use a fresh isolated
Compose project per run, tear down only that project, and leave interactive
experiments intact. Do not treat local sandbox state as disposable; reset
or clean up only the project you own.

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

Follow the [local build instructions](../../CONTRIBUTING.md#build-the-embedded-executable)
to run `go run ./tools/loomdev build` or the direct equivalent from the
repository root. The command checks the production bundle and embedded
executable and reports `./nomad-loom` and the bundle revision. See
[build artifacts](loomdev.md#build-artifacts) for prerequisites, build
stages, manifest format, dirty revisions, failure behavior and reuse rules.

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

Full web verification and the frontend CI job use the same command. It
replaces `web/node_modules` with a clean `npm ci` installation, runs
`npm run check`, verifies the fresh bundle and writes its manifest, and then
runs `npm run integration`. Allow registry access for uncached packages.
Each Vitest suite must report at least one pass independently.

Quick (`npm run check:quick`) and focused runs reuse installed dependencies.
Run `npm ci` in `web/` first or after lock changes. Both verification modes
check Prettier formatting, run ESLint with zero warnings allowed, run
ordinary Vitest tests including ESLint configuration and React Testing
Library tests, and regenerate OpenAPI declarations before strict type
checking. Only full verification clears `web/dist`, bundles production
assets with Vite, verifies the entry point and assets, writes the bundle
manifest and runs integration. Palette completeness and contrast checks run
with the ordinary tests in `web/src/theme/tokens.test.ts`; ESLint rejects
literal colors outside the theme module and raw select controls outside the
shared select component.

Frontend tests fail by default on unexpected `console.error` and
`console.warn` output. A deliberate case must declare its exact message
with `allowConsoleError` or `allowConsoleWarning` from
`web/src/testConsole.ts`; unmatched or unused allowances fail. Do not
broadly mock console methods. Follow the
[testing principles](testing-principles.md) when choosing deliberate
cases.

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
Vite development server. Use
[prepare for verification](../../CONTRIBUTING.md#prepare-for-verification)
for setup, including downloaded Go modules, a Git checkout with a commit,
locked frontend dependencies, Playwright packages and browser binaries, and
host prerequisites. Loomdev and doctor never install Playwright browser
binaries or system libraries.

Every browser verification runs the tagged serving checks in
`web/embedded_test.go` and the Playwright suite. A standalone run provisions
locked dependencies with `npm ci`, checks browser prerequisites, and rebuilds
the bundle and embedded executable. The final artifact report names
`./nomad-loom` and the web bundle revision. A dirty checkout tests local
changes without claiming a clean revision. Reuse of existing artifacts by
`verify browser --reuse` and `verify all` follows
[build artifacts](loomdev.md#build-artifacts).

[Playwright fixtures](../../web/browser/fixture.ts) own each test's
ephemeral port, isolated SQLite store and temporary configuration directory.
The fixture starts the tested executable with `http { port = 0 }`, reads the
assigned port from structured stderr, supports restart on the same store,
stops the child process and removes the directory during teardown. Suites
under [web/browser](../../web/browser) define the interface scenarios and
own their details; update the tests rather than maintaining a scenario list
here.

The repository-pinned Playwright projects run full Chromium coverage,
including axe-core checks, and focused `@focused` checks in Firefox and
WebKit. Loomdev reads Playwright's JSON report, requires at least one pass
in each required project, and fails on a missing project, an empty or
entirely skipped project, test failures or an incomplete report. It
reports failed and skipped test titles and project counts, suppresses raw
child output and tells you to rerun the command in `web/` for diagnostics.
It propagates cancellation to child process groups and removes temporary
files.

Layout and viewport stability browser checks use the shared anchor-position
helpers in `web/browser/stability.ts` and live in
[`web/browser/layout-stability.spec.ts`](../../web/browser/layout-stability.spec.ts).
The Playwright fixture in `web/browser/fixture.ts` fails tests on uncaught
page errors and unexpected console errors. Intentional failure simulations
must declare only narrow, test-local expected console errors through the
fixture's `consoleGuard`: use `allowHttpError` for expected API error
statuses and `allowNetworkError` for an aborted request. Engines that do not
report failed network requests register no allowance for them; registered
unmatched or unused allowances fail. Use `allowError` only for a deliberate
application console error with a narrow pattern, and do not disable
console checks for a whole suite. Follow the
[testing principles](testing-principles.md) when choosing deliberate cases.

For native debugging, run the same tests directly from `web/`; see
[run Playwright tests](../../CONTRIBUTING.md#run-playwright-tests)
for commands. To check navigation manually, start the embedded executable
with Vite stopped. Register two versions of the literal job ID `a%2Fb`
in namespace `dev`. Visit `/ui/jobs/a%252Fb/versions/2?namespace=dev`
directly and refresh. Confirm the page heading remains `a%2Fb`, the
document title is `a%2Fb v2 · Nomad Loom`, the page inspects the exact
second version, and the script loads from the same origin. Also register
`catalog%2Eapi` and `catalog.api`; visiting `/ui/jobs/catalog%252Eapi?namespace=dev`
must keep the heading `catalog%2Eapi`, while `/ui/jobs/a%2Fb?namespace=dev`
returns 404 instead of an application route.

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
- Check navigation and controls: the brand links home, primary navigation
  uses tab/link affordances with active state, job screens show a clickable
  `Jobs / <job-id>` trail with secondary tabs and actions visible, and
  selects/dropdowns (including the registration dependency version picker)
  keep comfortable inner padding from their borders.
- Check card and table surfaces: outlined cards and expandable cards have
  matching rounded corners and border color on all four corners regardless
  of sibling position, and tabular summaries (such as **Job summary**) have
  delicate row dividers with no heavy grid or trailing last-row border.
- Check Overview job-wide context: the Job summary card shows namespace,
  version/registration summary, labels and incoming usage as organized
  label/value rows; namespace is not repeated in the header, and version-summary
  failures stay local with a working retry.
- Check information structure: version titles include the user label,
  `Default` badges and registration dates are separated and aligned,
  default-version details are visibly separated from job-wide sections,
  and no label or version/namespace context repeats information already on
  screen.
- Check semantics and copy: action labels name their target (for example,
  `Edit label`), incoming and outgoing dependency directions are visibly
  distinct, and no arbitrary instructional or defensive prose is scattered
  around controls. Required warnings and recovery messages stay concise and
  contextual.
- For source viewers, confirm HCL and JSON are syntax-highlighted and that
  opening, loading, ready, hiding and switching between tabs keep the viewer
  height and page reading position stable.
- Check layout stability for height-changing interactions across the app:
  accordions, disclosures, inline edits, dependency rows, validation/alerts,
  notices, filtering and dialogs. Test at a non-zero scroll position too,
  including alerts or notices appearing or disappearing above the visible
  content, and confirm the reading anchor remains at the same viewport
  position instead of jumping. Confirm dialog action controls stay put as
  dialog content loads or changes height. After scrolling to a submit
  action, confirm an offscreen validation summary or error alert is revealed
  when focused, while local inline-edit and visible retry focus stays in
  place. Scroll a retry control to the top of a narrow viewport and confirm
  the refreshed result region is revealed and intersects the viewport.
- For theme, palette or brand changes, also check the header mark and
  wordmark, favicon, alerts, editor colors and disabled controls in both
  light and dark appearance against the [visual identity
  guide](../architecture/visual-identity.md).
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
