# Frontend architecture

This is the accepted design for the [web interface](../product/web-interface.md).
It describes how the [browser application](decisions/0013-browser-application.md)
connects to Loom. See the [technology stack](tech-stack.md#frontend) for
library choices and [conditional integrations](tech-stack.md#conditional-frontend-choices).

## Application boundary

The browser loads the application, reads registry and runtime data and
submits commands through the same Go server.

```text
Browser                                               Go server
Direct visit or reload -----------------------------> Embedded UI
Link or history -> URL module -> loader -+
                                         +-> API ---> HTTP handlers
User action -> feature handler ----------+   module        |
                    |                              Application services
               Local draft                         /        |        \
                                            Evaluation   Storage   Nomad
```

A direct visit or reload must reach the same selection as an in-app link.
A loader may refresh metadata at any time. Only an explicit user action
can submit a change. The browser never evaluates Nomad HCL, resolves the
dependency graph or calls Nomad directly. The server decides whether an
operation is permitted and valid when it receives the request.

## Ownership and dependencies

Organize features around Jobs, job inspection and registration. Compose
them in the application shell. These boundaries apply regardless of the
directory layout.

| Owner | Responsibility | Boundary |
| --- | --- | --- |
| Application shell | Route composition, navigation, appearance and page announcements | Holds no registration draft or source data. |
| URL module | Build links and recover selections from escaped browser URLs | Supplies raw identifiers to loaders and features. |
| Route loaders | Read registry metadata and refresh affected views | Never fetch source or initiate writes. |
| Features | Coordinate user actions, drafts, conflicts and section state | Call application operations through the API module. |
| Shared controls | Consistent interaction, focus and presentation | Receive values and actions from features. No API transport. |
| API module | Translate application operations to HTTP and responses to typed results | Owns wire types, request encoding and error interpretation. No navigation or rendering. |

Features can share controls and URL helpers
without importing each other's page state. Keep generated types and
transport imports inside the [API boundary](decisions/0016-browser-api-client.md).
Use lint restrictions to enforce these boundaries as the shared modules
become available.

## Navigation and reads

The [route table](../product/web-interface.md#routes-and-history) defines
the public addresses. Apply [ADR-0014](decisions/0014-browser-identity.md)
at both ends of a navigation. The URL module parses the escaped pathname.
The API module takes raw IDs and encodes them for the API independently.
Never pass a pre-escaped browser segment or a router-decoded parameter
through as an API identity. Reject malformed escapes before loading data.
Keep search and status filtering local to the browser.

Before returning job or version details, the API module checks the
response against the requested namespace, raw job ID and, for version
details, exact version. Collection reads require arrays. Every job in
a job list must belong to the requested namespace. Treat a mismatch
as a failed read and discard the whole response.

| View | Read plan |
| --- | --- |
| Jobs | Discover populated namespaces independently of listing jobs in the active namespace. Filter the list locally. |
| Overview | Read job metadata, then fetch all version summaries, the exact default version it names and job-wide incoming references. Use the default version for its summary and links, and the version summaries for the job-wide Job summary card. |
| Versions | Read job metadata first, then history and the exact selected version. A default change invalidates badges without changing the route. |
| Relationships | Take outgoing pins from version metadata. Read all direct incoming references once per job snapshot and filter by required version for the selected view. |
| Registration review | Look up the evaluated job and list candidates in its namespace. Load version choices for the chosen prerequisite jobs. |
| Source viewer | Request both original inputs for the selected version only when the user opens the viewer. |

Do not scan other jobs to infer namespaces or reverse references. Reuse
the job-wide reference result across version changes and refresh it
after relevant writes. When opening
[Unregister job](../product/web-interface.md#unregister-a-job), refresh
incoming references even if the job's modification index is unchanged.
Registering or removing a consumer can change those references without
changing the prerequisite's index. A failure in a secondary read must
leave unrelated sections usable; the Overview Job summary card keeps
version-summary and incoming-reference failures local with scoped retries
while default-version details remain usable.

Associate each result with its request and resource, including namespace
and version where applicable. Discard superseded responses even if a user
returns to the same URL. Keep a previous snapshot during refresh only
for the same resource. One shared read/snapshot helper owns this policy
for route views: retain a snapshot only while a refresh is pending or
fails transiently for that same resource, mark it visibly and accessibly
as stale, and offer a scoped retry. Clear retained data when the resource
changes and never combine it with another resource, a different default
version or another route selection. Treat confirmed `job_not_found` and
`version_not_found` responses from any route read as authoritative missing
states with their return links, not as transient failures covered by a
stale snapshot. Keep the refresh-failure outcome separate from whether a
snapshot is retained so write recovery can report a transient failure
even when the snapshot was discarded, and settle confirmed missing states
instead of leaving recovery pending.
Keep failures of independent secondary reads local to their sections
instead of replacing or masking unrelated snapshots. When the default
changes, replace the summary and its links together. Never combine one
version's heading with another version's relationships.

## Runtime observations

The registry determines which jobs appear. Join namespace summaries by
exact job identity. The shell reads integration status independently.
Job inspection reads status, individual checks and the latest operation
independently of the selected registry version. Fetch checks only for
visible job details. Never put source, credentials or runtime snapshots
in the URL.

Poll read-only Loom resources while visible. Refresh immediately after
an action and on returning to the tab. Use two-second intervals during
transitions and fifteen seconds for stable views. Back off failed reads
and avoid overlapping polls. Cancel obsolete work on navigation and
discard late replies. Preserve focus, drafts, selections and open
confirmations when applying results.

On transient failure, expire retained observations two minutes after
their last successful observation, even without another response.
Check expiry before redisplay on resume. A successful integration probe,
failed retry or repeat of cached data cannot renew the observation.
Clear data immediately on removal, identity change or loss of access.
Never use retained data to establish action eligibility.

## Drafts and writes

Keep simple controls in local React state. Use a reducer for transitions
in a registration draft. Use context sparingly for values shared across
a subtree. Keep the appearance preference separate from registry state.

Protect navigation during in-flight writes at the active route-tree level.
At most one component in the active route tree owns the router navigation
blocker. Features own and expose their pending-write state and disable
conflicting actions; the route owner combines those states, presents
progress and handles post-response navigation or recovery. Do not register
independent blockers in sibling feature components. On the inspection
routes, one route owner covers unregister, label and default writes across
both tabs; the registration page is the sole blocker owner for its route
because it owns both dirty-draft navigation protection and in-flight
submission guarding with no sibling write features. The frontend lint
configuration restricts blocker registration to these route-owner modules.

The [registration workflow](../product/web-interface.md#register-a-version)
uses one draft across both steps. Track which revision of the active HCL
and variables produced the reviewed identity. Edits invalidate that result.
A late evaluation cannot advance a newer draft. Label and dependency edits
do not affect evaluation. Dependency pins record whether the selected
version was derived from metadata or explicitly chosen by the developer.
Metadata refreshes may update only derived auto-selected values, never
explicit developer choices.

1. Evaluate the active inputs. On success, use the returned target for
   lookup and prerequisite selection. Only a confirmed job-not-found
   response establishes the new-job state.
2. Keep the reviewed target and concrete pins separate from refreshed
   metadata. Submit the original inputs and the target assertion described
   in [ADR-0015](decisions/0015-registration-review.md). Omit default
   promotion and the modification index unless the developer explicitly
   promotes a version of an existing job.
3. On success, navigate using the identity and version in the response.
   Refresh metadata to learn the actual default. Another registration
   may have occurred since the lookup.

For all [protected writes](api-conventions.md#concurrent-edits), retain
the modification index associated with the information the user reviewed.
Background refreshes must never silently replace that index.

When multiple reads are required, acquire the modification index before
loading the information presented for review. Never pair older cached
details with a newer index. If the index becomes stale, reload in the
same order and require fresh review before retrying.

Keep the reviewed default and its registry index together for Run.
Explicit version selection targets that version independently. Preserve
the operation ID and Nomad job modification index reviewed for
[confirmation](api-conventions.md#concurrent-edits) when applicable.
A conflict requires renewed review. Never substitute values from a poll.

After success, refresh affected metadata, history and relationships.
After removal, also refresh the job list and namespace choices.

Distinguish confirmed rejection from an unknown write outcome. Losing a
response does not cancel a server commit. Neither a loader refresh nor
a transport retry may repeat a write. See [recovery behavior](../product/web-interface.md#registration-recovery).

## API and input handling

The [OpenAPI contract](../../api/openapi.yaml) owns wire formats. Generate
types from it and keep generated declarations out of version control.
The API module classifies each operation as a read or a write. For each
write, it maps every documented error status and code to a recovery
outcome. Generated types check that the mapping stays complete as the
contract changes.

After dispatch, report rejection only when a valid API error matches
the operation, status and code and establishes rejection.
Treat malformed, unexpected or ambiguous responses as unknown. Features
use the outcome to guide recovery and structured fields to target errors.
They never extract locations from message text.

Keep a lost response local to the initiating view. Show a persisted
[uncertain operation](decisions/0024-lifecycle-operations.md) independently.
Refreshing can reveal a later operation and cannot prove which request
produced the latest workload state.

Use `GET /v1/namespaces` to discover populated namespaces. The
[Jobs selector](../product/web-interface.md#jobs) always offers `default`
first, even when the response omits it.

Apply [the input lifetime and fidelity rules](decisions/0019-browser-inputs.md)
throughout the editor, transport and viewer.

- Reject invalid UTF-8 during upload. Preserve any byte order mark and
  original line endings when decoding an uploaded HCL file, and keep
  those bytes unchanged through evaluation, registration, retrieval and
  download. On retrieval, fail the source read if the response contains
  invalid UTF-8. Replacing malformed bytes would silently change the
  original inputs.
- Keep variable input as text. Use lossless parsing and serialization for
  both evaluation and registration. Read source responses as text before
  lossless parsing. Variable JSON preserves values, key order where
  applicable, Unicode and exact numeric tokens, but insignificant JSON
  whitespace and line endings may be normalized to compact JSON rather
  than preserving the original variable bytes. Ordinary metadata can use
  native JSON handling.
- Revoke download URLs on close or navigation.
- Keep download filenames injective. Escape unsafe and delimiter bytes
  with browser-preserved bang escapes (`!XX`, with literal `!` as
  `!21`). Firefox rewrites `%` and Linux WebKit rewrites `~` in download
  attributes to `_`, so either would collapse distinct identities.

## Components and styling

Follow [ADR-0018](decisions/0018-interface-components.md) for the boundary
between standard controls and shared Loom behavior.

- Compose one version details component in summary and full modes. Both
  receive an exact version and its relationships. The containing feature
  owns version selection, history, mutations and source retrieval.
- Render version identity through shared metadata components in Overview,
  Version history and version details. Include the user-set label in the
  version title (`Version vN · label`), keep the `Default` badge and
  registration date as separate structured fields, and do not build loose
  one-off version metadata rows in features.
- Share the namespace selector, exact version links, confirmation dialog
  and incoming references table across their consumers. Keep confirmation
  focus behavior in the dialog and eligibility checks in the feature using server data.
- Own primary navigation, job-section tabs, the brand home link and the
  clickable job breadcrumb through shared navigation components. Use links
  with current-page semantics and tab affordances rather than button variants
  for navigation. Keep the global header and the secondary job header
  distinct; features own only their tab content and header actions.
- Render version relationships through shared direction headings. Keep
  `Depends on` marked as outgoing and `Required by` marked as incoming with
  an icon plus accessible direction text, not color alone. Separate
  default-version details from job-wide reference sections with distinct
  surfaces or sections and clear scope labels.
- Keep select controls on the shared `SelectField` component and control
  geometry in `web/src/theme/controls.ts`. Features and shared controls must
  not render raw select elements or feature-owned MUI `TextField select`
  controls; the frontend lint configuration rejects them outside the shared
  `SelectField` implementation. Keep comfortable inner padding and minimum
  control heights in the shared control/theme boundary rather than styling
  individual dropdowns.
- Own card surfaces in the theme so outlined `Paper` cards and `Accordion`
  cards share one border radius and border color regardless of sibling
  position or expanded state. Do not rely on MUI's first/last-of-type
  accordion radii or override corner shape per feature.
- Compose the Overview Job summary card from the shared `SummaryTable`
  component: semantic label/value rows with subtle divider-colored separators
  and no border after the last row. It owns job-wide facts (namespace,
  registered version count, first/latest registration, labels and incoming
  usage). Keep namespace there on Overview rather than repeating it in the
  job header; version-summary loading and failures stay local to this card.
- Keep interface copy minimal and contextual. Features own state, error,
  warning and recovery messages; avoid arbitrary instructional prose and
  repeated context. Essential warnings may be attached to the relevant
  action through a compact accessible cue instead of standalone sentences.
- Own focus and viewport stability through the shared helpers in
  `web/src/shared/viewport.ts`. Use `focusWithoutScroll` (`preventScroll:
  true`) for local programmatic focus moves whose targets are already visible:
  inline edits, closing dialogs, source viewer focus and search clearing. Use
  `focusWithReveal` for validation summaries, alerts, notices and
  step-transition regions that may sit offscreen, revealing them so focused
  feedback remains visible. Retry focus uses `focusWithReveal` with its
  top-edge check so a visible region top stays put while an offscreen region
  is revealed; route-level heading focus remains intentional navigation. Use
  `useViewportAnchor` on the stable container/heading of height-changing
  interactions so the user's visible reading position is preserved when
  content above expands, collapses or changes. Offscreen anchors and scroll
  changes from user input or native scroll anchoring take precedence over the
  hook's adjustment. Reserve predictable space for loading/ready/error states
  where practical (for example source viewer skeletons and fixed code
  viewport), keep height-changing controls and actions from moving under the
  pointer, and keep modal dialog action controls stationary with
  `ConfirmDialog`.
- Only the shared editor imports CodeMirror. It presents editable inputs,
  read-only previews and diagnostics. Local syntax feedback cannot certify
  a jobspec. Keep syntax extensions and editor styling inside this boundary.
  Provide HCL and JSON syntax highlighting there, and use a stable fixed-height
  viewport for read-only source viewers so switching inputs does not shift
  page height or scroll position.
- Define semantic colors, spacing, typography, focus and control defaults
  in one theme, following the [visual identity](visual-identity.md) and
  [ADR-0020](decisions/0020-visual-identity-and-design-tokens.md). Palette
  and font tokens live in `web/src/theme/tokens.ts`; Material UI color
  schemes and CSS variables are built from them in `web/src/theme/index.ts`.
  Restrict feature-level styling to layout using theme values and do not add
  literal colors outside the theme module. Put repeated styles in shared
  controls or the theme. Derive editor colors from the active scheme through
  theme variables. Keep brand marks in shared components and serve browser
  assets through the Vite `/ui/assets/` pipeline. Use the same components
  and state at every width.

## Serving and verification boundaries

Follow [ADR-0017](decisions/0017-embedded-interface.md) for distribution.
In development the frontend server proxies API calls to Go. The embedded
server serves HTML only for recognized browser routes on GET and HEAD.
Revalidate HTML on every use with `Cache-Control: no-cache` and an ETag.
Reserve `/ui/assets/` for Vite content-hashed files. Cache them as
public and immutable for one year. Unknown
routes and missing assets return 404. Preserve API and health responses
independently of browser routing. API-only builds expose no UI routes.

Apply the [testing principles](../development/testing-principles.md) at
the boundary that owns each behavior. Check URL conversion, serialization
and draft transitions in isolation. Exercise interactions through rendered
controls. Verify transport against real Go handlers and navigation through
the assembled executable. For identity-sensitive actions check both the
displayed selection and the actual target of the request. Keep business
rule coverage in the server packages.
