# ADR-0019 — Keep original inputs in browser memory only while in use

## Status

Accepted for the MVP.

## Context

[Registry inputs](../../product/mvp.md#registry) can include unmasked
secrets. A developer may need to recover a draft after a rejected request
or download the exact source of a historical version. A convenient display
representation can silently change the data. An editor can normalize line
endings and JavaScript numbers can round large integers.

## Decision

Keep original inputs separate from both shared registry metadata and
editor presentation. Scope drafts to the active registration and fetch
stored source only on explicit request. Release the viewer's copy when
it closes or the selection changes. Keep these inputs out of URLs,
persistent browser storage, shared caches, logs, error reports and
persistent editor history.

Use the original uploaded HCL byte for byte through upload, evaluation,
registration, retrieval and download, preserving comments, any byte order
mark and line endings. Preserve supplied variable JSON values, key order
where applicable, Unicode and exact numeric tokens through evaluation,
registration, retrieval and download; insignificant JSON whitespace and
line endings may be normalized to compact JSON. Derive previews from those
inputs without reconstructing the originals from rendered text.

## Alternatives considered

Persistent drafts would survive reloads but leave sensitive values on
the device. A shared source cache would speed up repeated inspection
while retaining data beyond the viewer's lifetime. Converting large
numbers to strings avoids rounding but changes their type during
jobspec evaluation.

## Consequences

Developers can correct rejected drafts in place but can lose unsaved
work on reload. Reopening source requires another request. The browser
needs lossless handling for variable values even when ordinary metadata
can use native JSON parsing. HCL source is recovered byte for byte, while
variable JSON keeps its values and numeric tokens but may use normalized
compact formatting instead of the original whitespace and line endings.

## Conditions for reconsideration

Revisit draft retention if recovery across sessions becomes a requirement
and the project defines how to protect and expire saved inputs.

## References

[Native evaluation](0009-jobspec-evaluation.md) and
[browser API client](0016-browser-api-client.md)
