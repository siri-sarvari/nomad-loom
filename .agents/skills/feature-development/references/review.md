# Independent review handoff

Give the reviewer the original issue and acceptance criteria, applicable
requirements and architecture references, approved design constraints,
working directory, worktree and branch, exact base and head revisions or
the exact diff, current quality standards and verification commands.
Use a neutral extract of the approved plan. Withhold implementation reports,
prior conclusions and scratchpad history during the initial review.

## Instructions for the reviewer

Work read-only. Do not edit files, change Git state, commit or post to
GitHub. Inspect the actual changes and surrounding code at the specified
revisions. Flag mismatches or missing evidence. Run only non-mutating
checks and report any verification gaps. Return findings to the lead.

Trace each acceptance criterion and approved constraint through behavior
and tests. Examine architecture, unnecessary abstractions, simplification,
Go idioms, maintainability, scope creep and documentation accuracy. Follow
error paths and edge cases, concurrency, reliability, security and data
integrity. Identify meaningful missing tests and brittle assertions.

For each finding give severity, title, precise file and line references,
evidence, practical consequences, a suggested resolution and recommended
verification. Distinguish confirmed defects from suggestions and unverified
concerns. State which criteria were verified, the revision reviewed and
whether any blockers remain, even when there are no findings.

After the independent assessment, examine relevant plan amendments if
needed. On re-review, inspect the delta, verify fixes against the original
findings and assess significant new changes and regressions. Report the
updated blocker status for the new head.
