# Contributing to Nomad Loom

Nomad Loom is in technical exploration. Start with the
[product overview](docs/product/overview.md) for the project's scope and the
[technology stack](docs/architecture/tech-stack.md) for provisional choices
and open decisions.

## Navigating the documentation

We recommend [Obsidian](https://obsidian.md/) for exploring how the
project documents connect. Open the repository root as a vault, then
open the [job model](docs/product/job-model.md). Use **Local graph** to
explore related architecture decisions or **Backlinks** to see which
documents reference the job model.

Obsidian is optional. You can also read the docs on GitHub or use any
Markdown editor. If you edit in Obsidian, turn off **Use Wikilinks** and
set **New link format** to **Relative path to file** so links work on
GitHub too.

## Branching strategy

Start each change on a short-lived branch from the latest `main`, the default
branch. Use a short, descriptive name such as `feat/dependency-engine`,
`fix/readiness-timeout`, or `docs/storage-design`.

## Commit conventions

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

Describe the problem, what changed, and how you verified the result.
Call out any checks you could not run. For documentation changes, check
links and examples.

Maintainers squash merge pull requests. Use the same Conventional Commits
format for the final commit so each change is clear in the history of `main`.

## Releases

Use [Semantic Versioning](https://semver.org/) for releases. Prefix Git
tags with `v`, for example `v0.1.0` for version `0.1.0`.
