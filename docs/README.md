# Documentation guide

This repository documents the design and development of Nomad Loom.
This guide defines where project information belongs and how to maintain it.

## Documentation principles

1. **Document deliberately.** Preserve information that helps readers
   understand the system, make decisions or perform recurring work.
   Omit temporary circumstances, self-evident details and information
   readers can reliably derive from an authoritative source.
2. **Single source of truth.** Search by subject before writing. If the
   answer already exists, link to the authoritative document and explain
   what readers will find there.
3. **Single responsibility.** Use the [Document Map](#document-map) to
   identify which document owns the information. Keep each document
   focused on its stated purpose. Existing content outside a document's
   stated responsibility does not establish a precedent for adding
   similar material.
4. **Progressive disclosure.** Keep introductions brief. Link to details
   where readers are likely to need them.
5. **Prefer existing documents.** Extend the document that already covers
   the subject if the new material fits its purpose. Create a document
   only when a distinct question falls outside the scope of existing
   documents. If no category fits, propose a location and explain why
   the existing categories are insufficient before adding a new one.
6. **Explicit status.** Distinguish implemented behavior, accepted
   requirements, proposals and unresolved questions.
7. **Document accepted behavior directly.** State agreed requirements
   and decisions in product and architecture specifications. Investigate
   discrepancies before changing either the specification or the code.
   Track implementation gaps, temporary limitations and migration work
   in GitHub issues. Keep delivery status out of requirements. Keep
   executable contracts, configuration examples and contributor
   instructions in sync with the implementation.
8. **Self-contained knowledge.** Record lasting decisions and their
   rationale in the repository so readers can understand them without
   access to past conversations, issue discussions or private context.
9. **Conciseness.** Include only what serves the document's purpose.
   Omit repetition, incidental implementation details and unrelated
   development history.
10. **Discoverability.** Name documents for their subject and link them
    from likely entry points. Represent each document in the Document Map
    individually or through a collection with a shared responsibility.
    Link supporting material from its owning document. Use descriptive,
    relative Markdown links.
11. **Maintain consistency.** Review affected documents and the Document
    Map after each change. When moving or removing content, update incoming
    links, including heading anchors. Leave a short pointer where readers
    still need directions. Run the
    [documentation checks](development/verification.md#check-documentation)
    to verify local links, heading anchors and index coverage. Review
    external links and examples manually.

## Document Map

### Project entry points

These documents orient readers and direct them to the relevant project resources.

| Document | Responsibility | Exclusions |
| --- | --- | --- |
| [README](../README.md) | Project purpose, overall release status and links | Local setup, API details and configuration instructions |
| [Contributing](../CONTRIBUTING.md) | Prerequisites and commands to build, run and debug Loom locally | Workflows, current feature status and verification procedures covered under [Development](#development) |
| [Security policy](../SECURITY.md) | How to report suspected vulnerabilities privately | Sensitive details of individual reports |
| [Agent instructions](../AGENTS.md) | Rules across agent tasks and when to consult other documents | Specialized workflows maintained in [skills](../.agents/skills/) |
| [Documentation guide](README.md) | Documentation principles and placement rules | Migration plans and copies of rules owned by other documents |

### Product

Product documents define who Loom serves, what it should do and where
its scope ends.

| Document | Responsibility | Exclusions |
| --- | --- | --- |
| [Overview](product/overview.md) | User needs, representative workflows and product boundaries | Detailed job semantics, release acceptance criteria, architectural proposals and implementation choices |
| [Job model](product/job-model.md) | Agreed rules for identity, registration, versions, defaults and dependencies | Unresolved proposals and HTTP wire formats |
| [Web interface](product/web-interface.md) | Browser routes, screens, user workflows, recovery and accessibility | Component design, transport and implementation procedures |
| [MVP scope](product/mvp.md) | Release requirements, exclusions, constraints, acceptance criteria and a clearly marked provisional delivery sequence | Day-to-day issue tracking and detailed design rationale |
| [Open questions](product/open-questions.md) | Unresolved scenarios, alternatives and clearly labeled proposals or preferences | Settled requirements and decisions |

When a product question is resolved, record the outcome in the relevant
specification and remove the resolved question. When the MVP depends on
an unresolved decision or investigation, link to it from the MVP and
specify when it must be addressed.

### Architecture

Architecture documents describe how Loom is structured, the constraints
its implementation must preserve and the reasons behind design choices.

| Document | Responsibility | Exclusions |
| --- | --- | --- |
| [Principles](architecture/principles.md) | Component responsibilities, dependency boundaries and constraints across implementations | Library choices and verification commands |
| [Frontend architecture](architecture/frontend.md) | Browser component boundaries, data flow, state ownership and integration with the server | Screen specifications, decision history and verification commands |
| [Visual identity](architecture/visual-identity.md) | Brand marks, palette tokens, typography, logo usage and brand asset locations | Screen specifications, component boundaries and verification commands |
| [Technology stack](architecture/tech-stack.md) | Accepted technologies, their roles and architectural constraints, with candidates clearly separated | Detailed decision histories, configuration settings and defaults, implementation procedures, implementation details that can change without revisiting an architectural decision or guarantee, and verification instructions |
| [Architecture decision records](architecture/decisions/README.md) | Context, alternatives, decisions and consequences | Routine implementation instructions and task status |
| [HTTP conventions](architecture/api-conventions.md) | Versioning, resource names and error handling across endpoints | Endpoint-specific schemas and examples owned by the API contract |
| [Naming conventions](architecture/naming-conventions.md) | Public names for executables, configuration, packages and services | Internal code style and configuration values |

When recording an architectural decision, update the decision index and
link to the record from the affected document.

### Development

Development documents explain how contributors and agents develop,
test, verify and deliver changes to Loom.

| Document | Responsibility | Exclusions |
| --- | --- | --- |
| [Workflow](development/workflow.md) | Issues, branches, commits, pull requests and releases | Test design and commands for individual checks |
| [Testing principles](development/testing-principles.md) | What to test, which component owns the behavior and when to use test doubles | Test commands and component-specific verification scenarios |
| [Loomdev interface design](development/loomdev.md) | Command semantics, interactive Nomad sandbox setup and use, profile composition, build artifact format and success guarantees for contributors extending loomdev | General setup, component-specific verification scenarios and product behavior |
| [Nomad integration](development/nomad-integration.md) | Server-side Nomad client settings, delegated credential modes, least-privilege ACL policy, rotation and integration health observations | Product behavior, browser indicator design and job lifecycle semantics |
| [Verification](development/verification.md) | Required checks, how to select and interpret verification, and manual and visual verification guidance | General test design, test scenario catalogs, loomdev interface design and release scope |
| [Agent skills](../.agents/skills/) | Specialized agent workflows and their supporting instructions | Repository-wide agent rules and copies of engineering standards |

### Contracts and configuration

These files define the registry interface and server settings. Link to
them when explaining a design constraint.

| Document | Responsibility | Exclusions |
| --- | --- | --- |
| [OpenAPI contract](../api/openapi.yaml) | Registry paths, parameters, schemas, status codes and examples | Configurable server defaults, API design rationale and contributor verification procedures |
| [Annotated configuration](../nomad-loom.hcl.example) | Server settings, defaults and accepted values | Deployment procedures and architecture decisions |

### User-facing guide

See the [MVP documentation policy](product/mvp.md#development-policy-before-the-first-release).
