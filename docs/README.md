# Documentation guide

This repository documents the design and development of Nomad Loom.
This guide defines where project information belongs and how to maintain it.

## Documentation principles

1. **Single source of truth.** Search by subject before writing. If the
   answer already exists, link to the authoritative document and explain
   what readers will find there.
2. **Single responsibility.** Use the [Document Map](#document-map) to
   identify which document owns the information. Keep each document
   focused on its stated purpose.
3. **Progressive disclosure.** Keep introductions brief. Link to details
   where readers are likely to need them.
4. **Prefer existing documents.** Extend the document that already covers
   the subject within its scope. For example, add a new restore failure
   case alongside the other restore checks. Create a document only when
   a distinct question falls outside the scope of existing documents.
5. **Explicit status.** Distinguish implemented behavior, accepted
   requirements, proposals and unresolved questions.
6. **Preserve intent.** When implementation and documentation disagree,
   investigate before changing either. An implementation defect must
   never silently become a requirement.
7. **Self-contained knowledge.** Record lasting decisions and their
   rationale in the repository so readers can understand them without
   access to past conversations, issue discussions or private context.
8. **Conciseness.** Include only what serves the document's purpose.
   Omit repetition, incidental implementation details and unrelated
   development history.
9. **Discoverability.** Name new documents for their subject, add them
   to the Document Map and link them from likely entry points. Use
   descriptive, relative Markdown links.
10. **Maintain consistency.** Review affected documents and the Document
    Map after each change. When moving or removing content, update incoming
    links, including heading anchors. Leave a short pointer where readers
    still need directions. Verify links and examples before submitting.

## Document Map

The tables describe the intended scope of each document. Links point
to current files while the layout is under review.

### Project entry points

| Document | What belongs here | Where to put the details |
| --- | --- | --- |
| [README](../README.md) | Project purpose, current capabilities, limitations and links | Point contributors to CONTRIBUTING.md for local setup. |
| [Contributing](../CONTRIBUTING.md) | Prerequisites and local build and run commands only | Keep development policies and verification details in engineering references. |
| [Security policy](../SECURITY.md) | How to report a suspected vulnerability privately | Keep sensitive reports out of public documentation and issues. |
| [Agent instructions](../AGENTS.md) | Rules that apply across agent tasks and when to consult other documents | Keep specialized workflows in [skills](../.agents/skills/) and shared engineering rules in the relevant reference. |
| [Documentation guide](README.md) | Where information belongs and how to add or move it | Link to the documents that define the actual rules and procedures. |

### Product

| Reader's question | Document | Scope |
| --- | --- | --- |
| Why would a team use Loom? | [Overview](product/overview.md) | Users, problems, representative workflows and product boundaries. Label planned behavior clearly. |
| How should jobs behave? | [Job model](product/job-model.md) | Agreed rules for identity, registration, versions, defaults and dependencies. |
| What must ship in the first release? | [MVP scope](product/mvp.md) | Requirements, exclusions, operational constraints and acceptance criteria. Keep the provisional delivery sequence distinct from release commitments. |
| What remains undecided? | [Open questions](product/open-questions.md) | Unresolved scenarios, proposed capabilities and alternatives. Label preferences and proposals explicitly. |

When a product question is resolved, record the outcome in the relevant
specification and remove the resolved question. If the MVP depends on
an open decision, link to the discussion from the release requirements.

### Architecture

| Reader's question | Document | Scope |
| --- | --- | --- |
| What boundaries must the implementation preserve? | [Principles](architecture/principles.md) | Component responsibilities, dependency boundaries and constraints that apply across implementations. |
| Which technologies do we use? | [Technology stack](architecture/tech-stack.md) | Accepted choices and their roles. Keep candidates under evaluation clearly separate. |
| Why did we choose this design? | [Architecture decision records](architecture/decisions/README.md) | Context, alternatives, decision and consequences. Update the index and link the decision from the affected document. |

For example, the technology stack identifies the SQLite driver. The
decision record explains why SQLite was chosen. The storage tests
demonstrate how Loom handles incompatible schemas.

### Contracts and configuration

| Reader's question | Authoritative source |
| --- | --- |
| What requests and responses does the registry support? | [OpenAPI contract](../api/openapi.yaml) for paths, parameters, schemas, status codes and examples. |
| Which server settings are available? | [Annotated configuration](../nomad-loom.hcl.example) for settings, defaults and accepted values. |

Keep exact values, schemas and examples in these files. Link to them
when explaining a design constraint.

### User-facing guide

See the [MVP documentation policy](product/mvp.md#development-policy-before-the-first-release).

## Proposed engineering references

Group conventions and verification requirements by subject. The paths
below are proposed destinations relative to `docs/`. Until material moves,
use the linked sources.

| Proposed destination | Material in the current documents |
| --- | --- |
| `reference/api-conventions.md` | [HTTP conventions](architecture/api-conventions.md) shared across endpoints, including versioning, naming and error handling. |
| `reference/naming-conventions.md` | [Public names and identifiers](architecture/naming-conventions.md) for the executable, configuration, packages and services. |
| `reference/testing-principles.md` | [Testing principles](../CONTRIBUTING.md#testing-principles) for choosing test boundaries, dependencies and assertions. |
| `reference/development.md` | [Change review and delivery rules](../CONTRIBUTING.md#issue-workflow), including branching, commits, pull requests and releases. |
| `reference/verification.md` | [CI checks](../CONTRIBUTING.md#development), [coverage interpretation](../CONTRIBUTING.md#inspect-test-coverage), [registry contract checks](../CONTRIBUTING.md#validate-the-registry-api), [restart guarantees](../CONTRIBUTING.md#reproduce-the-registry-restart-workflow) and [restore test cases](../CONTRIBUTING.md#verify-database-restores). |
