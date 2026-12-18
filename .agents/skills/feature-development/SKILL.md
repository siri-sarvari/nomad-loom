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

Start with [AGENTS.md](../../../AGENTS.md). Apply its issue and ownership
rules, including the parent issue and linked requirements. If the target
issue is unclear, resolve it with the user. Discover current contributor
guidance, relevant product and architecture decisions, local standards and
CI checks from the checkout. Check for applicable guidance beyond linked
documents. Separate accepted requirements from proposals and future work.

Inspect existing behavior and tests. For example, when a feature touches
Nomad, distinguish observations from operator requests and check which
component owns each state change. Resolve conflicts with accepted decisions
before implementing affected changes.

Create and maintain `plan.md` in the feature chat’s scratchpad. Record the
issue and parent, goal, acceptance criteria, exclusions, constraints,
decisions, assumptions, open risks, tasks and progress. Include verification,
documentation, independent review, pre-merge preservation and retirement.
Keep the detail proportional to the feature.

Proceed autonomously on well-specified work. Discuss ambiguous requirements,
significant trade-offs and changes to scope or architecture with the user
before proceeding. Update routine details yourself. Record material plan
amendments, rationale and approval. Never rewrite criteria or the plan to
excuse a deviation. On resumption, reconcile notes with the live issue,
checkout and PR before continuing.

## Implement and review

1. Establish the feature branch and record the base revision. Implement the
   agreed feature, tests and affected documentation yourself. Favor simple,
   idiomatic solutions and avoid unrelated refactoring. Inspect and verify
   each logical change and follow repository commit and push rules.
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
Apply the repository scratchpad preservation procedure before declaring
readiness. Run the current required checks on the final revision. Report
results, gaps and remaining risks. Return material changes through review.

Prepare a draft PR following the current repository template and issue
linking conventions. Before declaring readiness, always recommend **yes**
or **no** on a separate PR review chat and explain why. Weigh architecture,
complexity, synchronization, data integrity, schema changes, authorization and
security, public compatibility, lifecycle and recovery failures, and residual
uncertainty. A small diff can carry high risk. If warranted, provide a short
copyable prompt with the PR, issue, revisions, relevant decisions and areas
to investigate. Leave initiation to the user.

## Merge and retirement

Wait for an explicit merge request. Immediately before merging, repeat the
full scratchpad preservation procedure in AGENTS.md. Resolve outstanding
proposals in this PR. If anything changes, repeat affected checks, review
and readiness assessment. Obtain renewed approval for material changes to
the feature or design. Confirm the final head matches the verified work
and satisfies required CI and merge conditions. Stop on unexpected changes.
Follow repository merge conventions, verify the result and retain the
scratchpad until explicit chat retirement.
