# Architecture decision records

The [job model](../../product/job-model.md) describes intended behavior.
Use this index to find the reasoning, alternatives, and trade-offs behind
a specific decision.

| Topic | Decision record |
| --- | --- |
| Status refresh and external changes | [0001 — Nomad runtime authority](0001-nomad-runtime-authority.md) |
| Target mapping, region and namespace | [0002 — Job identity](0002-job-identity.md) |
| Reproducibility and version changes | [0003 — Immutable versions](0003-immutable-job-versions.md) |
| Graph publication and exact references | [0004 — Dependencies at registration](0004-dependencies-at-registration.md) |
| Process boundary | [0005 — Modular monolith](0005-modular-monolith.md) |
| Server language | [0006 — Go backend](0006-go-backend.md) |
| Storage guarantees | [0007 — Replaceable storage](0007-replaceable-storage.md) |
| Initial database | [0008 — SQLite](0008-sqlite-initial-backend.md) |
| Jobspec evaluation and filesystem access | [0009 — Native evaluation](0009-jobspec-evaluation.md) |
| Concurrent registry edits | [0010 — Job modification index](0010-job-modification-index.md) |
| HTTP schema and verification | [0011 — OpenAPI contract](0011-openapi-contract.md) |
| Development database compatibility | [0012 — Pre-MVP SQLite schema](0012-pre-mvp-schema.md) |
| Rendering and state ownership | [0013 — React application](0013-browser-application.md) |
| Navigation and exact version links | [0014 — Browser identity](0014-browser-identity.md) |
| Evaluation and registration safeguards | [0015 — Registration review](0015-registration-review.md) |
| Generated types and transport ownership | [0016 — Browser API client](0016-browser-api-client.md) |
| Frontend distribution and independent Go builds | [0017 — Embedded interface](0017-embedded-interface.md) |
| Shared controls, styling and editor ownership | [0018 — Interface components](0018-interface-components.md) |
| Sensitive drafts and source fidelity | [0019 — Browser inputs](0019-browser-inputs.md) |
| Visual identity and design tokens | [0020 — Visual identity and design tokens](0020-visual-identity-and-design-tokens.md) |
| Job IDs addressable throughout the lifecycle | [0021 — Forward slashes in job IDs](0021-job-id-slashes.md) |
| Cluster access and permission boundaries | [0022 — Nomad request identity](0022-nomad-request-identity.md) |
| Local review and target cluster checks | [0023 — Registration validation](0023-registration-validation.md) |
| Submission, recovery and readiness | [0024 — Lifecycle operations](0024-lifecycle-operations.md) |
| Attribution across rollouts and external changes | [0025 — Running versions](0025-running-versions.md) |
