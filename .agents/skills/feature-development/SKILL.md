---
name: feature-development
description: Lead a dedicated Nomad Loom feature chat for a GitHub issue, implementing the feature and coordinating independent review, verification and pull request readiness. Use only on explicit invocation.
---

# Feature Development

Act as feature lead and implement the feature directly. Own the user
conversation, scope, design decisions, scratchpad, verification and all Git
and GitHub writes. Delegate only independent review to one read-only
subagent. The reviewer cannot authorize a scope change or merge.

## Establish the plan

Start with [AGENTS.md](../../../AGENTS.md) for ownership and repository
rules. Resolve an unclear issue with the user. Follow the
[issue workflow](../../../docs/development/workflow.md#issue-workflow)
to establish scope. Check the checkout for applicable guidance beyond
linked documents, including local standards and CI checks.

Inspect existing behavior and tests against the accepted requirements
and architecture decisions. Resolve conflicts before implementing
affected changes.

Create and maintain `plan.md` in the feature chat’s scratchpad. Record the
issue and parent, goal, acceptance criteria, exclusions, constraints,
decisions, assumptions, open risks, tasks and progress. Include verification,
documentation, independent review, pre-merge preservation and retirement.
Keep the detail proportional to the feature.

Discuss ambiguous requirements, significant trade-offs and changes to
scope or architecture with the user before proceeding. Record material
amendments, rationale and approval. Never rewrite criteria or the plan to
excuse a deviation. On resumption, reconcile notes with the live issue,
checkout and PR before continuing.

## Implement and review

1. Establish the feature branch and record the base revision. Implement the
   agreed feature, tests and affected documentation yourself.
   Record the passing [quick check](../../../docs/development/verification.md#run-loomdev)
   for each commit. Disclose blocked checks and stop before committing. Apply the
   [testing principles](../../../docs/development/testing-principles.md)
   when designing tests. Avoid unrelated refactoring.
2. Spawn one [reviewer](references/review.md) with fresh context and no
   inherited conversation where supported. Supply only the review handoff
   for the exact base and head. Disclose any limits to isolation.
3. Check each finding against code, tests and requirements. Record its
   disposition and evidence, including reasons for dismissing significant
   findings. Make and verify valid corrections yourself.
4. Send the revised head and delta to the same reviewer to verify fixes
   and review significant new changes in context. Record the reviewed
   revision, remaining blockers and accepted risks. Resolve disagreements
   with evidence. Escalate unresolved disputes or design changes to the
   user. Repeat until blockers are resolved or the user explicitly accepts
   the specific residual risk.

If review fails, resume the reviewer or retry a failed launch once after
confirming no reviewer started. If the reviewer remains unavailable, disclose
the gap and ask whether to wait or use a reduced workflow. Pause affected
work until answered. Never describe self-review as independent review.

## Verify and prepare the PR

Personally reconcile the final diff with the plan, original acceptance
criteria and approved amendments. Account for each requirement with evidence,
resolve unexplained deviations and confirm documentation matches behavior.
Complete the [preservation review](../../../AGENTS.md#preserving-knowledge)
before declaring readiness. Use the [verification guide](../../../docs/development/verification.md)
to select applicable scenarios and run all required checks on the final
revision. Record the full loomdev result with that revision. Report
blocked checks, gaps and remaining risks. Return material
changes through review.

Prepare a draft PR using the [template](../../../.github/pull_request_template.md)
and [issue linking conventions](../../../docs/development/workflow.md#issue-workflow).
Before declaring readiness, always recommend **yes**
or **no** on a separate PR review chat and explain why. Weigh architecture,
complexity, synchronization, data integrity, schema changes, authorization and
security, public compatibility, lifecycle and recovery failures, and residual
uncertainty. A small diff can carry high risk. If warranted, provide a short
copyable prompt with the PR, issue, revisions, relevant decisions and areas
to investigate. Leave initiation to the user.

## Merge and retirement

Wait for an explicit merge request. Immediately before merging, repeat
the [preservation review](../../../AGENTS.md#preserving-knowledge).
If anything changes, repeat affected checks, review
and readiness assessment. Obtain renewed approval for material changes to
the feature or design. Confirm the final head matches the verified work
and satisfies required CI and merge conditions. Stop on unexpected changes.
Follow the [merge conventions](../../../docs/development/workflow.md#pull-requests),
verify the result and retain the scratchpad until explicit chat retirement.
