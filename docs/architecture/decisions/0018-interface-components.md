# ADR-0018 — Centralize shared interaction behavior in Loom components

## Status

Accepted.

## Context

Several features present the same choices and edit the same kinds of
input. If each feature assembles those interactions independently, a
change to keyboard behavior or error handling can reach only some users.
Wrapping every control would also create a second component API to learn.

## Decision

Use Material UI as the single general-purpose component library and its
theme as the styling authority. Features can use standard controls
directly. Loom components own behavior that must stay consistent across
features. Isolate CodeMirror 6 behind one shared editor component.

## Alternatives considered

Unstyled primitives offer greater visual control but leave more styling
and interaction work to each contributor. A styled suite provides familiar
defaults and established patterns. A wrapper for every primitive would
tie Loom to maintaining a parallel API even where it adds no behavior.

A plain text area would require separate machinery to locate and highlight
errors within the text. CodeMirror's extensions let Loom share those
capabilities between editing and inspection without adopting a full IDE.

## Consequences

Common interaction changes have a single owner. Direct use of standard
controls couples feature code to Material UI. Editor-specific dependencies
remain localized, but the shared editor must integrate with the application
theme and keyboard navigation.

## Conditions for reconsideration

Revisit the library boundary if recurring accessibility or interaction
requirements force features to bypass the shared components.

## References

[Browser application](0013-browser-application.md) and
[architecture principles](../principles.md)
