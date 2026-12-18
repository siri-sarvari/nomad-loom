# HTTP API conventions

## Versioning

Loom versions its business API by major version in the URL path, starting
with `/v1`. API versions are independent of Loom software releases.

Keep backward-compatible additions under the current prefix. Breaking
changes require a new major prefix, such as `/v2`.

The [health endpoints](../../README.md#health-checks) remain unversioned
at `/health/live` and `/health/ready`.

## Resources

Use plural collection names. Nest versions under their job and identify
each version by its integer ID, for example `/v1/jobs/catalog-api/versions/3`.
Append `/source` to retrieve that version's original jobspec.

## Namespaces

List and address jobs in one namespace per request. The `namespace`
query parameter defaults to `default`. The MVP does not support
`namespace=*` for cross-namespace listing.

```http
GET /v1/jobs
GET /v1/jobs/catalog-api?namespace=production
GET /v1/jobs/catalog-api/versions/3/source?namespace=production
```

## Registration

Use `POST /v1/jobs` for both new jobs and subsequent versions. Loom derives
the job ID and namespace from the evaluated jobspec. An omitted namespace
defaults to `default`. Callers cannot override the identity via the URL.

Every successful registration creates a new version, even for an identical
submission. The response includes the job ID, namespace and assigned
version number. Registration never starts a workload.

### Request body

Send `application/json`. Only `jobspec` is required.

| Field | Meaning | If omitted |
| --- | --- | --- |
| `jobspec` | Native Nomad HCL source as a JSON string | Reject the request |
| `variables` | JSON object of input values, stored separately from the source | `{}` |
| `label` | Optional display string | Unset |
| `dependencies` | Array of exact versions of other jobs in the same namespace | `[]` |
| `set_default` | Boolean requesting that the new version become the default | `false` |

Each dependency specifies a string `job_id` and an integer `version`,
for example `{"job_id":"postgres","version":2}`. The referenced version
must already be registered.

The first version always becomes the default. Later registrations keep
the current default unless `set_default` is `true`.
