# ADR-0014 — Preserve exact job and version identity in browser URLs

## Status

Accepted. React Router adoption depends on verifying identity preservation.

## Context

A link to a prerequisite must keep opening the pinned version after a
default change. A job ID can contain a slash or literal escape text.
Decoding twice can direct an edit or removal to a different job.

## Decision

Open Jobs in the default namespace when no namespace is supplied. Keep one
namespace in the URL and preserve the optional job search across navigation.
Use ordinary links so copied addresses and browser history retain selection.

| Example | Meaning |
| --- | --- |
| `/ui/jobs?namespace=dev&q=cat` | Filtered list |
| `/ui/jobs/catalog?namespace=dev` | Overview of the current default |
| `/ui/jobs/catalog/versions/2?namespace=dev` | Version 2, even if the default changes |
| `/ui/register` | Registration outside the job ID space |

A missing exact version is an error. Never substitute the default. Keep
the list search parameter out of API requests.

One URL module builds links from raw IDs and reads the escaped pathname.
Split before decoding each segment once. Encode each raw ID once when
constructing a browser or API path. Do not use router-decoded parameters
as job identities. Reject malformed escapes before issuing a job request.

## Alternatives considered

Keeping selection in component state loses it on reload. Using a router's
decoded parameters directly is convenient but can collapse distinct IDs
when the router treats encoded slashes specially.

## Consequences

The browser, Go server and API client must agree on segment boundaries.
For example, `a/versions` becomes `a%2Fversions` and literal `a%2Fversions`
becomes `a%252Fversions`. Neither denotes the versions collection for `a`.

Require integration tests in development and embedded builds for links,
direct entry, reload and history traversal. Verify the displayed identity
and actual read and write targets, including literal percent signs, query
and fragment delimiters, Unicode and dotted IDs. Keep the existing exclusion
of whole-segment `.` and `..`.

## Conditions for reconsideration

Replace React Router if the pinned version cannot preserve distinct
identities through navigation. Keep the identity guarantee on upgrades.

## References

[Job identity](0002-job-identity.md) and [HTTP conventions](../api-conventions.md)
