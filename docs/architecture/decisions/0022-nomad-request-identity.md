# ADR-0022 — Delegate Nomad access to one Loom identity

## Status

Accepted for the MVP.

## Context

An operator may run the default version of a service without permission
to edit its definition or choose another version. Nomad authorizes cluster
operations. Only Loom knows which registered version is the default.

## Decision

Use one explicitly configured Nomad identity per Loom installation.
Grant its dedicated client token the minimum capabilities needed in the
intended namespaces. Loom authenticates the caller and checks the requested
Loom action independently. Nomad evaluates the delegated identity on
every cluster request. A denial ends that attempt. Never retry under
another identity or fall back to anonymous access.

Keep the credential on the server. Read it from a file at startup and
require a restart for rotation. Require HTTPS with certificate verification
for token authentication. Permit explicit tokenless operation for clusters
with ACLs disabled. Omission of the Nomad address disables integration.

## Alternatives considered

Forwarding personal tokens would require every operator to have Nomad
access and could grant direct submission rights beyond their Loom role.
Selecting among several delegated tokens could narrow individual grants
but requires a separate identity selection and rotation policy.

## Consequences

Nomad sees the installation identity. Loom is responsible for attributing
actions to its authenticated users. The browser never receives the token
or supplies a replacement. A link into Nomad uses the operator's own
access to that UI.

Loom's authorization checks protect all capabilities granted to its token.
Restrict development instances without these checks to trusted users and
isolated clusters. Treat access to registration and default selection as
control over what another operator may later run.

## Conditions for reconsideration

Revisit if deployments require per-user attribution inside Nomad or
distinct trust boundaries that cannot share one installation credential.

## References

[Delegated permissions](../../product/job-model.md#delegated-permissions)
and [Nomad ACL policies](https://developer.hashicorp.com/nomad/docs/secure/acl/policies).
