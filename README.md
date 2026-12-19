# Nomad Loom

Nomad Loom is an open-source project that aims to let operators start and
stop HashiCorp Nomad jobs without needing the jobspec or permission to edit
it. Developers register job versions and declare their dependencies.
Operators choose when to run them.

**Project status** — Nomad Loom is in early development. The server runs
locally with SQLite, HTTP health checks and a job registry. Starting and
stopping workloads are still planned.

## Run locally

With [Go](https://go.dev/dl/) 1.27 or later, run these commands from the
repository root. No Nomad cluster or other service is required.

```sh
go test ./...
go build -o nomad-loom .
./nomad-loom
```

Loom validates configuration, initializes logging and opens or creates the
SQLite database before starting server components. It prints `Nomad Loom` when
startup succeeds and stays in the foreground. Startup does not contact
Nomad. If a required step fails, Loom reports the error on stderr, releases
resources and exits with a nonzero status.

Press Ctrl+C or send `SIGTERM` to shut down. Loom stops accepting work
and gives in-flight work a [shared drain period](#shutdown-timing) of
30 seconds by default. It then interrupts remaining work and waits for
cleanup before closing SQLite. With no work
in progress, shutdown proceeds immediately. Stopping Loom never stops
Nomad workloads.

Run `./nomad-loom` again from the same directory to reopen the database.
See the [development guide](CONTRIBUTING.md#development) for additional checks.

### Health checks

After the startup banner appears, check both endpoints from another terminal.

```sh
curl -i http://127.0.0.1:8080/health/live
curl -i http://127.0.0.1:8080/health/ready
```

Both GET endpoints return an empty body and work without Nomad.

| While reachable | `/health/live` | `/health/ready` |
| --- | --- | --- |
| Storage available | 200 | 200 |
| Storage unavailable or shutting down | 200 | 503 |

Each readiness request checks the original database file and Loom
application ID. It briefly takes a SQLite write lock, writes the same ID
and rolls back without committing changes. This exercises the rollback
journal and adds disk I/O. It cannot guarantee that a future commit will
succeed. A competing writer, an unwritable journal or a probe exceeding
the one-second timeout can cause a 503. The next request checks again.

During shutdown the listener closes, so new connections may fail before
receiving a response.

### Register a job

**Keep the plain HTTP listener on loopback and restrict access to trusted
users.** There is no authentication. Anyone who can reach the listener can
read all source and variables, write versions, edit defaults and labels,
unregister jobs, and run HCL evaluation inside the server process. The
database stores original source and variable values in plaintext.

With the server running, register a local service definition from another
terminal. Registration never contacts Nomad or starts the job.

```sh
curl -i -H 'Content-Type: application/json' http://127.0.0.1:8080/v1/jobs \
  --data '{"jobspec":"job \"catalog\" {\n  task \"api\" { driver = \"docker\" }\n}"}'
```

On an empty registry, expect HTTP 201 and
`{"job_id":"catalog","namespace":"default","version":1}`. Repeating the
request creates another version and preserves the first default. The
`Location` header identifies the version.

By default Loom accepts up to 1 MiB of JSON, evaluates up to four jobspecs
at once and allows 10 seconds for registration. These responses leave the
registry unchanged.

| Response | What to do |
| --- | --- |
| 413 `request_too_large` | Reduce the request body or check the configured limit. |
| 503 `evaluation_busy` | Retry when an evaluation slot is free. |
| 503 `registration_timeout` | Check the jobspec and storage latency before retrying. |

**Check the registry before retrying.** A lost response, client timeout or
HTTP 500 can occur after Loom has saved the version. If Loom reports that
the version was registered but the response could not be encoded, the
registration succeeded. Repeating it can create another version.
See the [registration fields](docs/architecture/api-conventions.md#registration)
and [OpenAPI contract](api/openapi.yaml) for details.

### Inspect registered jobs

After the example registration, list jobs, inspect the job, list versions
and inspect version 1. These reads work without Nomad.

```sh
curl http://127.0.0.1:8080/v1/jobs
curl http://127.0.0.1:8080/v1/jobs/catalog
curl http://127.0.0.1:8080/v1/jobs/catalog/versions
curl http://127.0.0.1:8080/v1/jobs/catalog/versions/1
```

Jobs appear alphabetically by ID. Versions appear newest first with
`is_default` marking the current default. Version details include only
direct dependency pins. Each request uses one namespace, `default` unless
you append a query such as `?namespace=production`.

**The source response includes unmasked values.** Use this separate route
only in a trusted terminal. Decode the JSON string in `jobspec` to recover
the exact original HCL. The `variables` object contains the supplied inputs.

```sh
curl http://127.0.0.1:8080/v1/jobs/catalog/versions/1/source
```

### Change the default or edit a label

Read the job's `modify_index` before each edit. For example, after running
the registration example twice on an empty registry, the index is 2.
Select version 2 as the default, then label version 1 using the new index.

```sh
curl -i -X PUT -H 'Content-Type: application/json' http://127.0.0.1:8080/v1/jobs/catalog/default \
  --data '{"version":2,"modify_index":2}'
curl http://127.0.0.1:8080/v1/jobs/catalog
curl -i -X PUT -H 'Content-Type: application/json' http://127.0.0.1:8080/v1/jobs/catalog/versions/1/label \
  --data '{"label":"previous","modify_index":3}'
```

Set a nonblank label or send `"label":null` to clear it. Both edits
return HTTP 204 and leave definitions, dependency pins and workloads
untouched. Only changes advance the shared index. Even an unchanged value
requires a current index. On HTTP 409, read the job again and review the
change before retrying.

### Unregister a job

**This deletes all registered versions, including their source and variables.**
Loom does not check whether the job is running or stop it in Nomad.

Read the current `modify_index` and send it in the query without a request
body. After both edits above, the example job has index 4.

```sh
curl http://127.0.0.1:8080/v1/jobs/catalog
curl -i -X DELETE 'http://127.0.0.1:8080/v1/jobs/catalog?modify_index=4'
```

Expect HTTP 204. Any version of another job that depends on this job,
even a non-default version, blocks removal with HTTP 409 `job_referenced`.
Changing the default leaves those references intact. For HTTP 409
`modify_index_conflict`, inspect the job again before retrying.
Re-registering the same job continues both counters and makes the new
version the default.

### Server configuration

Nomad Loom reads `nomad-loom.hcl` from the working directory if present.
If the file is absent or empty, Loom uses defaults. To customize them,
copy the [annotated example](nomad-loom.hcl.example) from the repository
root if you don't already have a local configuration.

```sh
cp nomad-loom.hcl.example nomad-loom.hcl
```

Git ignores the local copy at the repository root. To select a different
file, pass its path explicitly. Only that file is read, and it must exist.

```sh
./nomad-loom -config ./local.hcl
```

Restart Loom to apply changes.

Set `nomad.region` to the single region targeted by this installation.
It defaults to `global`, so existing configurations remain valid. Local
validation uses this region when a jobspec omits it and rejects jobs that
target another region or multiple regions. Startup requires no Nomad
connection.

The optional `registry` block controls registration and edit limits.
`max_registration_body_size` applies to the entire JSON body of registration,
default and label requests. Larger bodies return HTTP 413.

| Setting | Default | Accepted values |
| --- | --- | --- |
| `max_concurrent_evaluations` | 4 | Positive whole number of evaluations per server |
| `max_registration_body_size` | `"1MiB"` | Positive whole number followed by `B`, `KiB` or `MiB` |
| `registration_timeout` | `"10s"` | Positive Go duration up to and including `13s` |

Loom reserves at least two seconds for the response before the fixed
15-second HTTP write timeout. The registration timer starts at handler entry
and includes evaluation and storage. The listener also limits request reads
to five seconds. An expired evaluation retains its slot until it finishes.
Loom discards its result and waits for outstanding evaluations during
shutdown. If a database commit has already started, Loom waits for its
outcome and reports success if it committed and the connection is writable.

### Shutdown timing

All components share one `drain_timeout`. The timer starts once Loom stops
accepting work. Cleanup can extend beyond this period, so give the process
extra time to exit before sending a forced termination signal. Zero,
negative, unitless and unlimited values are invalid.

If you run Loom as a Nomad task, set the task's
[`kill_timeout`](https://developer.hashicorp.com/nomad/docs/job-specification/task#kill_timeout)
longer than Loom's drain period. Nomad defaults to 5 seconds and caps the
task timeout at the client's
[`max_kill_timeout`](https://developer.hashicorp.com/nomad/docs/configuration/client#max_kill_timeout),
which defaults to 30 seconds. With both products' defaults, Nomad could
force Loom to exit before draining finishes.

For example, set `kill_timeout = "30s"` in the Nomad task block and use
this setting in `nomad-loom.hcl` to leave roughly 10 seconds for cleanup.

```hcl
drain_timeout = "20s"
```

### SQLite storage

Use a private, writable directory on durable local storage. For example,
create `/var/lib/nomad-loom/` for the server account and set `storage.path`
to `/var/lib/nomad-loom/nomad-loom.db`. The directory must already exist.
Use one active server per database. SQLite URIs and `:memory:` are unsupported.

Loom initializes a missing or empty database on startup. Check the path
after storage loss to avoid starting with an empty store. Protect the
database and [backups](#backup-and-restore) because registered jobspecs
and variable values are stored unmasked.

During [pre-MVP development](docs/architecture/decisions/0012-pre-mvp-schema.md),
Loom opens only its current SQLite schema. Startup fails on inaccessible,
unrelated or incompatible databases, including Phase 1 stores. To start
fresh, set `storage.path` to an unused filename in a writable directory.
The original file remains available to a matching Loom build.

### Backup and restore

Stop Loom cleanly and close other database clients. Keep them stopped
during the copy. If a journal or WAL remains, allow SQLite to recover and
close cleanly before copying. Keep the backup on separate, protected
storage. With the default path and a mounted backup directory, run

```sh
cp nomad-loom.db /mnt/backup/nomad-loom.db
```

Restore into an empty directory to avoid stale database or sidecar files.
Run the following as the server account with the same Loom version and
the `sqlite3` CLI on your PATH. This example uses the default settings.
It checks that the copy is nonempty, has Loom's application ID and passes
SQLite's integrity check before starting Loom.

```sh
cp /mnt/backup/nomad-loom.db nomad-loom.db &&
  test -s nomad-loom.db &&
  id=$(sqlite3 -readonly nomad-loom.db 'PRAGMA application_id') &&
  test "$id" = 1280266061 &&
  integrity=$(sqlite3 -readonly nomad-loom.db 'PRAGMA integrity_check') &&
  test "$integrity" = ok &&
  nomad-loom
```

If any step fails, stop and investigate before starting Loom. A separate
startup with a missing database would create an empty store. For custom
settings, use the configured path throughout and pass `-config` to the
final command. Verify that startup succeeds and the expected data is
present. Changes after the backup may be lost.

## Why Loom?

An operator shuts down a test database on Friday. On Monday, they should
be able to select the registered job and start it again without tracking
down a `.nomad` file, asking for a new release, or making a Git commit.

Loom keeps the job definitions and coordinates operator requests. **Nomad
runs the workloads and is the source of truth for runtime state.** If
someone stops a job directly in Nomad, refreshing its status in Loom
should show that it stopped and leave it stopped.

## Planned capabilities

- Register a native Nomad jobspec without starting the job.
- Delegate start and stop permissions separately from editing definitions.
- Choose a default version and let authorized operators run other versions.
- Coordinate startup and shutdown across dependent jobs.
- Show job status and explain blocked operations through a web interface or API.

Reusable jobspec components and searchable execution history are also
under consideration.

## Example use case

Consider a photo library. The catalog API needs PostgreSQL, while the
thumbnail worker needs both PostgreSQL and access to image storage.
Each arrow shows a readiness requirement.

```mermaid
flowchart LR
    DB[PostgreSQL] -->|Accepting connections| API[Catalog API]
    DB -->|Accepting connections| Worker[Thumbnail worker]
    Store[Image storage] -->|Ready| Worker
```

When an operator starts all four jobs, Loom can start PostgreSQL and
image storage in parallel. The catalog API can start as soon as
PostgreSQL accepts connections. If the storage check times out, the API
can still serve photo metadata while Loom shows the operator why the
thumbnail worker is blocked.

## Documentation

- [Product overview](docs/product/overview.md) covers use cases, scope, and design principles.
- [MVP scope](docs/product/mvp.md) covers release criteria, proposed phases, and open decisions.
- [Job model](docs/product/job-model.md) defines identity, versions, and dependencies.
- [Open product questions](docs/product/open-questions.md) lists unresolved scenarios.
- [Architecture principles](docs/architecture/principles.md) describe component boundaries.
- [HTTP API conventions](docs/architecture/api-conventions.md) cover versioning and health endpoints.
- [Technology stack](docs/architecture/tech-stack.md) distinguishes accepted choices from candidates.
- [Architecture decisions](docs/architecture/decisions/README.md) explain the reasoning behind key design choices.
- [Naming conventions](docs/architecture/naming-conventions.md) lists names for the CLI, configuration, and other public identifiers.

## Contributing

Feedback on real Nomad workflows is especially useful at this stage.
What checks do you run before starting a dependent job? How do you recover
when only part of a system starts? See the [contribution guide](CONTRIBUTING.md)
for the pull request workflow.

## License

Nomad Loom is licensed under the [Mozilla Public License 2.0](LICENSE).

Nomad Loom is an independent project. It is not affiliated with or endorsed
by HashiCorp. Nomad is a trademark of HashiCorp.
