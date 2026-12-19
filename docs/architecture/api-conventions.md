# HTTP API conventions

The [OpenAPI contract](../../api/openapi.yaml) defines the wire format for
[handwritten handlers](decisions/0011-openapi-contract.md). Use JSON request
bodies and return resources directly. Errors use the appropriate HTTP status, a stable
`code` and a human-readable `message`.

## Versioning

Loom versions its business API by major version in the URL path, starting
with `/v1`. API versions are independent of Loom software releases.

Keep backward-compatible additions under the current prefix. Breaking
changes to a released API contract require a new major prefix, such as
`/v2`.

The health endpoints remain unversioned
at `/health/live` and `/health/ready`.

## Resources

Use plural collection names. Nest versions under their job and identify
each version by its integer ID, for example `/v1/jobs/catalog-api/versions/3`.

Encode each job ID as a single URL path segment. Split the escaped path
before decoding each segment once. For example, `/v1/jobs/a%2Fversions`
inspects the job `a/versions`, while `/v1/jobs/a/versions` lists versions
of `a`.

Browsers can normalize `.` and `..` path segments even when percent-encoded.
Loom rejects registration when the evaluated job ID is exactly `.` or `..`
and also excludes `...` for compatibility. These requests return
`400 invalid_jobspec` and leave the registry unchanged.

List jobs alphabetically by ID. Job metadata includes `job_id`, `namespace`,
`default_version`, `version_count` and `modify_index`.

List versions newest first by number. Each summary contains `version`,
`label`, `registered_at` and `is_default`. Version detail adds the job ID,
namespace and direct dependencies. Only the `/source` endpoint returns
the original `jobspec` and all supplied `variables` without masking.
The [MVP](../product/mvp.md) requires separate permission to read source.
See the [OpenAPI contract](../../api/openapi.yaml) for current enforcement.
Validation errors may name the affected field but must never echo
jobspec content or supplied values.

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
submission. Return `201 Created` with `job_id`, `namespace` and the assigned
`version`. Registration never starts a workload.

### Request body

Send `application/json`. Changes to an existing default also require the
[current modification index](#concurrent-edits).

| Field | Meaning | If omitted |
| --- | --- | --- |
| `jobspec` | Native Nomad HCL source as a JSON string | Reject the request |
| `variables` | JSON object of input values, stored separately from the source | `{}` |
| `label` | Optional display string | Unset |
| `dependencies` | Array of exact versions of other jobs in the same namespace | `[]` |
| `set_default` | Boolean requesting that the new version become the default | `false` |
| `modify_index` | Current job index | Reject if changing an existing default |

Each dependency specifies a string `job_id` and an integer `version`,
for example `{"job_id":"postgres","version":2}`. The referenced version
must already be registered.

The first version always becomes the default. Later registrations keep
the current default unless `set_default` is `true`.

## Concurrent edits

Read the job's [modification index](decisions/0010-job-modification-index.md)
and supply it when editing a label, changing the default or unregistering
the job. These edits share one index. Reject stale or missing indexes
without partial changes. Refresh the job before retrying.

- `PUT /v1/jobs/{job_id}/default` selects an existing `version`.
- `PUT /v1/jobs/{job_id}/versions/{version}/label` sets `label` or
  clears it with `null`.
- `DELETE /v1/jobs/{job_id}?modify_index=4` unregisters the whole job.
  Send the current index in the query and omit the body. Any incoming
  reference from another registered version blocks removal. Phase 2
  checks only the registry, so a running job can be unregistered.

All three return `204 No Content` on success. A failed index check during
registration leaves the version history and default untouched.
