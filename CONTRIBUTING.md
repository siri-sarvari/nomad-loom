# Contributing to Nomad Loom

## Build and run locally

With [Go](https://go.dev/dl/) 1.27 or later and port 8080 available on
localhost, run these commands from the repository root. No Nomad cluster
is required.

```sh
go build -o nomad-loom .
./nomad-loom
```

Press Ctrl+C to stop the server before restarting with the same database.

See the [development workflow](docs/development/workflow.md) for issues
and pull requests.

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
