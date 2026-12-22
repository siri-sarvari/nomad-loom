# Development workflow

Use the single Go module and native Go tooling. Add a Makefile only
if recurring tasks justify it. Keep local development independent of
Nomad and other external services.

## Issue workflow

Use one GitHub milestone per release. The [MVP scope](../product/mvp.md)
defines release criteria and suggests a delivery sequence. Track progress
in GitHub. A phase may involve several features.

1. Create a parent issue for each major deliverable. Describe the user
   outcome, requirements, non-goals, and acceptance criteria in the issue
   body. Link relevant product documents and architecture decisions.
   Update the description when a discussion changes the agreed scope.
2. Assign the parent issue to the release milestone. Split it into
   sub-issues as work becomes clear. Give each sub-issue a bounded task
   and verification steps. Leave sub-issues and related pull requests
   off the milestone so each deliverable counts once. A small standalone
   deliverable can use a single issue.
3. Link each pull request to the issue it addresses. Use `Closes #123`
   for work that completes the issue and `Refs #123` for partial work.
   When completing a sub-issue, leave the parent open until its acceptance
   criteria have been verified across the combined changes.

Keep lasting behavior, architecture decisions, and usage instructions
in the repository. Update affected documentation with the change so
contributors can understand the project without searching closed issues.

## Branching strategy

Start each change on a short-lived branch from the latest `main`, the default
branch. Use a short, descriptive name such as `feat/dependency-engine`,
`fix/readiness-timeout`, or `docs/storage-design`.

## Commit conventions

Run the [repository-wide quick profile](verification.md#run-loomdev)
before committing. Agents must wait for it to pass before every commit.
Scoped checks provide development feedback and do not satisfy this requirement.

Follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/).
Use a type, an optional scope in parentheses, and a short description of
what the commit does.

```text
feat(registry): add job registration
fix(nomad): handle allocation query timeouts
docs: describe storage options
```

## Pull requests

Every change goes through a pull request targeting `main`, including
documentation edits and changes by maintainers or coding agents.
Do not push directly to `main`.

Follow the [testing principles](testing-principles.md) when designing tests.
Run [full verification](verification.md#run-loomdev) on the final revision,
repeat it after changes and require passing pull request CI before merging.
Update the [local setup instructions](../../CONTRIBUTING.md)
when prerequisites or build and run commands change.

Use the [pull request template](../../.github/pull_request_template.md)
to describe the problem, what changed, and how you verified the result.
Call out any checks you could not run. For documentation changes, follow the
[documentation verification procedure](verification.md#check-documentation)
and review examples manually.

Maintainers squash merge pull requests. Use the same Conventional Commits
format for the final commit so each change is clear in the history of `main`.

After a pull request merges, switch to `main` and fast-forward it to
`origin/main`. Delete the pull request branch locally and on GitHub.
Preserve any branch that contains additional unmerged work.

## Releases

Use [Semantic Versioning](https://semver.org/) for releases. Prefix Git
tags with `v`, for example `v0.1.0` for version `0.1.0`.
