# Nomad Loom

Nomad Loom is an open-source project that aims to let operators start and
stop HashiCorp Nomad jobs without needing the jobspec or permission to edit
it. Developers register job versions and declare their dependencies.
Operators choose when to run them.

**Project status** — Nomad Loom is in early development. The server runs
locally with SQLite and HTTP health checks. Job operations are still planned.

## Run locally

With [Go](https://go.dev/dl/) 1.27 or later, run these commands from the
repository root. No Nomad cluster or other service is required.

```sh
go test ./...
go build -o nomad-loom .
./nomad-loom
```

Loom validates configuration, initializes logging, opens SQLite and applies
migrations before starting server components. It prints `Nomad Loom` when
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

The listener uses plain HTTP without authentication. Keep the loopback
default unless access is restricted by other means.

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

Server configuration uses HCL v2 and is separate from Nomad job definitions.
Each of the three blocks (`http`, `logging`, `storage`) is optional and can
appear once without labels. Omitted settings keep their defaults, even in
empty blocks. For more detail during local development, use this `local.hcl`
example.

```hcl
logging {
  format = "text"
  level  = "DEBUG"
}
```

Loom writes server diagnostics to stderr and the banner to stdout.

**Migrate existing flat settings before restarting Loom.** Move each old
attribute into the block shown below and remove its prefix. For example,
`logging.level` means `level` inside the `logging` block, as shown above.
Keep `drain_timeout` at the root. Loom rejects old attributes even when
mixed with blocks. Preserve your database path to reopen the same store.

Values must evaluate to strings except for `http.port`, which requires a
whole number. Use `8080` instead of `"8080"`. Explicit `null` is invalid.

| Optional setting | Old attribute | Default | Accepted values |
| --- | --- | --- | --- |
| `http.address` | `http_address` | `127.0.0.1` | IPv4 or IPv6 address without brackets or zone |
| `http.port` | `http_port` | `8080` | Integer from 0 to 65535. Use 0 for an OS-assigned port reported at INFO. |
| `logging.format` | `log_format` | `json` | `json` (one record per line) or `text` (key-value pairs) |
| `logging.level` | `log_level` | `INFO` | `DEBUG`, `INFO`, `WARN` or `ERROR` (case-insensitive) |
| `storage.backend` | `storage_backend` | `sqlite` | `sqlite` |
| `storage.path` | `storage_path` | `nomad-loom.db` | Local database file path, absolute or relative to the working directory |
| `drain_timeout` | Unchanged | `30s` | Positive [Go duration](https://pkg.go.dev/time#ParseDuration) string such as `"500ms"`, `"20s"` or `"1m"` |

The level is the minimum severity to emit. At `INFO`, Loom reports successful
configuration validation and the listening port. At `DEBUG`, it also reports the logging format and
threshold. Keep credentials, tokens, sensitive configuration and raw jobspecs
out of logs at every level. The deployment environment handles collection
and rotation.

An unreadable file, malformed HCL, unknown argument or block, or invalid
setting causes Loom to emit a JSON error on stderr and exit with a nonzero
status. Logging settings take effect only after validation succeeds.
Restart Loom to apply changes. Loom does not merge files or read
environment overrides.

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

Loom creates a missing database and applies migrations on startup.
Check the path before restarting after storage loss, since a missing file
starts an empty store. An inaccessible database, an unrelated schema or
an unsupported schema version causes startup to fail with a nonzero exit.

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
