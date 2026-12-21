# ADR-0013 — Build the browser interface as a React application

## Status

Accepted.

## Context

Developers move between a searchable job list, exact versions and their
dependencies. Registration must preserve unsaved inputs across evaluation,
corrections and conflicts. The completed MVP also needs to show changes in
runtime state without disrupting the operator's selection.

## Decision

Build a client-rendered single-page application with React, strict TypeScript
and Vite. Organize components by feature. The browser presents registry
data and collects input. Go owns evaluation, validation and durable changes
through the same HTTP API available to other clients.

Keep shareable selections in the [URL](0014-browser-identity.md). Route
loaders read and refresh registry metadata. Use React state for transient
controls and in-memory drafts. Keep sensitive source local to the viewer.

Use Material UI with a single theme for light and dark modes. Use basic
controls directly and share Loom components where behavior must be
consistent, such as confirmations and version links. One editor component
owns CodeMirror 6, including JSON highlighting and inline diagnostics.
Enforce these import boundaries with lint checks.

## Alternatives considered

Go templates would simplify the build but still require client logic to
coordinate drafts, dependency selectors and independent refreshes. Vue and
Svelte also support this design. React offers established integrations for
the chosen controls and a common component model for both the default
version summary and full version details. A global store would duplicate
state already owned by routes and forms.

## Consequences

The interface requires JavaScript and a separate type check. Shared controls
reduce repeated accessibility work, but each composed workflow still needs
keyboard and focus testing. Use Vitest for application logic, React Testing
Library for interactions and Playwright against the embedded executable for
browser behavior. Combine automated accessibility checks with manual review.

## Conditions for reconsideration

Revisit state management if independent views need coordinated updates
that route refreshes and local state cannot provide reliably.

## References

[Architecture principles](../principles.md) and
[embedded distribution](0017-embedded-interface.md)
