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
each version by its integer ID. Scope job operations to one namespace.
Read a job's direct dependents under its resource path with
`GET /v1/jobs/{job_id}/dependents?namespace=default`. Like other nested job
resources, the path selects one job in the requested namespace and each result
identifies a consumer job in that namespace by ID. The
[OpenAPI contract](../../api/openapi.yaml) defines the response and error
behavior, and the [job model](../product/job-model.md#reproducible-definitions-and-dependencies)
defines dependency, default and removal rules.

Use `GET /v1/namespaces` to discover namespaces with registered jobs across
the registry. This read takes no namespace parameter and never contacts Nomad.

For registration, derive the [job identity](../product/job-model.md#job-identity)
from the evaluated jobspec. Neither the URL nor a client assertion can
override it.

Encode each job ID as a single URL path segment. Split the escaped path
before decoding each segment once. The ID `a%2Fversions` travels as
`a%252Fversions`. A second decoding pass would introduce a
[forbidden slash](decisions/0021-job-id-slashes.md).

Browsers can normalize `.` and `..` path segments even when percent-encoded.
Apply the job model’s identifier restrictions at registration so every
registered job remains addressable.

## Requests and responses

Use JSON for registry request bodies and return resources directly.
Reject undeclared, empty or repeated query parameters. Reject unknown
JSON fields outside the caller-supplied variables object.

Keep original jobspecs and variable values out of metadata responses.
Only the source endpoint returns these inputs. The contract describes
current access to source. The [MVP registry requirements](../product/mvp.md#registry)
define the separate permission required for release.

## Evaluation and registration

The [registration review decision](decisions/0015-registration-review.md)
defines read-only evaluation and identity checks.
Apply the same input semantics, evaluation limits and target restrictions
to read-only evaluation and registration. Evaluation stays local and has
no registry or workload side effects. It reserves no job, version or
prerequisite. Registration reports the outcome and sanitized warnings
from [target validation](decisions/0023-registration-validation.md)
separately from local input diagnostics.

An optional reviewed target guards against a change in evaluated identity.
Registration independently evaluates the inputs and rejects a mismatch
without writing, even when the supplied index is current. The assertion
never overrides the evaluated target. It is independent of the
[modification index](#concurrent-edits), which guards against concurrent
registry edits.

## Errors and diagnostics

Report registry errors with the appropriate HTTP status, a stable
`code` and a human-readable `message`. Clients use the status and code
for recovery. Never parse message text to identify a field or location.

Evaluation and registration errors may include a structured `diagnostic`
alongside the code and message. It identifies the affected `jobspec` or
`variables` input when known. Include a one-based line and Unicode
grapheme-cluster column only when they reliably locate the error in the
submitted input; omit the location when unknown. Local validation and
server diagnostics use the same convention, so clients map locations to
editor text without splitting grapheme clusters. Clients must handle
errors without a location or without a diagnostic. Never echo jobspec
content, supplied variable values or raw parser output. Dependency
errors keep their existing code and message contract without input
diagnostics.

Distinguish a confirmed rejection before commit from a request whose
outcome is unknown. A lost response or client timeout does not establish
that a write failed. Clients must not automatically repeat such writes.

## Concurrent edits

Require the job’s current [modification index](decisions/0010-job-modification-index.md)
for label edits, unregistration and changes to an existing default,
including changes made during registration. All versions share this index.

Check any supplied index atomically with the write. Reject stale or
missing required indexes without partial changes. After an index conflict,
refresh the job before retrying.
