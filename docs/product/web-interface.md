# Web interface

Use the [MVP interface](mvp.md#web-interface) to manage definitions,
request workload changes and inspect the results. Apply
[authorization](mvp.md#authorization) to each action. See
[frontend architecture](../architecture/frontend.md) for component
responsibilities and data flow.

## Jobs

Open Jobs even on a new installation. Keep registration within reach of
the namespace selector and search. The examples below use fictional data.

```text
[Logo Nomad Loom]                            Nomad online · east   [ System v ]
Jobs                    Register job

Namespace [ development v ]   Search jobs [ cat ]   Status [ All v ]   Clear filters

Job ID           Status     Allocations   Running   Default version   Version count
catalog-api      Healthy    2/2           v2        v3                3
catalog-worker   Stopped    0/0           —         v1                1
```

- Show one namespace at a time. Honor an explicit namespace in the URL.
  Otherwise open `default`, even when empty. Always list it first, once,
  then list other populated namespaces alphabetically.
- Support keyboard search and exact manual namespace entry. If discovery
  fails, keep manual entry available and offer Retry.
- List job IDs alphabetically as links. Filter by case-insensitive
  substring as the user types. Combine search with one status filter.
  Preserve filters across namespace changes. Clear search inline or use
  **Clear filters** to reset both filters while keeping the namespace.
- Show one runtime status, running versus desired allocations and running
  Loom versions. Use the same status on Overview. A healthy allocation
  summary can coexist with failing service checks. Show deployment or
  draining progress while a change is underway. Zero running allocations
  alone cannot establish **Stopped**. Use **Stopped** for confirmed
  absence or a completed stop and **Unknown** for unverified state.
  See [Run and Stop](job-model.md#run-and-stop).
- Name columns and actions precisely. Use `Version count` for the number of
  registered versions rather than a bare `Versions` header.

| What is known | What to offer |
| --- | --- |
| The registry is empty | Register the first job. |
| Selected namespace is empty, other namespaces contain jobs or are unknown | Choose another namespace or register a job. |
| Jobs exist but none match | Clear filters while keeping the namespace. |
| A status filter cannot be evaluated for some jobs | Identify incomplete results. Keep the filter and offer Refresh or Clear filters. |
| The list failed to load | Retry the list request. Keep the current filters. |

## Navigation and page hierarchy

Keep the global header separate from job-level navigation. The brand mark and
wordmark link to the landing Jobs page (`/ui/jobs?namespace=default`). Primary
navigation presents `Jobs` and `Register job` as tab-like links with an active
indicator and current-page semantics, not as generic outlined buttons. The
header contains the appearance selector with System, Light and Dark options
and an accessible name, without a visible `Appearance` label beside it.

Keep a text indicator for Nomad in the global header. Show the region,
last check time when known and a Refresh action. Distinguish disabled,
checking, online, unavailable and authentication failure. During an outage,
keep any [unresolved credential failure](mvp.md#operational-constraints)
visible alongside the current connection state. If Loom itself
is unreachable, mark the reading stale. Report a namespace permission
failure at the affected action or read. Keep registry browsing available
during a Nomad outage.

On job screens, render a secondary header beneath the global header. It carries
a clickable `Jobs / <job-id>` trail and the `Overview` / `Versions (n)` job
section tabs. Both `Jobs` and the job ID are links: `Jobs` returns to the job
list with the current namespace and filters, and the job ID returns to the
job Overview. Keep the action menu visible on both tabs. Show the namespace in
the Overview **Job summary** card instead of repeating it in this header; the
Versions tab need not show the namespace. Do not repeat the job name as a
standalone title above the content surface or show a separate
`namespace / job-id` label in the card.

Use tab/link affordances and shared navigation components for navigation
controls. Keep controls' inner padding and minimum height consistent across
selects and dropdowns.

## Routes and history

| Address | Selection |
| --- | --- |
| `/ui/jobs?namespace=dev&q=cat&status=healthy` | Healthy jobs in `dev` matching `cat` |
| `/ui/jobs/catalog-api?namespace=dev` | Overview following the current default |
| `/ui/jobs/catalog-api/versions/2?namespace=dev` | Versions with v2 selected |
| `/ui/register` | Register a new job or another version |

Redirect `/` and `/ui` to `/ui/jobs?namespace=default`. A job named
`register` remains addressable under Jobs. Follow the [exact identity
rules](../architecture/decisions/0014-browser-identity.md) for all links,
including IDs with literal percent escapes, Unicode, `?` or `#`.

Use links that support copying, middle-click and opening a new tab.
Carry search text in `q` and the status filter in `status` through job
and version links and back to Jobs. Editing filters replaces the current
history entry.
Switching namespaces, opening jobs, changing versions, following pins and
opening registration add entries. Back, Forward and refresh restore the
URL selection. A missing version offers a link to the job. A missing job
offers a return to Jobs.

## Inspect a job

Keep the job ID and action menu visible on both tabs.
Overview opens first from Jobs. Its Versions link opens the exact default
shown on screen. Selecting a version updates the address. Returning via
browser history restores that selection.

```text
Jobs / api-gateway                     Run default v2    Stop    Actions v

Overview    Versions (3)

Job summary
Namespace             development
Status                Healthy · 2/2 allocations running
Running               v2 (2)
Latest operation      Run v2 · Accepted
Registered versions   3
First registered      Version v1 · 10 Dec 2026
Latest registered     Version v3 · 18 Dec 2026
Labels                stable (v2)
Required by other jobs 1 job · 1 reference

Default version
Version v2 · stable
Registered 15 Dec 2026                         View version
Depends on           Required by
  database v1          gateway v1

> Required by other jobs (all versions) (1)
```

Overview starts with a job-wide **Job summary** card that is not specific to
the default version. Show the namespace, registered version count, first and
latest registered versions with dates, labels by version (`None` when unset),
and the job-wide incoming-reference summary (distinct consumer jobs and total
references, or `None`). Render these as a real label/value table with subtle
row dividers and no heavy grid; keep version-summary failures local to the card
with a scoped retry so default-version details remain usable.

Overview then summarizes the default. Keep the default-version details and the
job-wide `Required by other jobs (all versions)` section in clearly separated
sections or surfaces so their scopes are distinct. Expand the job-wide section
to see every direct reference, including those to historical versions. Show
the consumer job, its version and the version it requires. Link both ends.
Show totals only once they are known.

Present version identity consistently in Overview, Version history and version
details: title format `Version vN` with the user-set label included after a
middle dot (`Version vN · label`), a separate `Default` badge when applicable,
and registration date in a structured labeled field. Do not show a generic
`Selected version` label for the version the user has already selected, or a
`Version: n` value where the page already identifies the version. Show explicit
direction indicators (an icon with accessible direction text) on `Depends on`
(outgoing) and `Required by` (incoming) dependency lists.

```text
Jobs / api-gateway       Run default v2   Run v3   Stop   Actions v
 Overview  [Versions (3)]

History                                Version v3
> Version v3             18 Dec 2026   Add label      Make default
  Version v2 · stable    15 Dec 2026   Default · Running (2)
  Version v1             10 Dec 2026
                                       Registered 18 Dec 2026
                                       Depends on (1)   Required by (0)
                                         database v2      None
                                       View source
```

List versions newest first in consistent structured rows. Include the
user-set label in each version title when present, show the registration date
as labeled or aligned metadata, and omit the label when unset. Mark the
selection with a background, left border and accessible current-item
indication. Show **Default** separately from the label and selection.
Historical versions remain selectable.

**Depends on** lists the exact versions this version directly requires.
**Required by** lists exact versions that directly require this one.
Each list has its own count, empty state and retry. Following either link
opens that exact version. For example, promoting database v2 leaves a
consumer pinned to database v1 visible under v1 and in the job-wide list,
and absent from v2's Required by list.

### Observe a rollout

Put status, allocations, running versions and the latest operation near
the top of Overview. Show deployment progress or failure when relevant.
For example, Nomad can accept Run v3, fail the deployment and leave v2
running. Keep all three facts visible. Label Nomad revision numbers
explicitly wherever they appear.

Show **Running** and counts on every [identified version](job-model.md#running-versions-and-external-changes)
in history, independently of selection and **Default**. Count unidentified
allocations separately under **Unknown**. Never infer a version from
selection, a successful command or the default.

List individual Nomad checks on Overview. Show which service and
allocation each check covers. Distinguish failures, no configured checks,
checks outside Nomad's visibility and a failed lookup. Offer Retry for a
failed lookup without hiding known allocation state. For a known job,
offer **Open in Nomad** only with a configured browser address. Link to
the exact job in its region and namespace.

### Run or stop one job

Keep individual actions in the header on both tabs. Label the default
action **Run default v3** when v3 is the reviewed default. Browsing v4
leaves this target intact. Separately offer **Run v4** to authorized
users inspecting that version. Confirm a change of running version by
showing the observed versions and the requested target. Allow another
explicit Run of the same identified version.

Confirm Stop inline with the namespace and job ID. Explain that registered
versions remain. If the [active revision or any non-terminal allocation is unidentified](job-model.md#running-versions-and-external-changes),
disable Run. Show the observed Nomad revision and the unidentified
allocation count for explicit Stop confirmation. Combine
this with any warning about an uncertain prior operation in one prompt.
On conflict, refresh and require a fresh decision.

Show submission progress and the resulting action, target and outcome.
Distinguish acceptance, an unnecessary Stop, rejection and an uncertain
submission. Let observations establish when a workload starts or stops.
If the browser loses a response, show **Outcome unconfirmed** and offer
Refresh. The latest operation may belong to another request. A recorded
uncertain attempt requires acknowledgement before another command.

## Register a version

Use the same two steps for first and later registrations. Both steps
stay at the registration address. Registration starts no workloads.

### 1. Job definition

```text
[1 Job definition]     2 Review and register

Jobspec     [Upload file]   Paste HCL
            Choose a file or drop it here

> Variables (optional JSON object)

Cancel                                  Evaluate and continue
```

Start in Upload file. Show a read-only preview with Replace and Remove.
Paste HCL opens a separate editable draft. Both show line numbers. Switching
modes preserves both drafts and submits only the active one.

Allow typing and pasting variables as a JSON object. Highlight syntax
and underline invalid JSON with a text explanation. Blank means omitted.
There is no variables file upload. Preserve values, key order where
applicable, Unicode and exact numeric tokens; insignificant JSON
whitespace and line endings may be normalized to compact JSON.

**Evaluate and continue** checks the active jobspec and variables
without registering anything. Prevent duplicate requests while pending.
On failure, keep the draft, focus a safe error summary and mark the
affected field and location when known. Expand Variables for related
errors. For example, a missing required value can be supplied before
trying again. Never include raw inputs in error messages.

### 2. Review and register

```text
 1 Job definition     [2 Review and register]

New job             development / catalog-api        Region east
Version label       [ stable                                  ]
[x] Make this version the default                            (i)

Depends on
Job [ database v ]    Version [ v1 (Default) v ]          Remove
+ Add dependency

Registration does not start workloads.
Back to edit                                      Register version
```

Show the evaluated namespace, job ID and region read-only. For an existing
job show the version count and current default. Never predict the next
version number. If lookup fails, explain the failure and offer Retry.
Until the lookup succeeds or confirms absence, keep the default choice
unavailable.

| Job at review | Make this version the default |
| --- | --- |
| New | Checked and disabled. Explain “The first version of a job automatically becomes the default.” through an adjacent focusable, touch-accessible information control rather than repeating the explanation as standalone prose beside the checkbox. |
| Existing | Unchecked and editable. The developer can explicitly request promotion. |

The optional label can change without another evaluation. Start with zero
dependency rows. A standalone registration can proceed even if dependency
choices fail to load.

- **Add dependency** adds one removable row. Offer only other registered
  jobs in the evaluated namespace, alphabetically and searchable by
  case-insensitive substring. Disable jobs used in other rows with an
  “Already added” explanation. Re-enable them when released.
- Enable the version selector after job selection. Preselect the current
  default as a concrete number and mark it Default. Allow any exact
  version. A later default change never moves an existing selection.
- Require every added row to be complete. Focus the first incomplete row
  and explain how to complete or remove it. Preserve all other rows.

**Back to edit** keeps both steps in memory. Reuse an unchanged evaluation.
After input changes, evaluate again. Retain the label. Keep pins unless
a successful evaluation changes the namespace, job ID or region. In that
case clear the pins and explain why. Warn before discarding modified
inputs on cancellation or navigation, including reload and close where
the browser permits. Clear the draft after confirmed discard or success.

Review uses local evaluation. **Register version** submits once and applies
[Nomad validation](../architecture/decisions/0023-registration-validation.md).
On success, open the returned exact version. Announce the registered
version and that no workloads started.
Show the actual default, which may have changed during review.
Carry validation warnings to the exact version in the registration
result view. Explain skipped validation. Keep warnings visible across
background refreshes until dismissed or the user leaves or reloads the
page. They are separate from the timed success notice and are never
saved as version metadata.

### Registration recovery

Keep rejected drafts available for correction. The server applies the
[reviewed identity check](../architecture/decisions/0015-registration-review.md)
and [dependency rules](job-model.md#reproducible-definitions-and-dependencies).

| Outcome | User experience |
| --- | --- |
| Invalid inputs or request too large | Identify the affected input or configured limit and offer correction. |
| Nomad rejects the definition | Show the sanitized reason and offer Back to edit. |
| Integration disabled or Nomad unavailable without an unresolved credential failure | Register if local checks pass. Show the skipped validation warning on the new version. |
| A credential rejection is still retained during an outage | Keep registration blocked and retain the draft. Follow the [process lifetime rule](mvp.md#operational-constraints). |
| Nomad denies authentication or permission, or returns an invalid validation response | Block registration. Explain the integration problem and keep the draft. |
| Evaluation capacity exhausted or confirmed timeout before commit | Explain the rejection and allow a later manual retry. |
| Evaluated target changed | Require fresh evaluation and review before submission. |
| Invalid dependency declaration | Show the server’s explanation above Depends on and retain the rows for correction. |
| Missing prerequisite | Refresh the choices. Keep a confirmed missing pin visible until explicitly replaced or removed. Distinguish a failed lookup from absence. |
| Conflicting requirements | Show the server’s message as plain text above Depends on and keep the selected dependencies available for correction. |
| Concurrent edit | Refresh and show previous and current defaults when known. Reset promotion to unchecked for an existing job. Require a fresh choice. If removal is confirmed, show the new-job state. |
| Lost response, client timeout or internal server error | Stay on review. Warn persistently that another submission could create a duplicate version. Offer **View version history** in a new tab and require confirmation for **Submit again**. The latest version alone cannot establish success. |

## Manage registered definitions

### Change the default or label

Offer **Make default** only for a non-default version. Confirm the
namespace, job ID, current default and proposed version. Explain the
effect on future starts. Existing pins and running workloads stay
unchanged. After success move the badge and refresh Overview while
keeping the selected version and address.

Use inline **Add label** or **Edit label** with Save and Cancel. Reject blank
or whitespace-only labels. Only **Remove label** clears an existing
label. Enter saves and Escape cancels. On a concurrent edit preserve the
draft, show refreshed information and require a new explicit save.
A stale default change likewise requires fresh confirmation.

### View and download source

Communicate that original inputs may contain unmasked sensitive values through
a concise keyboard- and touch-accessible cue attached to **View source**, not
a standalone explanatory sentence. Keep the namespace and job visible; omit the
current version from the source context line because the page already
identifies it. **View source** retrieves both inputs on demand. A failure
leaves version details usable.

Open an inline read-only viewer on Jobspec. Switch locally between
Jobspec and Variables. Syntax-highlight HCL and JSON and keep a stable code
viewport height and page scroll position across tab switches. **Hide source**
closes both, as does leaving the selection. Follow the
[source fidelity rules](../architecture/decisions/0019-browser-inputs.md).

Download the active input separately. For example, use
`production_catalog-api_v3.nomad` and
`production_catalog-api_v3.variables.json`. Escape unsafe filename
characters, literal percent signs, the escape marker and filename
delimiters distinctly so distinct identities cannot share a filename.
The HCL source and download preserve the original bytes, including
comments, any byte order mark, Unicode and line endings. The variables
viewer and download use compact JSON that preserves values, key order
where applicable, Unicode and exact numeric tokens, while insignificant
JSON whitespace and line endings are normalized. If no separate values
were supplied, state that briefly and offer `{}` for download. Defaults
declared in HCL stay in the jobspec. There is no resolved export; do not add
a separate explanatory paragraph beside the download action.

### Unregister a job

Keep **Unregister job** in the header overflow menu on both tabs,
separate from workload actions. Check eligibility when opened.

- Show all known blockers together, including incoming links from every
  version. A historical reference still blocks removal. Offer Retry for
  failed checks. Never remove consumers or stop workloads automatically.
- If eligible, name the namespace, job and version count. Warn that
  removal permanently deletes every registered version and its inputs.
  Focus Cancel first. Require an explicit **Unregister job** confirmation.
- Show running or unverified state as applicable. Block removal until
  [eligibility](mvp.md#registry) is established. Recheck on confirmation.
- After a concurrent change, refresh eligibility and require fresh
  confirmation. If a new reference blocks removal, replace confirmation
  with the updated blockers.

On success return to Jobs with the filters and namespace intact. Announce
the removed job and namespace. Keep a newly empty namespace selected for
this view. Omit it from subsequent populated lists unless it is `default`.

## Interaction across screens

- **Runtime refresh.** Refresh automatically while visible, including
  after commands. Preserve focus and selection. During an outage, mark
  retained observations stale and show their age. At
  [expiry](../architecture/frontend.md#runtime-observations), show
  **Unknown** until a fresh read succeeds. Never treat missing data as
  **Stopped** or as permission to act.
- **Feedback.** Use local placeholders for initial reads and subtle
  progress for refreshes. Keep unaffected controls available. Mark stale
  data and offer scoped retries. Never present failed reads as empty or
  safe. Show progress on the active button and prevent duplicate submits.
  Never replay writes automatically.
- **Messages and copy.** Keep copy minimal and specific. Name actions by
  their target or effect (for example, `Edit label`). Show context once:
  omit labels, versions or namespace/job context already visible in the
  current view. Do not scatter arbitrary explanatory or instructional
  sentences beside controls; keep required warnings, errors and recovery
  guidance concise, contextual and attached to the relevant control or
  state. Announce important changes once. Success notices are dismissible
  and last about five seconds, pausing on hover or focus.
- **Navigation.** Keep the brand lockup linked to the landing Jobs page.
  Present primary navigation as tab-like links, not buttons. Use the
  secondary job header with a clickable location trail and job tabs, and
  keep navigation controls visually distinct from action buttons.
- **Stability.** Preserve the user's reading position when an interaction
  changes content height: source viewer open/loading/ready/hide, tabs,
  disclosures, inline edits, dependency rows, validation messages, alerts
  and notices. Reserve space for predictable loading/ready states, move
  focus locally without scrolling when the target is already visible, and
  avoid moving clicked controls unexpectedly. When validation, alerts,
  notices or step transitions focus an offscreen target, reveal it so the
  feedback and focus remain visible. Keep modal dialog action controls
  stationary while dialog content loads or changes height. Intentional
  route/page navigation may move focus to the destination heading. Never
  leave a height-changing control or the content being read displaced under
  the viewport.
- **Keyboard.** Provide a skip link, logical tab order and visible focus.
  Focus the heading after navigation. Preserve focus during filtering and
  refresh. Allow Tab to leave editors. Trap focus only in modal dialogs,
  support Escape to cancel and restore focus on close. Make tooltips
  available on focus and dismissible with Escape. Preserve browser
  shortcuts. Use no custom global shortcuts.
- **Appearance.** Offer System, Light and Dark in the header without a
  visible `Appearance` label; expose an accessible name and adequate
  control padding. Start with System and remember the choice across visits
  and tabs. Only System follows OS changes. Apply the scheme to editors and
  dialogs too. Use compact neutral surfaces, subtle dividers, the primary
  color for primary actions and selection, the amber thread accent for brand
  and active or in-flight emphasis, and text alongside status colors. Give
  cards and expandable cards the same rounded corner and border treatment
  regardless of sibling position, and use delicate row dividers for tabular
  summaries.
- **Accessibility.** Target WCAG 2.2 AA. Provide persistent labels,
  associated errors, accessible names for icon controls and adequate
  contrast. Make dependency direction available as accessible text or
  labels, not color alone. Respect reduced motion and zoom. Maintain
  comfortable touch targets and keyboard access to pickers and menus.
- **Narrow screens.** Preserve all actions. Stack filters and dependency
  rows, use labeled job lists and move history into an expandable list
  above version details. Wrap identifiers and scroll code locally. Use
  compact step indicators and near-full-width dialogs. Keep bulk actions
  accessible in a sticky bar when available.

## Coordinated operations

For coordinated Run and Stop, support multiple selection on Jobs.
Show live progress for each requested job, including blocked
and uncertain outcomes. Keep operation results separate from current
runtime state. Follow [failure handling](mvp.md#failure-handling) for
interrupted operations and links to Nomad.
