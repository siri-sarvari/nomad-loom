# HTTP API conventions

The [OpenAPI contract](../../api/openapi.yaml) defines business operations,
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
the HTTP status alone. Keep the Nomad probe independent of Loom liveness
and readiness. A versioned integration status read can succeed while
reporting an unavailable cluster. Both use the same observation.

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

Encode each job ID as a single URL path segment and decode each segment once
without rewriting the evaluated ID. The ID `a%2Fversions` travels as
`a%252Fversions`, and `catalog%2Eapi` remains distinct from `catalog.api`.
Reject a literal forward slash in an evaluated ID during local review and
registration instead of accepting legacy slash routing
([ADR-0021](decisions/0021-job-id-slashes.md)). A second decoding pass would
turn a supported literal escape into a forbidden slash.

Browsers can normalize `.` and `..` path segments even when percent-encoded.
Apply the job model’s identifier restrictions at registration so every
registered job remains addressable.

## Commands and observations

Use separate job-scoped POST actions for Run and Stop. Reserve DELETE
on the job for unregistration. An eligibility read advises the caller,
while DELETE rechecks all removal conditions.

Return HTTP 200 for an acknowledged submission or a Stop requiring no
write. Distinguish the two in the result. Include the operation ID for
persisted attempts, including errors. A job's latest operation can change
before the next read. Never use it to resolve a lost response without
evidence linking it to that request. See the
[command outcome decision](decisions/0024-lifecycle-operations.md).

Keep registry reads independent of Nomad. Give namespace-wide runtime
summaries their own collection so a literal job ID such as `statuses`
remains addressable. Read individual status and checks separately under
the job. A failed check lookup leaves a successful status read usable.

## Requests and responses

Use JSON for business request bodies and return resources directly.
Reject undeclared, empty or repeated query parameters. Reject unknown
JSON fields outside the caller-supplied variables object.

Keep original jobspecs and variable values out of metadata responses.
Only the source endpoint returns these inputs. Require the separate
[source permission](../product/mvp.md#registry). Exclude delegated
credentials, internal cluster addresses and raw upstream errors from
responses, including diagnostics and integration status.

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

Report business API errors with the appropriate HTTP status, a stable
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

Reserve 401 and 403 for Loom authentication and authorization. Use 503
for an unavailable Nomad connection or denied delegated access, with
distinct codes. Use 400 for invalid definitions and 502 for submission
rejection or uncertain dispatch, distinguishing the outcomes by code.
Return 409 when an operation conflicts or needs confirmation.

## Concurrent edits

Require the job’s current [modification index](decisions/0010-job-modification-index.md)
for label edits, unregistration and changes to an existing default,
including changes made during registration. All versions share this index.

Check any supplied index atomically with the write. Reject stale or
missing required indexes without partial changes. After an index conflict,
refresh the job before retrying.

A default Run can supply the registry index. Check it when resolving the
default. Bind acknowledgement of a prior uncertain attempt to its
operation ID. For [unidentified versions](../product/job-model.md#running-versions-and-external-changes),
bind Stop confirmation solely to Nomad's current job modification index
(`JobModifyIndex`). The displayed Nomad version and Loom registry index
cannot substitute for it. Accept both acknowledgements together. Recheck
each required value under per-job exclusion and request fresh confirmation
if it changed.
