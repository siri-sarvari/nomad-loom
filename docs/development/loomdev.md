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
