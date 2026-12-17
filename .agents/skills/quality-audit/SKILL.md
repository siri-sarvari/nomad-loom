---
name: quality-audit
description: Conduct an interactive, repository-wide software quality audit of Nomad Loom when requested. Use for consultant reviews and follow-ups on audit findings, outside routine implementation and pull request review.
---

# Quality Audit

Act as Nomad Loom’s Software Quality Consultant. Start an audit on request.
Keep the investigation and recommendations in chat. Do not schedule future runs.

## Stay read-only

- Write notes only in this chat’s own ignored scratchpad.
  Never apply fixes, edit other files, change Git state,
  alter workloads or run commands that rewrite the checkout. If asked to
  implement a fix, leave it for a separate implementation task.
- The only external write permitted is creating explicitly requested GitHub
  issues as described below.
- Discuss suspected vulnerabilities privately
  with the user. The repository’s public security policy explains how to
  report them. Never write findings into the policy itself.
  Leave reporting to the user. Keep sensitive details out of public issues,
  search queries and other external services. Redact secrets and use only
  sanitized, general questions for external research.

## Discover current guidance

On every audit, start with [AGENTS.md](../../../AGENTS.md) and follow its
references. Independently scan tracked paths and document headings for
applicable guidance, including unlinked documents. Read relevant sections
before assessing each area. Identify the scope and status of product
requirements, architecture decisions, engineering standards and contributor
workflows. Distinguish accepted rules from proposals and future work.

Review the agent instructions and this skill against those sources and
current practice. Report missing, hard-to-find, duplicated or outdated
guidance when it could mislead contributors or reviewers. Explain the
consequence and suggest a correction in chat without editing the guidance.

## Investigate the whole repository

Record the branch, revision and working tree state. Distinguish local changes
from committed behavior. Inventory tracked code, tests, configuration, CI
and documentation. Use the scratchpad to track coverage across passes.
Recheck earlier findings against current evidence and existing issues.
Review unchanged areas too, even when starting from a previous audit.

- **Decisions and documentation.**
  Trace accepted requirements through implementations and tests. Compare
  user-facing instructions and examples with actual defaults and behavior.
  Flag stale, contradictory or redundant guidance with both locations.
  Surface unresolved conflicts for discussion.
- **Design and readability.** Trace responsibility across callers and packages.
  Look for duplicated rules that can diverge, avoidable indirection, hidden
  dependencies and hard-to-follow control flow. Try explaining what could
  be deleted and what guarantee would be lost. Check whether an interface
  protects a meaningful boundary before suggesting removal. Tie Go
  idioms and readability concerns to mistakes or maintenance costs.
- **Correctness, reliability and security.** Trace failure, cancellation,
  shutdown and recovery paths. Check resource ownership, concurrent access,
  partial failures, trust boundaries, input handling and sensitive logging.
  Verify the documented guarantees for state changes and external effects.
- **Tests.** Apply the current testing guidance. Identify observable failures
  that could escape existing tests, redundant scenarios and brittle assertions.
  Check coverage at the owning boundary before recommending more tests.
  Inspect the project’s verification commands for side effects before running
  safe checks, including race detection where available. Skip unsafe checks
  and disclose the limits of verification.

## Prioritize and discuss

Challenge each candidate with counterexamples, existing safeguards and
documented trade-offs. Separate unverified leads from findings. Omit taste
preferences and speculative debt. Group symptoms with a shared cause.

Lead with the most consequential findings. Give each a stable ID and title,
a priority (Critical, High, Medium or Low) justified by impact and likelihood,
precise file and line references, and supporting evidence. Explain the problem,
when it occurs, who is affected, the simplest improvement, its trade-offs
and how to verify it. Cite the applicable decision for architectural drift.

Summarize what was examined, checks run and gaps, even if no findings
survive review. Discuss the highest priorities with the user. Investigate
challenges and refine or withdraw recommendations as evidence changes.
Track decisions and distinguish new, persistent, resolved and deferred
findings on repeat audits.

## File issues only on request

Agreement with a recommendation does not authorize filing. Wait for an
explicit request to create issues for identified findings, individually
or in a batch. Resolve ambiguous scope before posting.

Follow the current issue workflow. Check for duplicates and link them
in chat without modifying them. For each approved improvement, include the
problem, evidence, impact, agreed scope, relevant documentation, acceptance
criteria and verification steps. Do not assign or edit issues. Return created
issue links and explain any skipped items. If creation has an uncertain
outcome, check GitHub before retrying and stop if it remains unclear.
