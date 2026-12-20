# Documentation guide

Choose a document by the question the reader needs answered. Use the
subject to narrow the choice. For example, someone asking why Loom uses
SQLite needs the [storage decision](architecture/decisions/0008-sqlite-initial-backend.md).
Someone checking a restored database needs the
[restore procedure](../CONTRIBUTING.md#verify-database-restores).

## Where to find and update information

The links below point to the current documents. The
[proposed layout](#proposed-layout-for-references-and-guides) shows where
to move material that currently serves several purposes in one file.

### Project entry points

| Document | What belongs here | Where to put the details |
| --- | --- | --- |
| [README](../README.md) | Why Loom exists, what works today, current limitations and a quick start | Link to the product overview for planned workflows and the configuration example for settings. |
| [Contributing](../CONTRIBUTING.md) | How to set up a development environment, propose a change, verify it and submit it for review | Name the required checks and link to guides for detailed procedures. |
| [Security policy](../SECURITY.md) | How to report a suspected vulnerability privately | Keep sensitive reports out of public documentation and issues. |
| [Agent instructions](../AGENTS.md) | Rules that apply across agent tasks and when to consult other documents | Keep specialized workflows in [skills](../.agents/skills/) and shared contributor rules in the contribution guide. |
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
decision record explains why SQLite was chosen. Instructions for changing
and verifying the schema belong in a storage guide.

### Contracts and configuration

| Reader's question | Authoritative source |
| --- | --- |
| What requests and responses does the registry support? | [OpenAPI contract](../api/openapi.yaml) for paths, parameters, schemas, status codes and examples. |
| Which server settings are available? | [Annotated configuration](../nomad-loom.hcl.example) for settings, defaults and accepted values. |

Keep exact values and schemas in these files. A guide may show the
specific request or setting needed to complete a task.

## Proposed layout for references and guides

Use **reference** for rules readers look up and **guides** for tasks
they perform. Group related material by subject within each directory.
The paths below are proposed destinations relative to `docs/`. Until a
section moves, update it at the linked location.

| Proposed destination | Material in the current documents |
| --- | --- |
| `reference/api-conventions.md` | [HTTP conventions](architecture/api-conventions.md) shared across endpoints, including versioning, naming and error handling. |
| `reference/naming-conventions.md` | [Public names and identifiers](architecture/naming-conventions.md) for the executable, configuration, packages and services. |
| `reference/testing-principles.md` | [Testing principles](../CONTRIBUTING.md#testing-principles) for choosing test boundaries, dependencies and assertions. |
| `guides/testing.md` | [Run local checks and verify configuration examples](../CONTRIBUTING.md#development) and [inspect coverage](../CONTRIBUTING.md#inspect-test-coverage). |
| `guides/registry.md` | [Validate the registry API](../CONTRIBUTING.md#validate-the-registry-api) and [reproduce the restart workflow](../CONTRIBUTING.md#reproduce-the-registry-restart-workflow). |
| `guides/storage.md` | [Change and test the SQLite schema](architecture/tech-stack.md#interfaces) and [verify database restores](../CONTRIBUTING.md#verify-database-restores). |

## Extend, link or create

1. **Find the existing answer.** Search by subject and use the tables
   above to identify which document owns the information.
2. **Link** when the answer already exists. Include enough context for
   the reader to decide whether to follow the link.
3. **Extend** the existing document when the new material answers the
   same question. A new restore failure case belongs alongside the
   other restore checks.
4. **Create** a document when readers have a distinct question or task
   that no existing document covers without expanding its purpose.
   Name it for the subject, add it to this guide and link it from the
   place readers are likely to start.

When moving material, update incoming links, including links to section
headings. Replace the old text with a short pointer where readers still
need directions. Use relative Markdown links and verify links and examples
before submitting the change.
