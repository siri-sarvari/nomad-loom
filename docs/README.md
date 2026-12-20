# Documentation guide

This repository documents the design and development of Nomad Loom.
Defer all guides for people who use Loom, including developers who
register jobs and operators who run them. This applies to standalone
guides and sections added to existing documents.

Describe intended behavior in product specifications. For example, the
[job model](product/job-model.md) explains how Loom selects a default
version. Defer instructions for submitting a job or starting that version.

Keep [CONTRIBUTING.md](../CONTRIBUTING.md) to a short list of prerequisites
and commands for building and running Loom locally from source. Here,
a contributor is someone working on Loom itself.

## Where to find and update information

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

The user-facing guide is deferred until release preparation. See the
[MVP development policy](product/mvp.md#development-policy-before-the-first-release).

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

## Extend, link or create

1. **Find the existing answer.** Search by subject and use the tables
   above to identify which document owns the information.
2. **Link** when the answer already exists. Include enough context for
   the reader to decide whether to follow the link.
3. **Extend** the existing document when the new material answers the
   same question. A new restore failure case belongs alongside the
   other restore checks.
4. **Create** a document for a distinct product or engineering question
   that no existing document covers without expanding its purpose.
   Name it for the subject, add it to this guide and link it from the
   place readers are likely to start.

When moving material, update incoming links, including links to section
headings. Replace the old text with a short pointer where readers still
need directions. Use relative Markdown links and verify links and examples
before submitting the change.
