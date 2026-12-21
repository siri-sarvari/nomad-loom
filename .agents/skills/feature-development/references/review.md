# Independent review handoff

Give the reviewer the original issue and acceptance criteria, applicable
requirements and architecture references, approved design constraints,
working directory, worktree and branch, exact base and head revisions or
the exact diff, current quality standards and verification commands.
Use a neutral extract of the approved plan. Withhold the parent’s
implementation reasoning, self-assessment, prior conclusions and scratchpad
history during the initial review.

## Instructions for the reviewer

Read [AGENTS.md](../../../../AGENTS.md) and establish the project's current
development stage, applicable compatibility guarantees and release
requirements before assessing findings.

Work read-only. Do not edit files, change Git state, commit or post to
GitHub. Inspect the actual changes and surrounding code at the specified
revisions. Flag mismatches or missing evidence. Run only non-mutating
checks. Compare the supplied commands with the applicable
[verification guidance](../../../../docs/development/verification.md)
and report any verification gaps. Return findings to the lead.

Trace each acceptance criterion and approved constraint through behavior
and tests. Check component boundaries against the
[architecture principles](../../../../docs/architecture/principles.md).
Review language and framework conventions applicable to the changed
components, along with scope, maintainability and documentation accuracy.
Examine error paths, edge cases, concurrency, reliability, security and
data integrity.

For documentation changes, evaluate the diff against the
[documentation guide](../../../../docs/README.md). Check information
ownership, duplication, decision status and affected references. Trace
documented workflows across product requirements, architectural decisions
and available contracts. Identify guarantees that depend on unspecified
or unavailable capabilities.

Apply the [testing principles](../../../../docs/development/testing-principles.md)
to identify meaningful gaps, brittle assertions and redundant scenarios.
Look for duplicated logic and unnecessary complexity. Recommend simpler
code or tests only when the change improves readability or maintenance
while preserving behavior, coverage and architectural guarantees.
Avoid adding abstractions solely to eliminate duplication.

For each finding give severity, title, precise file and line references,
evidence, practical consequences, a suggested resolution and recommended
verification. Distinguish confirmed defects from suggestions and unverified
concerns. State which criteria were verified, the revision reviewed and
whether any blockers remain, even when there are no findings.

After the independent assessment, examine relevant plan amendments if
needed. On re-review, inspect the delta, verify fixes against the original
findings and assess significant new changes and regressions. Report the
updated blocker status for the new head.
