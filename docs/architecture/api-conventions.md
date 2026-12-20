# HTTP API conventions

The [OpenAPI contract](../../api/openapi.yaml) defines registry operations,
parameters, schemas, defaults, responses and examples. Follow it when
[implementing handlers](decisions/0011-openapi-contract.md). The
[job model](../product/job-model.md) defines registration, version
selection and dependency rules.

## Versioning

Loom versions its business API by major version in the URL path,
starting with `/v1`. API versions are independent of Loom software
releases.

Before the first release, follow the
[MVP development policy](../product/mvp.md#development-policy-before-the-first-release).

After the first release, keep backward-compatible additions under
the current prefix. Breaking changes require a new major prefix.

Health endpoints remain unversioned and report health through
the HTTP status alone.

## Resources

Use plural collection names. Nest versions under their job and identify
each version by its integer ID. Scope each request to one namespace.
For registration, derive the [job identity](../product/job-model.md#job-identity)
from the evaluated jobspec. The URL cannot override it.

Encode each job ID as a single URL path segment. Split the escaped path
before decoding each segment once. Otherwise an encoded slash in an ID
such as `a%2Fversions` could be mistaken for a route separator.

Browsers can normalize `.` and `..` path segments even when percent-encoded.
Apply the job model’s identifier restrictions at registration so every
registered job remains addressable.

## Requests and responses

Use JSON for registry request bodies and return resources directly.
Reject undeclared, empty or repeated query parameters. Reject unknown
JSON fields outside the caller-supplied variables object.

Report registry errors with the appropriate HTTP status, a stable
`code` and a human-readable `message`. Validation errors may name the
affected field but must never echo jobspec content or supplied values.

Keep original jobspecs and variable values out of metadata responses.
Only the source endpoint returns these inputs. The contract describes
current access to source. The [MVP registry requirements](../product/mvp.md#registry)
define the separate permission required for release.

## Concurrent edits

Require the job’s current [modification index](decisions/0010-job-modification-index.md)
for label edits, unregistration and changes to an existing default,
including changes made during registration. All versions share this index.

Check any supplied index atomically with the write. Reject stale or
missing required indexes without partial changes. After an index conflict,
refresh the job before retrying.
