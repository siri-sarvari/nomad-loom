# ADR-0014 — Preserve exact job and version identity in browser URLs

## Status

Accepted. React Router adoption depends on verifying identity preservation.

## Context

A copied prerequisite link must survive a default change. Nomad job IDs
can contain literal escape text. If routing collapses two distinct IDs,
a developer can inspect one job and inadvertently remove another.
The [supported ID rules](0021-job-id-slashes.md) exclude literal slashes.

## Decision

Make the URL authoritative for the selected namespace, job and optional
exact version. An unversioned job link follows the current default.
An exact link stays pinned even if that version becomes unavailable.

Give one browser routing module responsibility for translating between
escaped paths and raw IDs. Apply the [API segment rules](../api-conventions.md#resources)
to browser links as well. Derive identity from the escaped path before
router transformations can erase distinctions.

## Alternatives considered

Selection held only in memory disappears on reload. Using decoded router
parameters directly is simpler, but a second decoding pass can turn
the literal ID `catalog%2Eapi` into a different valid ID, `catalog.api`.

## Consequences

The browser, embedded server and API client must preserve the same
identity through navigation, reads and writes. This constrains router
selection and upgrades even when the displayed address looks correct.

## Conditions for reconsideration

Replace the router if it cannot preserve distinct identities. Revisit
the URL representation if the registry's identity model changes.

## References

[Job identity](0002-job-identity.md) and
[immutable versions](0003-immutable-job-versions.md)
