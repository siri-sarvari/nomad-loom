# Loomdev interface design

Loomdev gives contributors, agents and CI the same way to check a change,
and runs the optional interactive Nomad sandbox for local development.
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

## Interactive Nomad sandbox

The interactive sandbox gives contributors one local Nomad server, one
schedulable client and the Nomad UI. It is optional development tooling:
ordinary builds, verification profiles and CI do not require Docker or
Nomad. Docker with the Compose plugin is checked only by the `nomad`
commands. See the [verification guide](verification.md#interactive-nomad-sandbox)
for how this differs from disposable verification.

### Commands

Run these from the repository root:

```sh
go run ./tools/loomdev nomad up
go run ./tools/loomdev nomad down
go run ./tools/loomdev nomad reset
```

| Command | Effect |
| --- | --- |
| `nomad up` | Builds and starts the project, waits for leadership, an eligible ready client, positive CPU capacity, healthy `raw_exec` and UI HTTP 200, then prints the API and UI loopback addresses. |
| `nomad down` | Removes this project's containers and network while preserving its named volumes and Nomad definitions. Start it again with `nomad up`. |
| `nomad reset` | Removes this project's containers, network and named volumes, then starts a fresh sandbox and waits for readiness. Other Compose projects are untouched. |

The default Compose project is `nomad-loom-sandbox`. Set
`NOMAD_LOOM_SANDBOX_PROJECT` to a name matching
`[a-z0-9][a-z0-9_-]*` to run separate sandboxes with independent
containers, networks, volumes and loopback ports. Use the same project name
with direct `docker compose` commands. `nomad` commands use the Compose file
at `tools/nomad-sandbox/compose.yaml`.

### Topology and security

The custom image builds the fixture HTTP service and runs Nomad 2.0.6 as
UID/GID `10001`. Compose starts separate `nomad-server` and `nomad-client`
containers; the client waits for the server leader healthcheck before
starting.

- Server state lives in the project's named `server-data` volume and client
  state in `client-data`. No host bind mounts, container engine socket,
  added capabilities or privileged mode are used.
- The server API and UI are published only on `127.0.0.1` with dynamic host
  ports. Allocation ports `20000–20031` are published the same way, giving
  each project at most 32 concurrent allocation ports. Containers
  communicate over a project-scoped network.
- The client pre-creates a writable `/var/lib/alloc_mounts` directory and
  sets `cpu_total_compute = 10000`. The fixed capacity avoids zero CPU
  fingerprints on Docker Desktop's Linux ARM64 VM and gives consistent
  scheduling capacity; Docker Desktop does not expose CPU frequency data.
- `raw_exec` runs the trusted fixture binary directly inside the client
  container under the same UID. It provides no filesystem, process or
  network isolation from the client. Submit only trusted synthetic jobs
  baked into this image.
- The sandbox has no Nomad ACLs or TLS and is for loopback development only.
  Do not expose its ports or reuse its configuration outside local
  development. Use only synthetic credentials.

The image and configuration live under
`tools/nomad-sandbox/`. See the [development stack](../architecture/tech-stack.md#nomad-development-and-verification)
for the accepted constraints.

### Fixtures and direct CLI use

The fixture service returns JSON from `/`, including its service name and
version (`v1` or `v2`), and serves `/health` with HTTP 200 when healthy or
503 when configured unhealthy. The fixture files are:

- [catalog-api.hcl](../../tools/nomad-sandbox/fixtures/jobs/catalog-api.hcl) —
  service job with `version` and `healthy` variables, a native Nomad HTTP
  check, a rolling update strategy and a dynamic port.
- [catalog-api-unschedulable.hcl](../../tools/nomad-sandbox/fixtures/jobs/catalog-api-unschedulable.hcl)
  — targets the unregistered `dc-unschedulable` datacenter so placement
  remains blocked.
- [catalog-api-v1.json](../../tools/nomad-sandbox/fixtures/variables/catalog-api-v1.json),
  [catalog-api-v2.json](../../tools/nomad-sandbox/fixtures/variables/catalog-api-v2.json)
  and [catalog-api-unhealthy.json](../../tools/nomad-sandbox/fixtures/variables/catalog-api-unhealthy.json)
  — variable values ready for Loom registration.
- `tools/nomad-sandbox/fixtures/source/` — the small Go HTTP service compiled
  into the sandbox image.

The HCL files are ordinary native jobspecs. Register `catalog-api.hcl` in
Loom with the matching variables JSON to prepare versions `v1`, `v2` and
the unhealthy variant. For direct Nomad use, set a shell variable and pipe
the jobspec into the server container's CLI:

```sh
export PROJECT="${NOMAD_LOOM_SANDBOX_PROJECT:-nomad-loom-sandbox}"

docker compose -f tools/nomad-sandbox/compose.yaml -p "$PROJECT" exec -T nomad-server \
  nomad job run -detach -var version=v1 - < tools/nomad-sandbox/fixtures/jobs/catalog-api.hcl

docker compose -f tools/nomad-sandbox/compose.yaml -p "$PROJECT" exec -T nomad-server \
  nomad job run -detach -var version=v2 - < tools/nomad-sandbox/fixtures/jobs/catalog-api.hcl

docker compose -f tools/nomad-sandbox/compose.yaml -p "$PROJECT" exec -T nomad-server \
  nomad job run -detach -var version=v1 -var healthy=false - < tools/nomad-sandbox/fixtures/jobs/catalog-api.hcl

docker compose -f tools/nomad-sandbox/compose.yaml -p "$PROJECT" exec -T nomad-server \
  nomad job run -detach - < tools/nomad-sandbox/fixtures/jobs/catalog-api-unschedulable.hcl
```

Running v1 then v2 for `catalog-api` replaces the service through a
rolling update. The unhealthy variant makes the native check fail and the
deployment fail. The unschedulable job remains blocked with no allocation.
Use `nomad job status catalog-api` and the Nomad UI to inspect deployments,
allocations and checks.

### Discovering addresses after recreation

`nomad up` and `nomad reset` print the current API and UI addresses. Host
port mappings are dynamic and change whenever containers are recreated,
so rediscover them after `nomad down`/`up`, `nomad reset` or other
container recreation. The Nomad UI is at the API address with `/ui/`
appended.

```sh
export PROJECT="${NOMAD_LOOM_SANDBOX_PROJECT:-nomad-loom-sandbox}"
docker compose -f tools/nomad-sandbox/compose.yaml -p "$PROJECT" port nomad-server 4646
```

That command prints `127.0.0.1:<port>`. Workload addresses also require the
allocation's current container port. After starting `catalog-api`, query
its native service registration and map its `Port` through the client
container:

```sh
API="http://$(docker compose -f tools/nomad-sandbox/compose.yaml -p "$PROJECT" port nomad-server 4646)"
curl -fsS "$API/v1/service/catalog-api"
docker compose -f tools/nomad-sandbox/compose.yaml -p "$PROJECT" port nomad-client 20000
```

Replace `20000` with the `Port` value returned by the service query. The
second command prints `127.0.0.1:<host-port>`; use that address with `/` or
`/health` to inspect the running fixture. Re-run both discovery commands
after recreation because a new allocation can also choose a different
container port.

### Persistence and cluster epoch

`nomad down` preserves the project volumes, including registered jobs and
Nomad runtime state. `nomad up` reconnects to those volumes and reports new
host port mappings. `nomad reset` removes only the selected project's
volumes and starts a new cluster.

When connecting a Loom registry to this sandbox as `nomad`, choose a
non-secret sample `nomad.cluster_epoch` such as `nomad-sandbox-1` and keep
it stable across ordinary `nomad down`/`up` cycles, container restarts and
Loom restarts. After `nomad reset`, or after any cluster replacement,
rollback or incompatible restore, the sandbox is a new cluster: before
reconnecting the existing Loom registry, change `nomad.cluster_epoch` to a
fresh value never used with that registry, for example
`nomad-sandbox-2`. Changing the epoch preserves registered definitions
while invalidating earlier runtime evidence. See the
[server lifecycle requirements](../product/mvp.md#server-lifecycle) and
[ADR-0025](../architecture/decisions/0025-running-versions.md).

The sandbox has no ACLs or TLS and is for loopback development only. It does
not start or configure a Loom server and does not require Loom storage to be
reset. To connect Loom to the sandbox, use explicit tokenless mode with the
discovered port. Tokenless mode forbids `token_file`, and changing the
configuration requires restarting Loom:

```hcl
nomad {
  region         = "global"
  address        = "http://127.0.0.1:<port>"
  ui_address     = "http://127.0.0.1:<port>/ui"
  authentication = "none"
  cluster_epoch  = "nomad-sandbox-1"
}
```

Keep `cluster_epoch` stable across ordinary `nomad down`/`up` cycles and Loom
restarts. Follow the [Nomad integration reference](nomad-integration.md) for
token-mode settings, rotation, least-privilege ACL policy, integration health
endpoints and the epoch rules after `nomad reset` or another cluster
replacement. See the
[annotated configuration](../../nomad-loom.hcl.example) for all settings.

### Manual verification checklist

After changing sandbox assets, fixtures or `loomdev nomad` commands, verify
the following on a fresh project:

1. Run `nomad up` from a clean project and open the printed UI address.
   Confirm the UI responds, the server has a leader, the client is ready and
   eligible, `raw_exec` is healthy, CPU capacity is positive, and container
   inspection shows UID/GID 10001 with no privileged mode, added
   capabilities, host socket or host bind mounts.
2. Submit the healthy v1 fixture directly or register its HCL and variables.
   Confirm it is placed, its native check succeeds, and `/` and `/health`
   respond through the discovered workload address.
3. Submit v2 for the same job. Confirm a rolling update replaces the
   allocation and the workload response reports v2.
4. Submit the unhealthy variant. Confirm the native check reports failure
   with HTTP 503 and the deployment fails.
5. Submit the unschedulable fixture. Confirm the evaluation is blocked and
   no allocation is created.
6. Run `nomad down`, then `nomad up`. Confirm registered definitions, job
   versions and state persist, running allocations are restored, and host
   API, UI and workload addresses are rediscovered after recreation.
7. Start a second sandbox with another `NOMAD_LOOM_SANDBOX_PROJECT` and an
   active workload. Run `nomad reset` on the first project while its workload
   is active. Confirm the first project becomes empty with fresh volumes and
   a new client identity, while the second project's jobs and workload stay
   intact.

### Platform support

| Platform | Status |
| --- | --- |
| Docker Desktop for macOS arm64 with Docker Compose | Verified with Nomad 2.0.6: clean image build and non-root server/client startup, UI inspection, CPU discovery (`10000`), writable allocation directory, client eligibility and actual placement, native checks, rolling update from v1 to v2, failed check and deployment, blocked placement, `down`/`up` definition and allocation persistence with rediscovered ports, and `reset` with an active workload while a second project stayed intact. |
| Native Linux amd64 with Docker Engine and Compose | Not verified. This is an explicit verification gap; validate image build, non-root startup, CPU capacity, restart persistence, checks, placement and reset isolation before claiming support. |
| Other Docker runtimes and operating systems | Not verified; do not assume support. |

### Troubleshooting

- If `docker compose version` fails, install Docker with the Compose plugin
  and check `PATH`. `doctor` does not check Docker because verification does
  not require it.
- If `nomad up` times out, inspect the containers with
  `docker compose -f tools/nomad-sandbox/compose.yaml -p "$PROJECT" ps` and
  `docker compose -f tools/nomad-sandbox/compose.yaml -p "$PROJECT" logs
  nomad-server nomad-client`. Check `/v1/status/leader`, `/v1/nodes` and
  `/v1/node/<id>` at the printed API address; ensure the client is `ready`
  and `eligible`, `raw_exec` is healthy and CPU capacity is positive.
- If allocation placement reports CPU exhaustion, confirm the client kept
  `cpu_total_compute = 10000`. If client startup reports allocation mount
  directory permissions, rebuild the image rather than adding privileges
  or host mounts; `/var/lib/alloc_mounts` must be owned by UID 10001.
- If a fixture address stops responding, re-run the address discovery
  commands. Port mappings change on recreation, and a container that was
  recreated may have a new host port.
- If a health check or deployment fails, inspect the allocation and its
  check with `nomad job status catalog-api` and `nomad alloc status <id>`
  inside the server container. The unhealthy fixture variant intentionally
  returns HTTP 503 from `/health`.
- If `nomad reset` does not remove the expected jobs, confirm the same
  `NOMAD_LOOM_SANDBOX_PROJECT` is set for both commands. Reset removes only
  the selected project; never use global Docker prune commands for sandbox
  cleanup. To clean up a project completely after manual work, run
  `docker compose -f tools/nomad-sandbox/compose.yaml -p "$PROJECT" down -v`.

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
