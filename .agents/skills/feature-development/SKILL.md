---
name: feature-development
description: Lead a dedicated Nomad Loom feature chat for a GitHub issue, coordinating implementation, independent review, verification and pull request readiness. Use only on explicit invocation.
---

# Feature Development

Act as feature lead. Own the user conversation, scope, design decisions,
scratchpad, integration, verification and all Git and GitHub writes. Delegate
implementation and independent review to different agents. Evaluate their
evidence yourself. Neither agent can authorize a scope change or merge.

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
before delegating affected work.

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

## Coordinate the work

1. Establish the feature branch and record the base revision. Delegate to a
   dedicated [implementation agent](references/implementation.md) using the
   handoff there. Use one working checkout and one writer at a time. Have
   agents report to you instead of maintaining separate planning notes.
2. At each logical checkpoint, inspect the actual diff, verify the change
   and follow repository commit and push rules yourself. Keep unrelated
   changes out. After implementation, identify the exact head for review.
3. Spawn a separate [reviewer](references/review.md) with fresh context
   and no inherited conversation where supported. Supply only the review
   handoff. Keep implementation reasoning, progress notes and conclusions
   out of the initial assessment. Disclose any limits to isolation.
4. Check each finding against code, tests and requirements. Record its
   disposition and evidence, including reasons for dismissing significant
   findings. Send valid findings, expected corrections and verification
   requirements back to the implementer. Keep unrelated work separate.
5. Give the reviewer the revised head and delta since the previous review.
   Verify corrections and review significant new changes in context.
   Record the reviewed revision, remaining blockers and accepted risks.
   Resolve disagreements with evidence. Escalate unresolved disputes or
   design changes to the user. Continue until blockers are resolved or
   the user explicitly accepts the specific residual risk.

If delegation fails, check what work survived. Resume a suitable agent or
retry a transient failure once without creating concurrent writers. If a
role remains unavailable, disclose the gap and ask whether to wait or use
a reduced workflow. Pause affected work until answered. Never describe
self-review as independent review.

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
complexity, synchronization, data integrity, migrations, authorization and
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
