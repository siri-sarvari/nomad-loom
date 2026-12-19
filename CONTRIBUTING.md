# Contributing to Nomad Loom

Nomad Loom is in technical exploration. Start with the
[product overview](docs/product/overview.md) for the project's scope and the
[technology stack](docs/architecture/tech-stack.md) for accepted choices
and options under evaluation.

## Navigating the documentation

We recommend [Obsidian](https://obsidian.md/) for exploring how the
project documents connect. Open the repository root as a vault, then
open the [job model](docs/product/job-model.md). Use **Local graph** to
explore related architecture decisions or **Backlinks** to see which
documents reference the job model.

Obsidian is optional. You can also read the docs on GitHub or use any
Markdown editor. If you edit in Obsidian, turn off **Use Wikilinks** and
set **New link format** to **Relative path to file** so links work on
GitHub too.

## Development

Use Go 1.27 or later. Follow the [local instructions](README.md#run-locally)
to build, run and test from a fresh checkout. The executable validates
[server configuration](README.md#server-configuration), initializes
[SQLite storage](README.md#sqlite-storage) and serves [health checks](README.md#health-checks),
[job registration](README.md#register-a-job),
[inspection](README.md#inspect-registered-jobs),
[metadata edits](README.md#change-the-default-or-edit-a-label) and
[unregistration](README.md#unregister-a-job) without
contacting external services. After the `Nomad Loom` banner appears,
press Ctrl+C to shut down before restarting with the same database.

Document server settings and accepted values in the
[annotated example](nomad-loom.hcl.example). Keep every setting uncommented
at its default value. Update the [README](README.md#server-configuration)
when startup or operating instructions change. Run
`go test ./internal/config -run TestExampleConfig` to verify the example.

Test file discovery and explicit selection in temporary directories.
A missing explicit path must fail even when the working directory contains
a valid configuration.

[GitHub Actions](.github/workflows/ci.yml) runs these checks on every
pull request. Require them to pass before merging. To reproduce them
locally, run the following from the repository root with the Go version
in `go.mod`. The race detector
requires cgo and a C compiler.

```sh
gofmt -l .
go build ./...
go vet ./...
go test -coverpkg=./... -coverprofile=coverage.out ./...
go test -race ./...
```

All commands should succeed. CI also fails if `gofmt -l .` lists any
files. Run `gofmt -w` on those files and check again.

### Validate the registry API

Consult the [OpenAPI contract](api/openapi.yaml) before implementing or
changing registry endpoints. Keep the contract and handlers synchronized.

Exercise the real routes with the [contract helper](internal/server/contract_test.go)
in `go test ./internal/server`. It validates requests without applying schema
defaults, so handlers receive the original body. Check domain outcomes and
rejected writes separately.

When changing the contract, check the schema, references and examples
from the repository root.

```sh
go run github.com/getkin/kin-openapi/cmd/validate@v0.154.0 --examples -- api/openapi.yaml
```

Check the examples against the [API conventions](docs/architecture/api-conventions.md)
and [job model](docs/product/job-model.md) too. Schema validation alone
cannot check registry state or prove that handlers reject undeclared query
parameters.

### Reproduce the registry restart workflow

From the repository root, run the [integration test](registry_restart_test.go)
without starting Loom or Nomad first.

```sh
go test . -run '^TestRegistryRestart$' -count=1 -v
```

The test starts Loom on a loopback port with a temporary SQLite database.
It pins Catalog API v1 to Database v1, registers Database v2, selects it
as the default and edits its label. After restarting Loom with the same
database, it compares the job and version listings, modification indexes,
defaults, labels, dependencies, original HCL and supplied variables over HTTP.

Catalog API v2 becomes the default without a dependency. The test checks
that v1 still blocks Database removal, removes Catalog API followed by
Database, then re-registers Database and checks both counters advance.
The coverage and race checks in [CI](.github/workflows/ci.yml) both run
this test.

### Inspect test coverage

The GitHub Actions job summary reports statement coverage by package
and a statement-weighted total. Coverage is informational. The summary
credits each package for statements exercised by any package's tests,
including when it has no tests of its own. The percentages printed by
`go test` describe individual test runs across the instrumented packages.

From the repository root, generate the combined profile, print coverage
by function and open the annotated source in a browser.

```sh
go test -coverpkg=./... -coverprofile=coverage.out ./...
go tool cover -func=coverage.out
go tool cover -html=coverage.out
```

Uncovered statements appear in red. To save the report instead, run
`go tool cover -html=coverage.out -o coverage.html` and open
`coverage.html` locally. Git ignores both generated files.

To print the same Markdown table as CI, run
`bash scripts/coverage-summary.sh coverage.out` from the repository root.

### Verify the restore example

When changing [backup and restore](README.md#backup-and-restore), run the
documented commands with a temporary backup path and a fresh destination
directory for each case. Use the built executable and the SQLite CLI.

| Backup | Expected result |
| --- | --- |
| Missing file | Copy fails, no database appears and Loom never starts. |
| Empty file, invalid bytes or unrelated SQLite database | The command sequence exits nonzero before Loom starts. |
| Closed Loom database containing a synthetic test row | Loom starts successfully and the restored row matches the original. |

### Testing principles

- Test each behavior thoroughly in the package that owns it.
- Test interactions between packages with a small number of
  representative scenarios. Avoid repeating a package's entire
  test matrix through its callers.
- Test observable behavior. Keep tests independent of implementation
  details so internal refactoring does not require unnecessary
  test changes.
- Prefer real, inexpensive dependencies such as temporary files
  and directories. Use test doubles when dependencies are external,
  expensive, nondeterministic or difficult to exercise safely.
- Keep test setup proportional to what each scenario requires.
- Introduce abstractions for meaningful component boundaries.
  Avoid adding interfaces solely to accommodate mocks.

For example, the configuration package should cover file discovery,
precedence, parsing and validation. The executable should verify
argument handling, successful startup and representative failure
behavior, including exit codes and diagnostic output.

### Phase 1 development goals

- Keep one module and use native Go tooling. Add a Makefile only if
  recurring tasks justify it. Keep local development independent of
  Nomad and other external services.
- Include integration tests in `go test ./...` as features land.
  Use ephemeral ports for listeners. Exercise invalid configuration,
  startup, health checks, graceful
  shutdown and restart using a temporary SQLite database.
- Test the [storage guarantees](docs/architecture/decisions/0007-replaceable-storage.md)
  against each adapter as operations are introduced.

## Issue workflow

Use one GitHub milestone per release. The [MVP scope](docs/product/mvp.md)
defines release criteria and suggests a delivery sequence. Track progress
in GitHub. A phase may involve several features.

1. Create a parent issue for each major deliverable. Describe the user
   outcome, requirements, non-goals, and acceptance criteria in the issue
   body. Link relevant product documents and architecture decisions.
   Update the description when a discussion changes the agreed scope.
2. Assign the parent issue to the release milestone. Split it into
   sub-issues as work becomes clear. Give each sub-issue a bounded task
   and verification steps. Leave sub-issues and related pull requests
   off the milestone so each deliverable counts once. A small standalone
   deliverable can use a single issue.
3. Link each pull request to the issue it addresses. Use `Closes #123`
   for work that completes the issue and `Refs #123` for partial work.
   When completing a sub-issue, leave the parent open until its acceptance
   criteria have been verified across the combined changes.

Keep lasting behavior, architecture decisions, and usage instructions
in the repository. Update affected documentation with the change so
contributors can understand the project without searching closed issues.

## Branching strategy

Start each change on a short-lived branch from the latest `main`, the default
branch. Use a short, descriptive name such as `feat/dependency-engine`,
`fix/readiness-timeout`, or `docs/storage-design`.

## Commit conventions

Follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/).
Use a type, an optional scope in parentheses, and a short description of
what the commit does.

```text
feat(registry): add job registration
fix(nomad): handle allocation query timeouts
docs: describe storage options
```

## Pull requests

Every change goes through a pull request targeting `main`, including
documentation edits and changes by maintainers or coding agents.
Do not push directly to `main`.

Describe the problem, what changed, and how you verified the result.
Call out any checks you could not run. For documentation changes, check
links and examples.

Maintainers squash merge pull requests. Use the same Conventional Commits
format for the final commit so each change is clear in the history of `main`.

After a pull request merges, switch to `main` and fast-forward it to
`origin/main`. Delete the pull request branch locally and on GitHub.
Preserve any branch that contains additional unmerged work.

## Releases

Use [Semantic Versioning](https://semver.org/) for releases. Prefix Git
tags with `v`, for example `v0.1.0` for version `0.1.0`.
