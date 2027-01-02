# Reputation — Context

**Audience:** Developers and agents working in `src/contexts/reputation/`.

Review, Inbox and Reputation are one bounded context (rule 7 of
[`docs/rules.md`](../../../docs/rules.md)), and all of their code is here. This
file is the feature map: where each feature lives and the rules it must keep.
The longer narrative of the former Review and Inbox guides is at the protected
tag `docs-archive-2026-11-05`
(`git show docs-archive-2026-11-05:src/contexts/review/CONTEXT.md`, and the same <!-- doc-ref-ignore: paths inside the docs-archive tag, not this checkout -->
for `src/contexts/inbox/CONTEXT.md`). Decisions are in `docs/adr/` (0046
notifications, 0055 handling cycles and reply truth, 0057 queues, 0060 property
fence, 0067 Google rating goal, 0071 manual priority); operations are in
[`docs/operations/runbooks.md`](../../../docs/operations/runbooks.md),
[`docs/operations/review-lifecycle-recovery-approval.md`](../../../docs/operations/review-lifecycle-recovery-approval.md)
and
[`docs/operations/inbox-response-targets.md`](../../../docs/operations/inbox-response-targets.md).

## Responsibility

- **Review**: stable external-review identity, provider observation and content
  lifecycle, and the RepKey-owned Reply workflow. Provider-controlled content is
  a bounded cache, never the identity or history authority.
- **Inbox**: unified triage for Reviews and private feedback: open/closed
  workflow state, assignment, escalation, manager priority, internal notes,
  Handling Cycles, Response Targets and new-item counts. An Inbox Item points to
  exactly one Review or feedback source and carries only triage state; Review and
  Guest content is read through context-owned lookup ports
  (`inbox/*-lookup.port.server.ts`), never cross-context SQL, and the handling
  stores stay content-free.

## Area root

- `build-review.ts` assembles provider transport, source authorities, consumer
  registration and the `registerWorkerJobs` contribution.
  `build-reply-use-cases.server.ts` builds the Reply workflow and library
  commands and keeps worker and maintenance capabilities out of
  `publicApi.reply`.
- `build-inbox.ts` assembles Inbox's adapters and durable registrations;
  `build-inbox-use-cases.ts` constructs the use cases and projects
  `InboxPublicApi` for the production and Storybook containers alike.
- `public-api.ts` is the one file another area may import. It is server code: it
  re-exports Reputation's server writers. A browser file takes only types from
  it (`import type`) and takes values from the feature contracts.
- `server/` holds the server functions: `reply*.ts` for Review, `inbox-*.ts` for
  Inbox, and the `inbox.ts` barrel that re-exports the Inbox ones.

## Domain

`domain/` holds the pure types, rules, constructors, events and errors of Review
and Inbox. It imports no I/O, no framework and no clock.

Where both had a module for the same job, the name says whose it is:
`review-types.ts`/`inbox-types.ts`, `review-errors.ts`/`inbox-errors.ts`,
`review-rules.ts`/`inbox-rules.ts` and `review-events.ts`/`inbox-events.ts`.
Inbox's constructors and manager priority are `inbox-constructors.ts` and
`inbox-priority.ts`.

Event modules end in `-events.ts`: they are the only domain modules
`src/shared/events` may import.

The Reply workflow's hand-written oracle is `reply-workflow-oracle.test-fixtures.ts`.
`reply-workflow.property.test.ts` here and
`replies/reply-workflow.model.integration.test.ts` use it.

Reputation's own code imports these files directly. Other areas reach them only
through `public-api.ts`. Feature screens may not import them: they take the types
through `public-api.ts` and the values the browser runs (priority levels and the
effective priority, the feedback outcomes, the revision-conflict check, the
unfilled-slot message) through `inbox/contracts.ts` and `replies/contracts.ts`.

## Contracts and ports

The browser contracts are `inbox/contracts.ts` (Inbox schemas and the bulk
limit), `inbox/inbox-queues.contracts.ts` (the queues), `library/contracts.ts`
(Reply library and draft-check schemas), `library/reply-library-resolver.contracts.ts`
(resolves built-in and stored templates; the library commands and the Storybook
library fixture run it) and `replies/contracts.ts`. A contract may not import a
server port, so a port type a contract needs (the Inbox filter shape, the stored
template shapes) comes through `public-api.ts`, as a type.

Each port sits beside its implementation as `<impl>.port.server.ts`. A port
implemented in a build, in composition or by another area sits with its
callers: `sync/google-review-api.port.server.ts` and
`sync/targeted-google-review-reference.port.server.ts` (Integration's
review-sync adapters implement them, taking their types through `public-api.ts`),
`sync/review-queue.port.server.ts` and `replies/reply-writer.port.server.ts`.
Inbox imports Review's authority ports and its open-transaction handle from
`reviews/` instead of keeping copies (ADR 0008, note 2026-11-25).

## Feature layout

`inbox/ui/inbox-list.tsx` owns the Inbox list panel, its loading/error/empty
content choice, pagination and selectable rows. Its Storybook states live beside
it in `inbox-list.stories.tsx`; their titles and state names remain stable.

Customer voice links open this same list with a `voice` search key. Each
page uses the AI finding read through the route's Inbox functions. Only
the server supplies `matchingReviewIds`, restricted to reviews in the
selected Property across all queues, including handled reviews. A failed
verification withdraws cached rows. Refusal of a list page, detail, notes,
history or queue counts clears affected lists, counts and cached item reads.
A notification can recover its Property from another queue. Late list,
item and count refusals apply to the original
Property after switching queues or Properties. A pending queue shows its
loading state without carrying over the previous queue’s rows. An unavailable
notification drops the selected item, explains its absence and keeps any
verified unrelated queue. The mounted queue automatically reloads once
if it could include the refused item. Only loaded rows retain bulk selections
and count towards the selection limit. The mounted
all-properties count refreshes for the remaining Properties. Only the
denied item loses its link, so a different notification can still open. A refused reply
stage rechecks the count answer so the rail can switch to Open. Losing
the session or access to the all-properties count or ordinary Property
picker clears all Inbox reads and disables mounted queue reads.
A retry cannot reuse those rows as placeholders. Expired and missing sources
withdraw evidence and cached snippets. Ordinary queues keep the unavailable
row, workflow and history. A page already loading can still deliver new work
without restoring the snippet, even after switching queues. A verified
finding discards an older cached detail for the same review. If the pane
is open, it lets a pending read finish and rechecks a late older result
once. Another older result leaves the pane ready for manual retry. A newer
source revision, unavailable content or a different review or Property
closes the finding to further reads until reopened.
Neither an earlier refresh nor a late command can restore the rows.
A reply alone keeps the originally verified reports and other drafts open.
Answered reports show Replied. A newer detail can confirm a reply or
reopen a report. On a single complete page the rows give the open count.
Across pages the latest server count covers the whole finding. On a
partial list a closure waits for a new count. An earlier page and a later
one can count different open reports even when their totals agree.
A newer detail can update a complete list's progress. An open row rules
out completion even on a partial page.
A change confirmed by detail or conflicting page counts
triggers one refresh of the loaded pages. When all have answers the return
link goes to Overview.
A direct item link follows verified pages until the item is found.
Exhaustion or a refusal removes the item from the URL. A transport failure
preserves it for retry. The return link restores the original finding and
time range. Overview links open the drawer with the window that produced
the count, even if a new comment changes the automatic range.
Choosing a queue clears the finding. Reading a
finding is not an Inbox visit: it never moves the last-visit time behind the
new-item marks and count.

`replies/ui/` owns the browser reply composer: its controller, the autosave
coordinator, the draft session and its context, edit measurement, composer
transitions and the `use-reply-*` hooks, with their tests. The composer
components (the form, editor, dock, footer, suggestion and template menus, the
draft-waiting state and their stories) are in `replies/ui/composer/`, and the
reply as shown in the thread, with its commands and check, is in
`replies/ui/message/`. `use-reply-actions.ts` and its helper
`reply-draft-stream.ts` stay in `src/components/inbox`: the first imports Review
and AI server functions as values and the second a type from an AI `*.server`
module, which the feature-UI import rules refuse, and the Storybook stubs and
the draft session import them from there.

On a phone, writing a reply takes the whole detail sheet, sized to the visible
viewport so that an open keyboard covers neither the text nor the buttons. The
line with the caret stays on screen when the keyboard opens and when a message
appears. From the top stand the title, the review in two lines that open to its
full text, the reply, and one row of buttons with at most one of them filled: drafting
while the box is empty, sending once it has words, `Use draft` while a suggestion
stands in the place of the text. What stops the reply is one message above the
row, by priority. A low view shortens the title and the review first.

The dock and this writing view are two presentations of one mounted editor: a
component asks `useIsWritingView()` (`composer-presentation.ts`), never the width
of the screen, and the text field stays the same element in both.
`inbox-detail-sheet-writing-states.stories.tsx` measures the main states in the whole
sheet; `reply-writing-row.stories.tsx` and `reviewed-writing-row.stories.tsx` cover the
rest of the row.

Sending the reply or going back to the review returns to the thread. An internal
note is written beside the thread, and its sheet keeps the full height. Browser
Back closes the sheet: the words of a draft are saved on the way out, and an
unsaved edit of a published reply asks first.

`inbox/ui/` also owns the Inbox detail: the panel and sheet, case toolbar,
conversation thread, notes, history lines, feedback handling, review cause and
correction, the Google check, and the `use-inbox-detail*` hooks, with their
tests and stories.

The Inbox page, queue, filter, row, selection, shortcut and cache primitives are
in `inbox/ui/page/`, with their tests and stories. The Response Target chip and
the deadline refresh that reloads the detail are in `response-targets/ui/`. The
panel receives commands as props, reads Inbox types through `public-api.ts` and
runs the Inbox values from `inbox/contracts.ts`. The browser remembers the row
spacing choice; a phone draws roomy rows and offers no choice. The open count
summary requires both source permissions and excludes overlapping shared queues from its sum.

`response-targets/` owns Response Targets end to end: the stores (`store`,
`policy.store`, `analytics.store` and `reminder-release.store`, each
`*.server.ts`) with their ports; `get-response-targets` and
`set-response-target-policy`; the reminder release decision, the tick
(`reminder-release.server.ts`, `release-reminders.server.ts`) and the
`release-reminders.job.server.ts` scheduler job; `google-review-target-completion`
and the archive consumer; the restated-revision exclusion store and its Review
read; and, in `ui/`, the Organization settings card and analytics summary. The
target rules stay in `domain/response-target.ts`. Inbox's command and projection
code imports these server files directly. Its server functions are in
`server/inbox-response-targets.ts`.

## Reply writes

`replies/store.server.ts` builds the Reply writer (`createReplyWriter`): draft
writes and guarded command updates. Each interactive write takes the observation
fence, then locks Review before Reply; a draft save that names the revision it
read is refused when the row has moved. The `ReplyWriter` type is derived from
it in `replies/reply-writer.port.server.ts`; the command store and the reply
repository each build the writer from `db` and the clock.

`replies/scope-effects.server.ts` holds the effects that need no Review helper:
bulk AI-draft withdrawal, restore fencing and Organization closing and scrub.
They run in the caller's transaction and lock Reviews in tenant/id order before
touching Replies. Shared AI purge and restore recovery cannot import a context,
so they take them as a port type declared in `shared/db/reply-scope-effects.ts`
and every entry point that can reach them is handed the writer where it is built.

`replies/contracts.ts` is the browser contract: the revision identity (from
`shared/reply/reply-revision.ts`, also used by Review) and the editor fence that keeps
an active editor bound to it and sequences its own mutations, so background reads
cannot authorize stale text and delayed responses cannot revive a deleted draft.

`replies/row-commands.server.ts` holds the writes that need only the caller's
transaction: the provider mirror refresh and removal, cancellation and
confirmation at an observation, source-change and guest-edit returns to draft,
and AI adoption. Reputation's stores import them directly, under the Review
lock they already hold; the source,
attempt and measurement fences stay in those stores. Nothing outside
`replies/` writes the `replies` table, and `shared/architecture/reply-single-writer.test.ts`
fails on a new writer. Shared code reaches the effects only through the port.
`composition/reply-scope-effects.ts` supplies the writer to the context builds,
the declared-capability deploy step, the AI control, restore-verify and purge
scripts; there is no global binding. An entry point built without it refuses at
the first purge or fence, and `composition/reply-scope-effects.test.ts` proves
each one passes it.

## Provider content

`content/store.server.ts` writes the stable Review identity and the independently
expiring `review_source_contents` row in the observation transaction. Provider
values and renewable fetch clocks are written only to that content row; the nullable old
columns remain in the schema and erasure still clears retained copies. Review's
observation repository keeps material-revision comparison and history, including
the observation text comparison needs. Serving, AI freshness, sync and lifecycle
reads use the content row. Only a provider fetch can renew its expiry. The Review retains its connection
for the database publication guard and its first-fetch history for re-observation
after erasure; neither is served as provider content.

## Inbox commands

`inbox/command-store.server.ts` builds the atomic Inbox command store from
cohorts that share one runtime (`command-runtime.server.ts`: the transaction
authority check and the single-row transition runner): `assignment-commands`
(assign, bulk assign, release and manual reopen), `status-commands` (bulk
reopen, escalation and priority), `note-commands` and `source-commands`
(create, source projection, withdrawal, transition, reply observation and
receipts). Helpers shared with the other Inbox stores sit beside them in
`inbox/` (guards, cycle facts, projection, histories, mappers).

## Review sync

`sync/` holds the code that reads Google into Review: `admit-review-sync`
(Integration's entry), discovery and the refresh sweep, provider snapshots and
their runs, head checks, targeted reads, the check of one review on Google,
provider subject keys and their inventory, the Google review port and the one
translation of a provider failure into the Review error
(`google-review-api-error.server.ts`), the review queue port, and the worker
runtime (`review-worker-runtime.server.ts`) that registers the Review jobs. Each
job is `<name>-job.server.ts`; "Review jobs and consumers" below names every
job and what it does.

## Reply publication

`publication/` holds the path from an approved Reply to Google: the publish job
with its pre-read and scope resolver, reconciliation of ambiguous attempts,
dispatch evidence, the Google reply observation store with its fence and clock,
cancellations and `publication-outbox-consumers.server.ts`.

## Reviews

`reviews/` holds the Review record: its repository, command store and Review
writer, the observation repository and its retention, the exact-current
authorities for reply observation, source transition and Response Targets, the
governed reads (eligible reviews, serving stats, Google rating reads and weekly
history) and the AI review source.

## Content lifecycle

`content/` holds provider content lifecycle: the content store, source-content
purge, the lifecycle store and its sweeps, the checkpointed lifecycle run
(`run-source-content-lifecycle.server.ts`), its report
(`collect-source-content-lifecycle-report.server.ts`) and the destructive
quarantine (`review-lifecycle-safety.server.ts`), expiry activation, and
operator recovery (evidence, approval and executor). Operator scripts reach the
run and the report through `public-api.ts`.

## Reply library

`library/` holds the manager's voice and templates: the library repository, the
layer operations, the template picker and draft check
(`layered-reply-template-operations.server.ts`), the template frame choices and
the AI reply frames. Its browser contract is `library/contracts.ts`, and the
resolver is `library/reply-library-resolver.contracts.ts`.

The account page at `/settings/reply-voice` reads and confirms defaults without
an anchor property. `library/account-reply-voice.server.ts` requires a current
AccountAdmin with organization-wide library rights. Its snapshot in
`library/account-voice-snapshot.server.ts` names active properties and their
local style fields and languages. It excludes local wording, signer and contact
details. The account page checks both the account version and the property
summary revision. The pilot also offers a separately confirmed account edit.

Setup and property edits save local voice fields even at the first property.
This is the reply voice exception to the one-property rule in ADR 0073.
A property can return to account defaults against both voice versions while
keeping its short name for signatures, signer, contact and scenario choices. Voice saves
recheck the actor through Identity under lock in the write transaction.

Property choices use `library/scenario-voice.contracts.ts`. Settings and import
share `library/ui/reply-scenario-editor.tsx`. Compare the effect at every use in
`library/scenario-comparison.server.ts` before applying a signed change through
`library/scenario-voice-store.server.ts`. The client sends edits and expected
versions. Reputation checks authority and computes the affected replies.

The shared scenario rules live in `src/shared/reply/`. The field resolver,
local wording and assembly live in `src/shared/reply-library/`. The template
picker previews a written body or a complete star-only reply. The draft writer
rechecks the selection and source under lock. Keep manual settings separate
from the existing provider contract and historical review analysis
([ADR 0077](../../../docs/adr/0077-property-reply-voice.md)).

For the registered two-stage writer, `reviews/ai-source-original-status.server.ts`
distinguishes no comment from an unavailable original. The scoped read returns
the status alongside the numbered original. After verification,
`library/scenario-frame.server.ts` binds the resolved choices to the property
and both settings versions. It uses `library/ai-frame-reservation.server.ts`
to reserve the opening and local part indices once per request. A repair reuses
them. Contact and signer text stay inside RepKey.

### Editable suggestions (controlled pilot)

`src/composition/reply-delivery.server.ts` supplies the same property selector
to web and worker. Inbox selects the reviewed editor only for the trusted
organisation and property pair. Other properties retain the existing composer,
settings confirmations and publication checks. Requests cannot opt in.
`inbox/get-inbox-item-detail.server.ts` reads the review and reply again around
`replies/reply-editor-inputs.server.ts`. The current input version, reply revision
and publication cycle travel together into the editor.

- `replies/draft-delivery.server.ts` checks the actor and locks the current
  inputs. `replies/local-preview.server.ts` handles local choices.
  `replies/writer-delivery.server.ts` checks the signed writer result.
  `replies/reply-restore.server.ts` checks Undo against the saved predecessor.
- `replies/ui/composer/reviewed-draft-editor.ts` owns pending edits, save
  acknowledgements and conflicts. `reviewed-preview-session.ts` owns the
  preview. The editor can still write manually if a preview fails. For written
  reviews automatic preparation starts after the reply box has been open on
  Public reply in a visible browser tab for two uninterrupted seconds.
  Selecting Internal note, folding the box or hiding the browser tab stops the
  wait, and it starts again from zero. The explanation opens from the
  information button beside Draft with AI on hover, keyboard focus or tap, and
  it is the accessible description of that AI button. A draft request asks no
  further confirmation. This does not create or change a property permission.
  `reply-ai-menu.tsx` draws the button and its text for this composer and for
  the ordinary one, which shows it wherever AI can draft and keeps its own
  timing: two seconds after the review opens, in either mode.
- `replies/reviewed-action.server.ts` checks the displayed decision.
  `replies/publication-proof.server.ts` rechecks the approved revision and
  guest input at publication. `replies/claim-publication.server.ts`
  guards the final claim. The worker uses the approval proof for that cycle.
  An ordinary approval made before enrolment retains its original checks for
  claim and same-cycle retries. A stale reviewed input requires another review.
- Migration 0180 installs the source version default and rotation trigger.
  `content/reply-input-maintenance.server.ts` backfills surviving null versions
  after that checkpoint. `content/reply-input-recovery.server.ts` rotates
  restored inputs during isolated recovery. See the
  [operator commands](../../../docs/operations/operator-commands.md).

Before removing a pair, count reviewed drafts, pending approvals, authorised
cycles, failed attempts and unresolved sends for that pair. Resolve outstanding
work with the pilot still installed where possible. Removal invalidates open
previews and leaves reviewed drafts and pending submissions fenced against
legacy writes and approvals. A worker claim cancels an unclaimed reviewed
authorisation and retains its evidence. A previously legacy draft returned
by this cancellation requires new wording before legacy resubmission.
Already claimed attempts follow the usual reconciliation path. An exact late
confirmation still records the approved measurement and retires a local
selection. Removed properties no longer advance the library order. Removal
neither converts drafts nor triggers a sweep. Restore the pair to finish reviewed work
that cannot be completed in the legacy editor.

## Review

### Boundaries

- Property supplies only current source-epoch facts; Integration invokes Review's
  sync admission (`sync/admit-review-sync.server.ts`). All credential-bearing
  provider work stays in this deployment.
- Inbox receives content-free exact-current reply and Response Target authority
  (`reviews/reply-observation-authority.port.server.ts`,
  `reviews/response-target-authority.port.server.ts`); Metric may project a
  verified reputation fact but cannot infer provider truth.
- The source fence is the Property row locked `FOR NO KEY UPDATE`, always before
  Reply truth and the Review (ADR 0060). An exact-current authority runs its
  consumer on the Review transaction's own client, so it never waits for a
  second client while holding the fence.
- AI provider output is not a Reply. Only explicit adoption creates a draft, and
  Review receives only a boolean Portal Brand-current answer.
- Manager-authored Reply export and destructive lifecycle contributions stay
  outside `public-api.ts`; no request path may call them.
- Google-controlled content, provider identifiers, observations and reputation
  material are never exported as manager-authored data.
- Reporting reads the cache only through ports: `ReviewGoogleRatingReads`
  (`reviews/google-rating-reads.port.server.ts`; counts and star sums of
  servable Google reviews, no window sum under ten reviews, weekly history in
  `reviews/google-rating-week-history.server.ts`) and `ReviewServingStats`
  (`reviews/serving-stats.port.server.ts`; reply rate and reply time from the
  head's state and Google's time, never reply text). A review is replied once
  when its Google reply observation head is `live` or RepKey published a reply.

### Feature map

The server functions are the `reply*.ts` files in `server/`. The Reply commands
that need Inbox and Review truth together are in `replies/`; the observation,
source transition and Response Target authorities are in `reviews/`. Its pure
types, rules, events and errors are in `domain/`: `review-types.ts`,
`review-rules.ts`, `review-events.ts`, `review-errors.ts`, and the `reply-*`,
`discovery-*`, `head-*`, `google-reply-observation`, `material-review-revision`
and `snapshot-failure-backoff` modules.

| Feature                          | Server function (file in `server/`)                                                                                                     | Use case or store                                                                                                                           |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Draft, submit, confirm, edit     | `draftReplyFn`, `submitReplyFn`, `approveReplyFn`, `editPublishedReplyFn` (`reply-draft.ts`)                                            | `replies/reply-operations.server.ts`, `replies/reply-command-store.server.ts`, `replies/store.server.ts`                                    |
| Reject, delete, try again        | `rejectReplyFn`, `deleteReplyFn`, `retryPublishFn` (`reply.ts`)                                                                         | `replies/reply-operations.server.ts`, `replies/reply-command-store.server.ts`                                                               |
| Check Google again               | `checkReplyPublicationFn` (`reply.ts`)                                                                                                  | `publication/check-reply-publication.server.ts`, `publication/reconcile-reply-publication.server.ts`                                        |
| Account reply voice              | `getAccountReplyVoiceFn`, `saveAccountReplyVoiceFn` (`reply-library.ts`)                                                                | `library/account-reply-voice.server.ts`, `library/account-voice-snapshot.server.ts`                                                         |
| Reply library (voice, templates) | `getReplyLibraryFn`, `saveReplyVoiceFn`, `saveReplyTemplateFn`, `setReplyTemplateHiddenFn`, `resetReplyTemplateFn` (`reply-library.ts`) | `library/reply-library-layer-operations.server.ts`, `library/reply-library-resolver.contracts.ts`                                           |
| Template picker and draft check  | `listReplyTemplatesFn`, `loadReplyTemplateFn`, `checkReplyDraftFn` (`reply-templates.ts`)                                               | `library/layered-reply-template-operations.server.ts`, `library/template-frame-choices.server.ts`, `replies/reply-content-policy.server.ts` |
| Check a review on Google (Inbox) | none (public API `ReviewGoogleReviewCheck`)                                                                                             | `sync/check-review-on-google.server.ts`                                                                                                     |

Reads for the Review screens go through `public-api.ts` and the eligible-read
helpers in `reviews/eligible-reads.server.ts`; no Review server function lists
Reviews.

The Inbox list read reports why a Review's content is missing. For the Reviews
without a snippet it asks `findUnavailableReasons`, which answers
`gone_from_google` or `copy_expired` from the stored content state and the
expiry and never reads a content column. Any other missing content has no reason.
The detail read knows only an expired copy; the open item takes any other reason
from the row it was opened from.

Guest voice asks Review for the current population with `readTrendPopulation`.
The 10,001st row signals overflow. `hasText` counts comments even when analysis
cannot accept them. The server-only `analysisSizeEligible` answers the size
part of `ANALYSABLE_REVIEW_SQL` using the stored canonical length and the sum of
the raw UTF-8 bytes for text, language and reviewer name. Both limits are
inclusive. A missing decision is unknown. The read still checks active content,
revision, epoch, local dates and hard expiry. It returns neither lengths nor words.

Inbox decides which items the reader may open. For up to 100 of those candidates
under one Property, `readCurrentSourceMembers` in `reviews/current-source-members.server.ts`
checks the Organization, Property and source epoch, active Review and content,
both revisions, analysis sequence, local day, rating and expiry in one statement.
It returns only matching Review IDs to the caller. A changed or expired source
loses the entire example. An oversized but current review may still have a link.

### Review jobs and consumers

Registered by `registerReviewWorkerJobs`
(`sync/review-worker-runtime.server.ts`) and
`publication/publication-outbox-consumers.server.ts`. Each is named once here.

| Name                                    | Entry point                                                  | Does                                                                                                                                                                                                        |
| --------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `discover-new-reviews`                  | `sync/discover-new-reviews-job.server.ts`                    | 15-minute sweep: per due connected Property enqueue a sync, or write only a later `next_incremental_at` when a completed reconciliation is inside the window (`domain/discovery-reconciliation.ts`)         |
| `sync-property-reviews`                 | `sync/sync-property-reviews-job.server.ts`                   | Full snapshot, targeted read of one pushed review, or head check (`sync/run-review-provider-snapshot.server.ts`, `sync/run-targeted-google-review-fetch.server.ts`, `sync/run-review-head-check.server.ts`) |
| `refresh-expiring-reviews`              | `sync/refresh-expiring-reviews-job.server.ts`                | Hourly: pull a Property's next discovery look forward when its reviews near expiry and it was last reconciled over a day ago; enqueues no sync itself                                                       |
| `purge-expired-reviews`                 | `content/purge-expired-reviews-job.server.ts`                | Checkpointed source-content lifecycle (`content/run-source-content-lifecycle.server.ts`); defaults to read-only `report`, `shadow` compares provider copies                                                 |
| `expire-review-provider-source`         | `content/review-provider-lifecycle-sweeps-job.server.ts`     | Expire provider source content past its clock                                                                                                                                                               |
| `sweep-review-provider-tombstones`      | `content/review-provider-lifecycle-sweeps-job.server.ts`     | Sweep tombstoned provider subjects                                                                                                                                                                          |
| `publish-reply`                         | `publication/publish-reply-job.server.ts`                    | One guarded provider write for an approved current cycle, after a Google read recorded through the observation writer (`publication/publish-reply-preread.server.ts`)                                       |
| `reconcile-ambiguous-publications`      | `publication/reconcile-ambiguous-publications-job.server.ts` | Single-flight sweep (PostgreSQL session advisory lease) that settles uncertain attempts with provider reads only                                                                                            |
| `review.on-reply-publication-requested` | `publication/publication-outbox-consumers.server.ts`         | Re-admits the exact active cycle to the queue after a request-process interruption                                                                                                                          |
| `review.on-google-account-disconnected` | `publication/publication-outbox-consumers.server.ts`         | Cancels undispatched publication cycles for the disconnected account                                                                                                                                        |
| `review.on-property-archived`           | `publication/publication-outbox-consumers.server.ts`         | Cancels undispatched cycles of an archived Property or an older source epoch; each Reply returns to draft with one `review.reply.publication_cancelled` fact                                                |

Lifecycle recovery
(`content/{collect-lifecycle-recovery-evidence,prepare-lifecycle-recovery-approval,run-lifecycle-recovery-executor}.server.ts`)
is operator-driven and has no schedule. Operator commands (`scripts/ops/`):
`pnpm ops purge reviews-shadow --operator <id>` and `pnpm ops purge reviews`
(`enqueue-purge.ts`), `pnpm ops refresh reviews` (`enqueue-refresh.ts`),
`pnpm ops review-observations prune` (`review-observations.ts`; deletes repeated
`unchanged` observations), `pnpm ops reconcile-publication`
(`reconcile-publication.ts`), `pnpm ops rebuild-projection`
(`rebuild-projection.ts`).

Head checks store a reputation fact only behind `REVIEW_HEAD_CHECKS=persist`
(default dark). The writer rechecks the completed-listing proof and active
snapshot state first; when that fails it defers the fact and logs
`review_head_check_fact_not_recorded`. A delayed head page never replaces
numbers acquired later. Reconciliation-age health judges each Property against
its own window plus two hours (`REVIEW_RECONCILE_WITHIN_HOURS`); configure web
and worker alike.

A persisting head check follows to the next page (at most three) only when a
whole page was new, edited or reply-changed. A compared check that sees Google's
total below the stored live count stamps `review_sync_state.count_drop_seen_at`
and, 15 minutes later, requests a full read; `sync.count-drop-persistent` counts
Properties whose drop outlasted 72 hours of requested reads.

A full read is a provider snapshot run (`review_provider_snapshot_runs` and its
members; store in `sync/review-provider-snapshot*.server.ts`). A review Google
no longer lists keeps a counted hold on its provider mapping and a first-miss
time; removal needs two listings. A completed listing asks for a confirming full
read when a stored Review has a first miss it cannot confirm (the miss is less
than 15 minutes older than the listing's start); the sweep then runs that read
six hours after the listing, as it does for a count drop, instead of a whole
reconciliation window later. A listing that fails leaves the ask to the run that
completes next, and a later listing that misses the same Review again does not
ask twice. Nothing is written for a Property the sweep has never looked at. A
listing whose Google total or average moved mid-scan restarts without a failure
(`sync/snapshot-listing-change.server.ts`) unless the Property's runs keep
changing. The retention sweep (`sync/snapshot-run-retention-repository.server.ts`,
called from `src/shared/jobs/retention-sweep.job.ts`) deletes runs and members
no reader needs: it keeps the active run, the latest completed run of each
source epoch and the latest three runs of each Property.

### Review invariants

1. Period reads use half-open bounds; daily series bucket by the Property's
   calendar day (`properties.timezone`), not the UTC day.
2. A replay creates neither another observation nor another event; an older
   provider version cannot replace the current Review.
3. Serving reads deny provider content at its fetch-based hard expiry.
   Confirmed deletion or expiry removes the current cache and redacts
   provider-controlled values (including `content_expires_at`), keeping stable
   identity and manager history. An erased Review is a tombstone, not a
   readable `Review`.
4. Provider-subject HMAC mappings, not erased Google identifiers, reconnect a
   re-observation. A collision fails closed.
5. Reply text must pass `replyCommentProblem`
   (`src/shared/google-provider-control/reply-comment.ts`); draft save, submit,
   approve, edit-published and retry refuse anything else with `invalid_reply`.
6. A changed grounded Brand Profile invalidates the pending AI operation and
   creates no draft.
7. Every publication cycle atomically commits Reply state and its
   identifier-only intent. Older cycles cannot admit or acknowledge newer work.
   The authorization write compares the Reply's state revision, so a cycle
   authorizes exactly the text its caller read.
8. A provider write acknowledgement is recorded as `pending_observation`; it
   never marks the Reply published and never closes Inbox work.
9. A persisted `sending` attempt is an uncertain outcome. Only exact live truth
   (the `google-reply-v1` digest) confirms it and only a different live reply
   supersedes it; an absent, unreadable or whitespace-different reply decides
   nothing, and the row waits out a propagation grace and a re-read ladder
   before terminal ambiguity. No read outcome permits a second write for that
   attempt. RepKey resends only on positive non-dispatch evidence: no
   `reviews.reply` authorization permit for the attempt after the dispatch
   window (`REPLY_DISPATCH_EVIDENCE_WINDOW_MS`) and no recovery fence since.
   The guarantee is a lock: permit admission holds `FOR SHARE` on the attempt
   row, and the settle re-reads permits under the row lock. A `reviews.reply`
   permit is kept while its attempt may have dispatched, so the retention
   exclusion in the retention sweep must list every such state.
10. A stale observation or event cannot confirm a newer Reply cycle; application
    agreement alone is not closure authority. When a targeted check repeats
    the exact observation that just confirmed its attempt, it returns that
    confirmation without replacing the match or writing a second fact.
    Allocate the read generation when Google answers, before further binding
    or key lookups. Even if the content clock stays the same, advance it
    on the active observation so an older response cannot replace it.
11. Count or average drift during a reputation scan terminally fails the run.
    Zero Reviews is count `0` with average `null`.
12. Verified reputation facts contain no Review id, provider identifier,
    reviewer, rating distribution or text. `listing_complete` says whether a fact
    proves a listing; readers of Google's numbers order by
    `COALESCE(numbers_observed_at, evaluated_at)` so a long run cannot regress
    a fresher head fact.
13. Reply profile and template field rules come from `library/contracts.ts`; no
    other layer restates them.
14. Template edits and enabled-state changes are tenant-and-Property-scoped,
    versioned and attributed; an unchanged value leaves version and attribution
    unchanged.
15. Observing a Review again at the same source epoch and Material Review
    Revision never withdraws an AI-assisted Reply whose binding is current. Only
    an epoch or revision change, or source-content erasure, purges all AI
    drafts; the purge never deletes a Reply that publication evidence references.
16. Unedited AI text leaves RepKey only while its binding is current, or, once a
    worker has claimed it, after its adoption window alone has passed. Restoring
    the same words after removal keeps the original authorship and requires
    a current binding. Only the latest failed attempt for those words can
    extend the window for a retry. Confirmation ends that exception. A
    restored library reply does not consume its selection again.
    Only a change of wording ends adoption. A Reply whose
    AI text was withdrawn is blank, and a blank Reply is only a draft.
17. A guest edit returns every Reply awaiting approval or with a failed
    publication to draft with its text and one `source_changed` fact, and closes
    an attempt of unknown outcome as superseded.
18. Approval, retry and edit can replace a live Google reply only when the
    observation identifies the same internal Reply or the confirmed attempt
    proves the answer carried over unchanged across a guest edit or source
    epoch change. A recorded deletion, erasure or intervening change breaks
    that proof. To restore a removed reply, the manager must confirm the
    removal revision the editor shows. The locked observation must still
    match that removal. A confirmation from before removal cannot restore
    the reply. A matching live reply needs no new write.
    A saved draft or an unchanged revision alone cannot authorize replacement.
    The command checks ownership again under the Review lock. Before claiming
    a send, the worker reads and records the review, then checks the observation
    revision and ownership under lock. A competing live answer ends the cycle
    as `provider_truth` with nothing sent, including for older queued approvals.
    The worker also cancels if a newer read overtakes its pre-publish read
    and disagrees about whether a reply exists or what it says.
    A reply typed between that read and Google's upsert can still be replaced.

### Review verification

Unit tests sit beside the code. PostgreSQL integration tests
(`*.integration.test.ts`, beside the code in its feature) cover immutable
authorization, claim and revocation races, observation confirmation, replay,
erasure and verified snapshots. The Reply workflow has a model-based suite whose
oracle is written by hand (`domain/reply-workflow-oracle.test-fixtures.ts`),
never taken from the production transition tables:
`domain/reply-workflow.property.test.ts` and
`replies/reply-workflow.model.integration.test.ts` (Review invariants 7 to 10),
with `domain/reply-publication-workflow.property.test.ts` checking every cell of
the persisted publication machine.

## Inbox

### Boundaries

- Review visibility is `inbox.read ∧ review.read`; private feedback is
  `inbox.read ∧ feedback.read`. Writes need `inbox.write ∧ review.read` or
  `inbox.write ∧ feedback.handle`. Assignment never grants either permission.
- Review owns exact Google reply truth. Guest owns ratings, feedback text,
  correction and withdrawal. Identity owns manager eligibility (membership, role,
  PropertyAccessGrant).
- Recent Activity is never evidence that an Inbox command committed. History is
  merged from Inbox's append-only tables (`inbox_handling_cycles`,
  `inbox_handling_cycle_transitions`, `inbox_assignment_history`,
  `inbox_escalation_history`, `inbox_priority_history`,
  `inbox_feedback_handling_outcomes`).

### Feature map

The server functions are the `inbox-*.ts` files in `server/`, re-exported by
`server/inbox.ts`; the use cases, stores, read models, lookups, consumers and
projection rebuild live in `inbox/`, and Response Target code in
`response-targets/`. The screens are in `inbox/ui` (the page, queue, filter and
row primitives in `page/`), `replies/ui` and `src/routes/_authenticated/inbox/`;
`src/components/inbox` keeps only the reply actions hook. Its pure types, rules,
events and errors are in `domain/`: `inbox-types.ts`, `inbox-rules.ts`,
`inbox-events.ts`, `inbox-errors.ts`, `inbox-constructors.ts`,
`inbox-priority.ts`, `feedback-handling.ts`, `handling-cycles.ts`,
`handling-history.ts`, `handling-outcome-authority.ts` and `response-target.ts`.

| Feature                              | Server function (file in `server/`)                                                                                                                                       | Use case or store                                                                                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| List, filters, cursors               | `getInboxItemsFn` (`inbox-queries.ts`)                                                                                                                                    | `inbox/get-inbox-items.server.ts`, `inbox/inbox-view-repository.server.ts`                                                                                       |
| Queue and property counts            | `getInboxQueueCountsFn`, `getInboxPropertyCountsFn` (`inbox-queries.ts`)                                                                                                  | `inbox/get-inbox-queue-counts.server.ts`, `inbox/get-inbox-property-counts.server.ts`, `inbox/inbox-queues.contracts.ts`                                         |
| New-item count since last visit      | `getLastVisitCountFn`, `stampLastInboxViewFn` (`inbox-queries.ts`)                                                                                                        | `inbox/get-last-visit-count.server.ts`, `inbox/stamp-last-inbox-view.server.ts`                                                                                  |
| Item detail, notes, Handling History | `getInboxItemDetailFn`, `getInboxNotesFn`, `getInboxItemHistoryFn` (`inbox-item-queries.ts`)                                                                              | `inbox/get-inbox-item-detail.server.ts`, `inbox/get-inbox-notes.server.ts`, `inbox/get-inbox-item-history.server.ts`, `inbox/inbox-history-repository.server.ts` |
| Assignment and notes                 | `assignInboxItemFn`, `bulkAssignInboxItemsFn`, `addInboxNoteFn` (`inbox-item-actions.ts`)                                                                                 | `inbox/assign-inbox-item.server.ts`, `inbox/bulk-assign-inbox-items.server.ts`, `inbox/add-inbox-note.server.ts`                                                 |
| Status, escalation                   | `updateInboxStatusFn`, `bulkUpdateInboxStatusFn`, `escalateInboxItemFn`, `resolveEscalationFn` (`inbox-status.ts`)                                                        | `inbox/update-inbox-status.server.ts`, `inbox/bulk-update-inbox-status.server.ts`, `inbox/escalate-inbox-item.server.ts`, `inbox/resolve-escalation.server.ts`   |
| Manager priority                     | `setInboxItemPriorityFn` (`inbox-priority.ts`)                                                                                                                            | `inbox/set-inbox-item-priority.server.ts`, `inbox/inbox-priority-history.server.ts`                                                                              |
| Private feedback outcome             | `markFeedbackHandledFn`, `correctFeedbackHandlingOutcomeFn` (`inbox-feedback-handling.ts`)                                                                                | `inbox/mark-feedback-handled.server.ts`, `inbox/correct-feedback-handling-outcome.server.ts`, `inbox/feedback-handling-store.server.ts`                          |
| Check a review on Google             | `checkReviewOnGoogleFn` (`inbox-google-check.ts`)                                                                                                                         | `inbox/check-inbox-review-on-google.server.ts` over Review's `CheckReviewOnGoogle` (`sync/check-review-on-google.server.ts`)                                     |
| Response Target policy and analytics | `getResponseTargetPolicySettingsFn`, `setResponseTargetPolicyFn`, `getPrivateFeedbackTargetAnalyticsFn`, `getGoogleReviewTargetAnalyticsFn` (`inbox-response-targets.ts`) | `response-targets/{set-response-target-policy,get-response-targets,policy.store,analytics.store}.server.ts`                                                      |

AI reading of a Review item (`aiInsights`, "Correct topics" correction) is bound to
Review's current source epoch in `src/composition/get-inbox-review-analysis.server.ts`;
Inbox stores nothing of it.

### Inbox jobs and consumers

- **Job:** `release-response-target-reminders`
  (`response-targets/release-reminders.job.server.ts`, use case
  `release-reminders.server.ts`), every five minutes. A Google-review reminder
  is checked against Google first and held while Review shows a live reply that
  answers the cycle; private-feedback slots are never checked; no transaction is
  held across the Google read.
- **Durable consumers** (registered in `build-inbox.ts` through
  `registerOutboxConsumers`, apply-once): `inbox.on-review-created`,
  `inbox.on-review-updated`, `inbox.on-review-source-transitioned`,
  `inbox.on-reply-observed`, `inbox.on-reply-submitted`
  (`inbox/outbox-consumers.server.ts`); `inbox.on-guest-feedback-submitted`,
  `inbox.on-guest-feedback-retracted`
  (`inbox/guest-feedback-outbox-consumers.server.ts`); `inbox.on-member-removed`
  (`inbox/member-offboarding-outbox-consumers.server.ts`);
  `inbox.on-property-archived`
  (`response-targets/property-lifecycle-outbox-consumers.server.ts`).
- **Maintenance:** `rebuildInboxProjection`
  (`inbox/rebuild-inbox-projection.server.ts`, `pnpm ops rebuild-projection`)
  repairs from canonical data and records no facts;
  `pnpm ops inbox exclude-restated-revision-targets <propertyId>`
  (`response-targets/restated-revision-target-exclusion-store.server.ts`) writes
  `inbox_response_target_exclusions`.

### Queues

Each queue is a key in `INBOX_QUEUES` (`inbox/inbox-queues.contracts.ts`) that
`queueToFilters` turns into list predicates; the same predicates count it (ADR
0057).

| Section          | Key                         | Holds                                                                                                                                                                   |
| ---------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reviews          | `reply`                     | open Reviews outside the awaiting and waiting stages, without the older ones                                                                                            |
|                  | `approval`                  | open Reviews with a reply pending approval                                                                                                                              |
|                  | `waiting`                   | open Reviews whose reply is approved or being published                                                                                                                 |
|                  | `older`                     | open Reviews the Older rule holds; when reply stages are on, outside the awaiting and waiting stages; the rail shows the row only when there are some, without a number |
|                  | `replied`                   | every closed Review (archive, never counted)                                                                                                                            |
| Private feedback | `feedback`                  | open private feedback                                                                                                                                                   |
|                  | `handled`                   | every closed private feedback (archive, never counted)                                                                                                                  |
| Shared           | `mine`, `escalated`, `open` | assigned to the viewer at any age, active unresolved escalations, every open item without the older Reviews                                                             |

`src/shared/db/older-reviews.ts` is the one place of the rule for Older: an open Review
in its first Handling Cycle, dated before the day its Property's Inbox starts, that
nobody escalated or set to Urgent. A second cycle that only Google's restatement of the
Review opened (`inbox_response_target_exclusions`) counts as the first. `reply` and `open` leave these Reviews out;
`mine` does not. All open narrowed to dates or to one issue shows every age
(`showsEveryAge`), and a list asked for without a queue never splits. The rule is
read, never stored (ADR 0057, amended 2027-01-02).

`closed` is a valid key the rail no longer lists; the client reads it as
`replied`. Without reply stages (`reply.manage` or `property.publish_reply`
missing) no stage is told apart: `reply` and `older` hold every open Review between
them, and `approval`/`waiting` are refused. The server passes the reply policy's answer as
`replyQueuesEnabled`; a policy that cannot answer (`policy_unavailable`) refuses
the request. The counts carry it as `replyStages`.

A published reply from an earlier handling cycle leaves a reopened Review in
**Needs reply**. Only a new publication moves it to **Waiting for Google**.
The list, counts and browser use the same rule. A draft replacement can appear
alongside the confirmed live reply, including while the draft autosaves.

### Inbox invariants

1. Bare ratings (no feedback comment) create no Inbox Items.
2. A Handling Cycle is an immutable numbered episode anchored to one source
   revision; the Inbox row carries the current episode's facts (cycle number,
   source revision, state revision) and every writer compare-and-swaps on them.
   The current cycle row's RESTRICT foreign key
   (`inbox_handling_cycles_material_revision_fk`) keeps the Material Review
   Revision it is anchored to from being deleted. Human mutations
   compare-and-swap the observed item revision. The head table
   `inbox_handling_cycle_heads` that once mirrored those facts was dropped by
   migration 0160; the Inbox row is their only home.
3. Every human command authorizes its complete unique `(principal, Property)`
   set once inside the write transaction, in stable order. A single-item command
   decides Property scope before it answers the revision.
4. Bulk Close does not exist. Bulk Reopen takes at most 100 distinct item/revision
   pairs, preauthorizes them once, writes in item-id order and commits one
   identifier-only `inbox.inbox_items.bulk_reopen_completed` fact.
5. Offboarding or an eligibility release clears assignments with one grouped
   `inbox.inbox_items.assignments_released` fact per Property (anchor item and
   count of the open items that are not older Reviews), never one entry per item.
6. Generic status commands never close work. Review closure is
   provider/source-authoritative; private feedback closes only through
   `markFeedbackHandled` with exactly one controlled outcome. Corrections append
   a superseding outcome and never rewrite the first.
7. Only an exact-current live Google observation (permit checked under Review's
   observation fence) completes a Review target, dated at Google's reply time
   clamped to `[target start_at, observed time]` and written once.
   `review.reply.observed` is a wake-up hint; acknowledgement and
   `review.reply.published` are not Google truth and cannot change status.
8. A guest edit on a closed Review cycle reopens it (`material_revision_changed`);
   an edit over an open cycle, or new private feedback, is an opening. A source
   epoch carry of unchanged material advances the Inbox row's source revision in
   place and opens nothing.
9. A stale or replayed observation cannot close or reopen work twice. An orphan
   or mismatched compatibility row is repair-visible, never actionable.
10. Response Targets default to 48 elapsed hours and never mix Review and
    feedback in analytics; reminders never auto-escalate. A row in
    `inbox_response_target_exclusions` (`src/shared/db/inbox-response-target-exclusions.ts`)
    leaves a target out of figures and reminders ("Not measured") but never
    blocks its closing.
11. Priority is human-owned: the command store refuses a write whose fact names
    no web actor and re-authorizes it in the transaction. AI levels are read
    live (`aiInsights`), never stored; setting a priority never notifies, opens,
    closes, escalates or changes a target.
12. The projection rebuild never changes an existing item's status. It creates an
    item closed only when, inside Review's exact-current permit, Google shows a
    reply answering the current revision; otherwise it creates it open.
13. List cursors are canonical bounded base64 JSON; malformed values are
    discarded before SQL. Seen watermarks advance monotonically after a
    successful first page.
14. Notes, private feedback, Review or Reply text, contact details, credentials
    and raw network values never enter the Activity projection or a replay fact.

### Inbox verification

Unit tests sit beside domain rules, use cases, consumers, jobs, server contracts
and Handling History; PostgreSQL integration tests cover command atomicity,
authorization and revision races, exact-current Review callbacks, feedback
outcomes, Response Targets and lifecycle. These describe repository wiring, not
hosted activation evidence; deployed scheduler ticks, worker health and
delivery are evidenced separately (see the operations doc above).
