# Loomdev interface design

Loomdev gives contributors, agents and CI the same way to check a change.
Use these principles when extending the tool. They describe the **target
interface**. For commands available in this checkout, follow the
[verification guide](verification.md#run-loomdev).

## Command structure

- **Verbs express intent.** Use `doctor` to diagnose the environment,
  `verify` to check correctness, `test` to run a focused test, `coverage`
  to measure test coverage and `build` to produce the distributable application.
- **Scopes identify what to check.** `go` covers the whole module, including
  loomdev. `web` covers the frontend and its integration with Go handlers.
  `browser` exercises the embedded application in real browsers, including
  accessibility checks. `docs` checks documentation integrity.
- **Flags adjust depth.** A scoped verification runs in full by default.
  Use `--quick` where a faster check serves the development loop. Preserve
  functional test coverage wherever practical. Make any omissions explicit.
- **Profiles express repository policy.** Give callers one command for
  each recurring verification workflow so they need no checklist of scopes.

## Verification profiles

| Profile | Required checks |
| --- | --- |
| `verify quick` | `verify go --quick`, `verify web --quick`, `verify docs` |
| `verify all` | `verify go`, `verify web`, `verify docs`, `build`, `verify browser` |

Profiles run their checks in order and stop on the first failure. Quick
verification reuses installed web dependencies; full verification replaces
them with `npm ci`.

Profiles compose independently runnable checks. Each check must provide
the same guarantees alone and in a profile. Profiles may share setup or
build artifacts when those guarantees hold. Never add a check that runs
only inside a profile. Contributors must be able to reproduce a failure
with the individual command.

Full verification includes every automated verification scope and the
production build. Quick verification trades depth for speed. For example,
both Go variants run the entire module test suite, formatting, compilation
and vet. Full Go verification also includes the same instrumented tests
and report as `coverage go`, plus a separate race run.

## Build artifacts

A build checks Go, Node.js, npm and a Git checkout with a commit, without
race support or browsers. Missing prerequisites leave existing artifacts
untouched. Once preparation starts, a build removes any previous executable
and clears `web/dist`, then runs a fresh locked `npm ci`, generates OpenAPI
declarations, type-checks, bundles production assets with Vite, verifies the
fresh `index.html` entry point and local `/ui/assets/` references, writes
the bundle manifest and compiles the server with `-tags embedded`.

The production bundle in `web/dist` is the reusable artifact format for CI
and browser verification. `web/dist/manifest.json` contains `format` set to
`loom-web-bundle/v1`, entry point `index.html`, source `commit`, a `dirty`
flag and sorted `files` entries with each relative path and SHA-256 digest.
The manifest does not list itself. Builds with local changes remain usable
and record `dirty: true`; only a clean checkout records a clean source
revision.

An install, generation, type-checking, bundling or bundle-verification
failure stops at that stage and leaves neither a fresh manifest nor a stale
executable. A Go compilation failure leaves the verified bundle and manifest
in `web/dist` but no executable. Nested `npm run build` failures report the
combined build stage rather than guessing which inner command failed.

`verify all` reuses the fresh bundle from `verify web`, runs `build` without
repeating installation, generation or bundling, and runs `verify browser`
against the built executable without compiling again.
`verify browser --reuse` reuses the bundle already in `web/dist` and the
installed locked dependencies. It requires a clean checkout whose commit
matches the manifest `commit` with `dirty: false`. Before embedding, it
verifies that the bundle matches the manifest's exact file list and SHA-256
digests, and verifies the entry point and referenced assets. Missing, extra,
modified or mismatched files, invalid manifests, dirty bundles and mismatched
revisions fail before compilation.

## Environment diagnosis

Provide a single `doctor` command. Report readiness by scope, continue
after failures and identify any checks blocked by missing prerequisites.
Return success only when the environment supports full verification.

Each command checks its own prerequisites. A previous doctor run is
never required. For example, a missing browser can fail the overall
diagnosis while [independent Go development](../architecture/decisions/0017-embedded-interface.md)
remains available.

## Results

Define what a pass guarantees for each command. Use a consistent final
verdict and reserve exit status zero for success. Identify the failed
check and give actionable diagnostics on failure. Missing prerequisites,
timeouts and incomplete required checks must never produce a pass.

The exact target of a focused test must run and pass. Each required
test suite must have at least one passing test. Report individual skips
so reviewers can assess gaps. A pass in one suite cannot compensate for
another suite being entirely skipped.

Coverage percentages are informational. Failing tests still fail a
coverage run regardless of the percentage reported.

## Extending the interface

Add a command only for a concrete workflow that existing commands cannot
express. For a new check, identify its scope and decide whether it belongs
in the quick path. For a new scope, review both profiles. Keep supported
arguments discoverable in command help and update the
[verification guide](verification.md) when usage changes.
