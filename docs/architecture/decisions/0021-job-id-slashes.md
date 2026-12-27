# ADR-0021 — Exclude forward slashes from job IDs

## Status

Accepted for the MVP.

## Context

Loom needs to address the same job when it submits a definition, reads
runtime state, stops the service and checks whether removal is safe.
Nomad accepts a wider range of identifiers than Loom can reliably use
across those operations.

In the Nomad revision reviewed below, the client escapes the job ID as a
path segment. The server interprets some suffixes of the decoded path as
job operations. A slash inside an ID can therefore make a lookup ambiguous
even when the client encodes it correctly. This finding comes from source
inspection of that revision. Server behavior can vary by release.

## Decision

Reject a literal forward slash anywhere in the evaluated job ID during
local review and registration. Apply the same rule to IDs supplied by
expressions. Treat percent signs in the evaluated value as ordinary text.
For example, the characters `%2F` in a jobspec stay three characters.

## Alternatives considered

A list of reserved suffixes would admit more IDs, but would couple offline
registration to the routing rules of a particular Nomad release. Deferring
the decision to Run could leave operators with registered jobs they cannot
reliably inspect or stop.

## Consequences

The rule excludes some names that work in Nomad. Developers choose another
ID explicitly because a rename changes the target. Browser and API routes
still need to preserve the exact identity of every supported ID.

## Conditions for reconsideration

Revisit when supported Nomad releases provide unambiguous addressing for
the full lifecycle and compatibility tests demonstrate it.

## References

[Job identity](0002-job-identity.md),
[browser identity](0014-browser-identity.md),
[Nomad job client](https://github.com/hashicorp/nomad/blob/f3fe893c53d20681232700eb67f89f7478c2fa4e/api/jobs.go)
and [Nomad job routing](https://github.com/hashicorp/nomad/blob/f3fe893c53d20681232700eb67f89f7478c2fa4e/command/agent/job_endpoint.go).
