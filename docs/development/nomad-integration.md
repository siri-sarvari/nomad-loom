# Nomad integration

This reference describes the server-side Nomad client configuration,
delegated identity policy and integration health observations during MVP
development. Follow the
[operational constraints](../product/mvp.md#operational-constraints) and
[credential policy](../architecture/decisions/0022-nomad-request-identity.md).
Until Loom's own authentication and permissions exist, use real Nomad
credentials only in an isolated development environment.

## Configure the client

Omitting `nomad.address` disables integration, including both Nomad health
endpoints, while registry operations remain available. A configured address
requires an explicit authentication mode and a nonblank `nomad.cluster_epoch`.
The settings are validated at startup without contacting Nomad, so Loom can
start during a cluster outage. Invalid settings or an unreadable required token
file stop startup before storage is opened.

The `nomad.address` value must be an absolute `http` or `https` origin without
a path, credentials, query or fragment. The optional `nomad.ui_address` is the
separate browser-facing base URL, such as `https://nomad.example.test:4646/ui`,
and is never derived from the server-side address. It may include a path and
may be set while integration is disabled. `authentication`, `token_file` and
`cluster_epoch` require `nomad.address`; setting any of them while integration
is disabled is rejected at startup. Never include credentials, a query or a
fragment in either URL. See the [annotated example](../../nomad-loom.hcl.example)
for every accepted setting.

### Token authentication

Token mode reads one dedicated file once at startup, requires verified HTTPS
using the host system trust store, and rejects `http` addresses:

```hcl
nomad {
  region         = "global"
  address        = "https://nomad.example.test:4646"
  ui_address     = "https://nomad.example.test:4646/ui"
  authentication = "token"
  token_file     = "/etc/nomad-loom/nomad.token"
  cluster_epoch  = "production-2026-01"
}
```

`token_file` is required in token mode. It must be a readable file containing
one nonblank token, with optional surrounding whitespace. Do not set
`token_file` when `authentication = "none"`. Loom does not apply
`NOMAD_TOKEN`, `NOMAD_ADDR`, `NOMAD_CACERT`, `NOMAD_SKIP_VERIFY` or other Nomad
environment settings, accepts no inline token or custom CA setting, and has no
fallback identity.

To rotate the credential, replace the token file and restart Loom. There is no
live reload. A stopped or unreachable Nomad server does not keep Loom from
starting. Operations that contact Nomad make their own fresh requests, report
unavailability until connectivity returns, and do not rely on this health
probe or its cached observation.

### Explicit tokenless mode

Use tokenless mode only for clusters with ACLs disabled. It permits `http` or
`https` and forbids `token_file`:

```hcl
nomad {
  region         = "global"
  address        = "http://127.0.0.1:4646"
  ui_address     = "http://127.0.0.1:4646/ui"
  authentication = "none"
  cluster_epoch  = "nomad-sandbox-1"
}
```

The [interactive sandbox](loomdev.md#interactive-nomad-sandbox) is a loopback,
ACL-free development cluster and uses this mode. Keep it isolated and follow
its address discovery instructions after recreating containers.

## Cluster epoch

Whenever `nomad.address` is set, `nomad.cluster_epoch` must be a nonblank,
opaque, operator-chosen string. Loom carries it through runtime services as the
boundary for runtime evidence. It is not a secret and is not discovered from
Nomad.

Keep the epoch stable through ordinary Loom restarts, upgrades, Nomad restarts
and credential rotation. Before reconnecting Loom after a cluster replacement,
rollback or incompatible restore of either Loom or Nomad, choose a fresh value
never used with this registry, for example `production-2026-02`. If
continuity is uncertain, change it. Changing the epoch preserves registered
definitions, versions, defaults and dependencies while invalidating earlier
runtime evidence. It does not override the database's region guard; restore
the original region or use a fresh storage path.

## Least-privilege Nomad ACL policy

Use a dedicated Nomad client token for Loom. Grant capabilities only in the
namespaces Loom manages, and never use a management token. For Nomad 2.0 and
later, the minimum Phase Four capabilities are:

```hcl
namespace "default" {
  capabilities = [
    "list-jobs",      # list jobs and runtime summaries
    "read-job",       # validate and inspect jobs, allocations and checks
    "register-job",   # Run or update a registered job version
    "deregister-job", # Stop without purging the job
  ]
}
```

Add one `namespace` block for each managed namespace. Omit capabilities Loom
does not use in your deployment; for example, a cluster that only uses Loom's
health checks needs only a valid token, and the current development build does
not yet call the job operations listed above. Do not grant `purge-job`, log or
filesystem access, allocation exec, node management, agent operations or
operator access. The health probe itself calls the unauthenticated leader
status endpoint and, in token mode, the self-token endpoint that accepts any
valid ACL token; it does not prove action or namespace permissions. On Nomad
versions without the finer-grained `register-job` and `deregister-job`
capabilities, `submit-job` is the coarse-grained alternative, but it grants
broader stop and update abilities than Loom needs.

A denial on a scoped job, namespace or validation action is reported only in
that context. It never establishes a global credential failure.

## Health and status observations

`/health/live` and `/health/ready` remain independent of Nomad. `/health/nomad`
is a status-only probe with an empty body: it returns `200` when the configured
region has a reachable leader and the configured authentication is satisfied,
and `503` when integration is disabled, the region has no leader, the endpoint
is unreachable, or authentication fails. During shutdown, readiness continues
to follow Loom's own storage and lifecycle state.

`GET /v1/nomad/status` reports the same observation as JSON with HTTP `200` for
every reportable state, including disabled and unavailable states. Its
[OpenAPI contract](../../api/openapi.yaml) defines the stable fields:

- `configured` and `region`.
- `status`: `disabled`, `unavailable`, `online` or `authentication_failed`.
  A retained credential rejection keeps `authentication_failed` visible even
  during a later outage.
- `reachability`: `unknown`, `reachable` or `unreachable`, where `reachable`
  requires a confirmed leader in the configured region. `observed_at` records
  the latest leader observation attempt, including unreachable or no-leader
  results.
- `authentication`: `not_configured`, `tokenless`, `unknown`, `verified` or
  `rejected`. `verified` requires a successful current self-token check.
  `rejected` is retained in memory until a later successful self-token check or
  a Loom process restart; `credential_rejected_at` keeps the first confirmation
  time until it clears.

Health and status requests share one short-lived lazy observation: a request
refreshes it when never observed or older than 15 seconds, concurrent requests
coalesce, and each probe is bounded to two seconds. Registry and job reads never
trigger or share this probe cache. A failed refresh updates reachability and
its observation time without erasing a retained credential rejection. Scoped
permission denials never set the global rejection state.

Restarting Loom clears the in-memory rejection. If Nomad is still offline after
restart, status reports unavailable with no `credential_rejected_at` until a
new probe confirms authentication or rejects the credential again. Responses
and logs never include credentials, token identifiers, internal addresses or
raw upstream authentication diagnostics.

Token mode targets Nomad 2.0 and later. Older Nomad releases may return HTTP 404
for an invalid self token instead of 401 or 403; this probe treats only 401 and
403 as confirmed credential rejection, so such releases do not provide an
unambiguous rejection result.
