# Nomad Loom

## Keep agent guidance current

Always check whether your work affects the accuracy of this file. Whenever
you notice missing or outdated guidance in `AGENTS.md` or another agent
instruction or configuration file, propose a specific change in chat and
explain why it would help. Wait for the user's explicit confirmation of
the proposed change before creating, editing, renaming, or deleting any such file.

## Scratchpads

Each chat owns one directory under `.scratchpads/` at the repository root.

- Create a unique lowercase kebab-case name. If the chat starts from a
  GitHub issue, prefix the name with the issue number and a short
  description, for example `123-registry-dependents`; otherwise use a
  descriptive name. Add a suffix if the name is taken, and reuse the same
  directory throughout the chat.
- Record plans, research, decisions, assumptions, experiments, and open
  questions as useful. Update the notes when findings or priorities change.
- When planning, maintain `plan.md`. Consult it for next steps and update
  it as work progresses. Include a final task to review the scratchpad
  for documentation and cleanup when the chat retires.
- On resuming work or recovering from context compaction, read the chat's
  scratchpad before continuing. Committed project documentation takes
  precedence over scratchpad notes.
- Never commit scratchpad contents or store credentials there. Do not edit
  or delete another chat's scratchpad without explicit user authorization.

### Preserving knowledge

1. Review the entire scratchpad for findings worth preserving. Propose
   specific additions to tracked documentation, naming the destination and
   explaining their value. For example, suggest documenting a reproducible
   benchmark with its setup, results, and limitations.
2. Keep the scratchpad while proposals are pending. Write and verify approved
   documentation, omitting private context and machine-specific identifiers.
3. For a pull request, resolve every proposal before merging. Include approved
   additions in the same pull request. Record anything the user declines or
   explicitly defers. Recheck affected work and review any new changes.

### Retiring a chat

When the work is complete or a feature merges, remind the user to retire
the chat if it is no longer needed. Keep the scratchpad until the user
explicitly retires the chat. A merge request alone does not retire it.

At retirement, repeat the [preservation review](#preserving-knowledge).
Once all proposals are resolved, or if there is nothing to preserve,
verify that the directory belongs to this chat. Delete that entire
directory only, verify its removal, and report what was preserved.
If ownership is unclear, ask before deleting anything.

## Project Context

Loom stores versioned job definitions and coordinates explicit operator
requests. Treat Nomad as authoritative for execution and runtime state.
Refreshing status must never change workloads or overwrite registered
definitions. Jobs can be operated independently.

- Consult the [job model](docs/product/job-model.md) for job identity,
  version selection, and dependency rules.
- Follow the [architecture principles](docs/architecture/principles.md)
  when implementing or modifying components.
- Before implementing or modifying the web interface, consult the
  [web interface specification](docs/product/web-interface.md) for
  expected behavior and the
  [frontend architecture](docs/architecture/frontend.md) for component
  boundaries, data flow and state ownership.
- Consult the [visual identity guide](docs/architecture/visual-identity.md)
  for palette, typography, logo usage and brand assets when changing browser
  appearance or repository brand assets.
- Consult the [HTTP API conventions](docs/architecture/api-conventions.md)
  and [OpenAPI contract](api/openapi.yaml) when implementing or consuming
  any Loom business API endpoint. Follow the
  [API validation workflow](docs/development/verification.md#validate-the-registry-api)
  when changing the contract or handlers.
- Read [the product overview](docs/product/overview.md) before making product
  or architectural decisions to understand the vision, scope, and non-goals.
- Consult the [MVP scope](docs/product/mvp.md) for accepted release
  requirements, exclusions, operational constraints and acceptance criteria.
  Treat its delivery sequence as provisional.
- Read [the technology stack](docs/architecture/tech-stack.md) before choosing
  technologies or introducing dependencies. Suggest specific updates whenever
  the document falls behind project decisions.
- Consult [naming conventions](docs/architecture/naming-conventions.md)
  when introducing externally visible names and identifiers.

## Documentation and context

- Before adding, modifying, moving, or removing project documentation,
  consult and follow the [documentation guide](docs/README.md).
- Keep project documentation portable and readable on GitHub and in
  standard Markdown editors. Use relative Markdown links and avoid
  editor-specific syntax or dependencies.
- Read documentation relevant to the task. Avoid loading entire
  documentation directories into context.
- Treat accepted product requirements and architectural decisions
  as authoritative. [Open questions](docs/product/open-questions.md)
  and exploratory proposals do not establish requirements.
- Consult relevant architecture decision records (ADRs) when
  evaluating alternatives, investigating design rationale, or
  proposing changes to an established decision.
- Follow decision references from the relevant documentation.
  Use the [ADR index](docs/architecture/decisions/README.md) when
  the relevant decision is unclear.
- When introducing or changing an architectural decision, keep
  the corresponding documentation and decision references current.

## Development Workflow

- Read the [development workflow](docs/development/workflow.md) before
  making repository changes. See [Contributing](CONTRIBUTING.md) for
  local setup.
- Follow the [testing principles](docs/development/testing-principles.md)
  when writing or reviewing tests. Check whether existing tests
  already cover the behavior at the appropriate component boundary.
- Resolve routine implementation details independently. Discuss changes
  to accepted architectural decisions or product scope before proceeding.
- For issue-based work, read the assigned issue, its parent if present,
  and relevant linked documentation. Follow the
  [issue workflow](docs/development/workflow.md#issue-workflow).
  Verify the acceptance criteria and keep lasting
  product and architecture decisions in the repository.
- Before implementing an issue, assign it to the authenticated GitHub
  user if unassigned. If it is assigned to someone else, confirm ownership
  with the user before proceeding. Preserve existing assignments.
- Check the current branch and working tree before making changes.
- Keep changes within the scope of the current branch. Suggest a separate
  branch for work outside that scope.
- Follow the [development workflow](docs/development/workflow.md) for
  branches and commits. Submit every change through the
  [pull request workflow](docs/development/workflow.md#pull-requests). Avoid
  agent-specific branch prefixes.
- Follow the [verification guide](docs/development/verification.md#run-loomdev).
  Require a passing `loomdev verify quick` before each agent commit and
  `loomdev verify all` on the final pull request revision.
- Verify each logical change and review its diff. Immediately commit and
  push only task changes to the working branch, never directly to `main`.
  Stop and report divergence. Force-push only with explicit approval.
- Follow the [preservation procedure](#preserving-knowledge) before
  recommending a pull request for merge. Repeat it immediately before
  merging, including findings from subsequent discussions, reviews and
  corrections.

## Security

- Follow the [vulnerability reporting policy](SECURITY.md#reporting-a-vulnerability).
- Never commit credentials, secrets, tokens, or sensitive configuration.
- Use synthetic data and placeholder credentials in examples and tests.
- Consider security implications when introducing dependencies,
  external interfaces, or changes to authorization boundaries.
- Report suspected vulnerabilities privately and avoid disclosing
  sensitive details in public issues, pull requests, or documentation.

## Open-Source Practices

- Use generic, fictional, and industry-neutral examples throughout
  documentation, code, tests, and configuration. Avoid references
  to personal experiences, employers, or private business domains.
- Follow established conventions and best practices relevant to open-source
  infrastructure projects, the Nomad ecosystem, and the technologies used.
- Keep code comments concise and purposeful. Follow language-specific
  documentation conventions. Explain non-obvious behavior, constraints,
  and design rationale. Avoid restating the implementation, narrating
  development history, or describing planned features.
- When making significant decisions, investigate established approaches
  and comparable open-source projects before introducing custom solutions.
- Proactively identify and suggest missing practices that would improve
  maintainability, security, usability, or contributor experience.
- Explain the rationale and relevant trade-offs when recommending a
  convention or departing from an established one.
- Favor practices appropriate to the project's maturity and complexity.
  Avoid introducing unnecessary processes, tooling, or abstractions.
