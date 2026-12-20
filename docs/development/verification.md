# Verification

## Reproduce CI checks

[GitHub Actions](../../.github/workflows/ci.yml) runs these checks on every
pull request. Run them from the repository root with the Go version
in [go.mod](../../go.mod). The race detector requires cgo and a C compiler.

```sh
gofmt -l .
go build ./...
go vet ./...
go test -coverpkg=./... -coverprofile=coverage.out ./...
go test -race ./...
```

All commands should succeed. CI also fails if `gofmt -l .` lists any
files. Run `gofmt -w` on those files and check again.

Include integration tests in `go test ./...`. Test the
[storage guarantees](../architecture/decisions/0007-replaceable-storage.md)
against each adapter as operations are introduced.

## Check configuration and server lifecycle

Document server settings and accepted values in the
[annotated example](../../nomad-loom.hcl.example). Keep every setting uncommented
at its default value. Run
`go test ./internal/config -run TestExampleConfig` to verify the example.

Test file discovery and explicit selection in temporary directories.
A missing explicit path must fail even when the working directory contains
a valid configuration. Exercise invalid configuration, startup, health checks,
graceful shutdown and restart with a temporary SQLite database.

When updating the shared HCL dependency, run
`go test ./internal/config ./internal/nomad` to check both server
configuration and jobspec evaluation.

## Validate the registry API

Consult the [OpenAPI contract](../../api/openapi.yaml) before implementing or
changing registry endpoints. Keep the contract and handlers synchronized.

Exercise the real routes with the [contract helper](../../internal/server/contract_test.go)
in `go test ./internal/server`. It validates requests without applying schema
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
go test . -run '^TestRegistryRestart$' -count=1 -v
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

## Verify SQLite schema changes

During [MVP development](../architecture/decisions/0012-pre-mvp-schema.md),
check that changes update the [embedded schema](../../internal/storage/sqlite/schema.sql)
in place. If a change makes existing databases incompatible, verify that
the [SQLite adapter](../../internal/storage/sqlite/sqlite.go) increments
`schemaVersion`.

Run `go test ./internal/storage/...` to check that Loom initializes an
empty database, reopens a compatible database and rejects incompatible
files without modifying them.

## Verify database restores

When changing backup or restore behavior, test with the built executable
and the SQLite CLI. Use a temporary backup path and a fresh destination
directory for each case.

| Backup | Expected result |
| --- | --- |
| Missing file | Copy fails, no database appears and Loom never starts. |
| Empty file, invalid bytes or unrelated SQLite database | The command sequence exits nonzero before Loom starts. |
| Closed Loom database containing a synthetic test row | Loom starts successfully and the restored row matches the original. |
