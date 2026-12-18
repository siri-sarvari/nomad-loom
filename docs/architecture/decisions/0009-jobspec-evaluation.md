# ADR-0009 — Evaluate the original jobspec for each submission

## Status

Accepted for the MVP.

## Context

A developer may expect `uuidv4()` to produce a fresh value on each run.
A local file referenced by the jobspec belongs to the developer's
environment. Reading that path on the Loom server could expose its files.

## Decision

Store the original HCL and separate variable values as immutable inputs.
Use Nomad's `jobspec2` with `AllowFS: false` for local validation and
identity at registration. Repeat that evaluation for each submission.
Never use the Loom server’s environment to supply jobspec variables.
Check the resulting namespace, job ID and region against the intended
target, then submit that same checked job. Reject a mismatch.

## Alternatives considered

A saved `api.Job` avoids parsing again but freezes generated values,
including expressions derived from them. Bundling local files would
require storing and isolating those inputs for every version.

## Consequences

Evaluating jobspecs in the server process keeps Loom in one executable
and avoids supervising a helper process. Evaluation shares CPU and memory
with the rest of the server, so the MVP assumes trusted users register jobs.

The [native filesystem guard](https://github.com/hashicorp/nomad/blob/main/jobspec2/functions.go#L101-L109)
also disables path helpers such as `basename()` and `dirname()`. Runtime
templates and artifacts remain Nomad's responsibility. Parser upgrades
can affect existing versions. An unstable identity may pass registration
and fail at submission.

## Conditions for reconsideration

Revisit if users need local files or identical evaluated submissions.
Reconsider process isolation before allowing mutually untrusted users
to register jobs.

## References

[Immutable versions](0003-immutable-job-versions.md) and
[job identity](0002-job-identity.md)
