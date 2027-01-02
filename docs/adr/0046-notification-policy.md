---
status: accepted
date: 2026-07-15
---

# 0046 — Notification Policy: Categories, Channels, and Preferences

## Context

Notification preferences, coalescing, delivery timing, and durable routing need
one policy. The old schema mixed event identity with unread-resource identity
and treated missing preferences as approval for both channels.

## Decision

The four categories are `mandatory`, `urgent_operational`,
`workflow_collaboration`, and `recognition`. A daily digest is an optional
cadence, not a fifth category. Mandatory account/security/legal notices are
Organization policy and never create Property preference rows.

| Category               | In-app              | Email                                      |
| ---------------------- | ------------------- | ------------------------------------------ |
| Mandatory              | Required            | Required when the notice requires it       |
| Urgent operational     | Responsible users   | Explicitly responsible; bounded quiet-hour |
| Workflow collaboration | Default on          | Opt-in                                     |
| Recognition            | Private, default on | Opt-in                                     |

Rules:

1. Missing rows resolve through versioned defaults, never “both on.”
2. Coalesce one unread item per `(user, type, resource)` while retaining
   delivery/event evidence; event ID is not the uniqueness key. This is an
   in-app rule: a recipient with in-app off gets a read email-only anchor per
   event, so each event is emailed (amended 2026-09-22, pending product
   confirmation; see the Feed CONTEXT.md). The anchor has no read time,
   because nobody read it (amended 2026-09-28). Only a row whose work still
   waits holds the unread key: a settled row gives it up (amended
   2026-09-28). A mandatory notice coalesces in-app too, but is still emailed
   once per event: the repeat's email is anchored on the unread row and keyed
   on its own event (amended 2026-09-22).
3. Use the user IANA timezone with Organization fallback and test DST. Quiet
   hours and the urgent bypass are the user's too, with an optional
   per-Property override (amended 2026-09-23).
4. A multi-Property user receives one digest in their chosen timezone, judged
   against their one quiet-hours window (amended 2026-09-23).
5. Application idempotency outlives the provider's 24-hour dedupe window.
6. Delivery moves through `pending → accepted →
   delivered|delayed|bounced|complained|failed|suppressed|cancelled`.
7. Optional mail links to preferences; operational mail has no marketing.
8. Payload parsing admits only Property/resource/status metadata and excludes
   Review text, Guest text/media, sensitive scores, and other employees' data.

A daily digest is frozen as a batch with one idempotency key (r.5), and every
retry must send the same content under it; its date label comes from the
batch's local date, not the retry's clock. If the content changes before a
retry, a batch the provider refused outright (a rate or quota limit) on every
attempt is retired and its members are re-sent in a new batch under a new key.
Any other batch may already have been accepted, so it is never re-keyed: its
retry re-sends the exact provider request stored when it was frozen, under the
same key, even when a line was read or settled since. It closes unsent only
when the recipient's authorization, standing, preference, address suppression
or address changed, every member was settled elsewhere (amended
2026-09-28), or its retry horizon has passed (amended 2026-10-13, below). Each
attempt is recorded as started before the provider call, so an attempt whose
worker never reported back counts as possibly accepted, and no later refusal
makes the batch look safe to re-key.

In the queue, `delayed` (r.6) is the pre-send quiet-hours deferral and stays
sendable. A delivery delay the provider reports after acceptance is recorded
only as `provider_state = 'delivery_delayed'`; the row stays `accepted`, so it
is never sent twice. A provider `failed` after acceptance is terminal. A
permanent bounce, a complaint, or a provider `suppressed` stops mail to that
ADDRESS: it is recorded in a durable suppression list keyed by an HMAC of
the normalized address under a dedicated server secret (amended 2026-09-28),
outside queue retention and across Organizations, and checked before every
send. The provider's own list is mirrored: `suppression.added` records an
address, and `suppression.removed` is the only way one leaves. A transient or
undetermined bounce ends only its message. Suppressions made locally (a
disabled preference) never count as the provider refusing the recipient.

Delivery is authorized twice. The audience authorizer admits a recipient
when the notification is inserted, and the queued email keeps that audience
descriptor (identifiers only). Immediately before a Property-scoped send,
urgent or digest, the recipient's standing is rechecked: still an eligible
manager for the Property, and for a responsible-scope, Portal-health or
AccountAdmin audience still responsible or still an AccountAdmin. A row that
fails is suppressed as `recipient_ineligible`. Standing is not freshness:
whether the item that raised the notice has moved on is a separate question,
asked of the context that owns the work (amended 2026-09-28).

Queued email has a maximum age. Rows are queued even while outbound email is
dark for their Organization or Property, because the capability gates the
send, not the insert. A row past its bound is suppressed as `stale` rather
than sent, so admitting a scope, or lifting a stop, never flushes a backlog:
immediate mail keeps a day, daily-digest rows two days, and mandatory
Organization notices a week. The bound counts from when the row became due,
so a quiet-hours deferral never counts against it. Once attempted, an
immediate row, a mandatory notice included, is also retired 23 hours after its
first attempt, which is recorded before the provider call: the provider keeps
an idempotency key for 24 hours, and a retry after that of an attempt it may
have accepted would be a second email. An open digest batch was fresh when it
was frozen, so the age bound does not apply to it, but the retry horizon does:
a batch the provider may have accepted is closed unsent 23 hours after the
first such attempt started (amended 2026-10-13). `cancelled` rows
are terminal and age out with the other terminal states after 90 days.

The unsubscribe guard takes `MailClass = 'mandatory' | 'optional'`; a digest is
always optional. Copy renders from `type` plus the closed payload at read time,
so template corrections reach every channel and historical row.

## Merged from ADR 0011

Notification jobs are single sends (`urgent-email`) or digests on the shared `default` BullMQ queue. They use its concurrency,
rate limiting, retry, and durable outbox authority; no dedicated queue exists.

## Merged from ADR 0022

Every action notification resolves to its Inbox item at creation and stores
`resourceType: 'inbox_item'` / `resourceId: <inboxItemId>`. Review notification
subscribes to `inbox.inbox_item.created`, after the item exists. Reply routing
resolves `reviewId → inboxItemId` through `InboxItemLookupPort`. The only action
URL is `/inbox?itemId=<id>`; a hard-deleted unresolved item is skipped. A grouped
notice is many items, so it opens a queue at that Property instead of one of
them: an assignment the recipient's own (`/inbox?queue=mine&propertyId=<id>`),
a reopen every open item (`/inbox?queue=open&propertyId=<id>`).

## Amended 2026-09-21 — imported Google history does not notify

A Review whose Inbox Item's first Handling Cycle was observed as
`historical_onboarding`, Google history an import brought in (ADR 0055,
`docs/operations/inbox-response-targets.md`), produces no `review.created`
notification. A single import once announced 260 past reviews as new for one
Property; history is not news, and ADR 0058 paces its AI work for the same
reason. Only the history an import takes over is `historical_onboarding`: what
a relink finds from while the Property was disconnected, and a review Google
lists only after the import's history was listed in full, are `legacy_unknown`.
Reviews observed as ongoing (`measured`) or `legacy_unknown` notify as before, a
later material revision still notifies as `review.updated`, and private
feedback is unaffected. The shared fan-out reads the fact through
`InboxItemLookupPort`, and missing-notification repair applies the same
predicate: such an item is never a gap, so the sweep does not re-create its
notification and `notification.missing_for_inbox_item` does not count it.

## Amended 2026-09-22 — repair replays unsettled deliveries

A durable delivery is settled when its materialization receipt is claimed in
the transaction that decides it: a row, preferences that asked for none, or a
recipient who no longer qualifies (obsolete). The missing-notification repair
works from that evidence for every beta route, not from inbox items without a
row: a delivery whose enqueue receipt has no materialization receipt five
minutes on is replayed through its route's own consumer, under the source
fact's event id and delivery marker, and only deliveries the original fan-out
queued that are still unsettled are queued, each under an id of its own; an
identity the consumer derives only now (a moved Google anchor, a recipient who
joined since) is not a repair. A recipient who muted a type is settled,
so the repair never re-announces the review, and
`notification.missing_for_inbox_item` counts only items whose delivery is not
yet decided. The previous sweep minted an event id no outbox row carried, so
its receipts and settlements could never be written.

## Amended 2026-09-22 — goal results are the Recognition category, shown as "Goals"

(Split in two on 2026-10-17: goal results moved to `portal_goals`, shown as
"Portal goals"; see "Portal goals get their own row" below.)

`goal.completed` and `goal.result_revised` are live and classified `recognition`,
but the category had been left out of settings, filters and row mute as
"post-core history". People could not mute the only positive notices in the
product, filter to them, or reach the opt-in email this ADR promises. One
Program over every Portal can close up to 250 results in the same hour. The
category stays `recognition` in the model and is shown as **Goals** ("Goal
results for your properties."). It gets a Property settings row (in-app on by
default, email opt-in), a filter tab and a Mute action on its rows. Goals are
not reclassified as workflow, because muting a goal row would then also mute
assignments and notes. Every category a live notification type uses must now be
configurable, mandatory, or Organization-informational (ADR 0059), and must
have a filter. A test enforces this in both directions.

Goal email is a daily digest only; there is no immediate cadence for it. The
same 250 results closing in one hour would otherwise be up to 250 emails to one
person at once. Settings shows the one cadence without a choice, the preference
constructor refuses an immediate goal email row, and delivery sends a goal row
saved as immediate before this amendment in the daily digest anyway.

## Amended 2026-09-24 — mandatory mail is not held by the beta email allowlist

`notification.send_email` is a controlled capability: an Organization must be
allowlisted before any of its mail leaves. That is right for product mail and
wrong for a mandatory account/security notice, whose whole purpose is to reach
someone about their account — including the last warning before an Organization
is permanently deleted, which for an Organization nobody ever allowlisted was
queued, never sent, and finally retired as stale.

Immediate mail for an Organization-scoped mandatory notice therefore travels
under its own delayed action, `system:notification.email_mandatory`, gated by
its own capability, `notification.send_mandatory_email`, whose fate is core: it
needs no tenant allowlist. It is the same processor under a second job name,
because the execution gate decides a capability per entry point. The digest
run's recovery sweep authorizes its Organization-scoped leg under that action
too, so a stranded mandatory row is re-enqueued in the same scopes.

Nothing else is carved out. The environment stop (`BETA_CAPABILITIES_OFF`) and
tenant suspension still refuse it; so do the Organization's irreversible
lifecycle boundary, the address suppression list, the stale-row bound, the
delivery-scope CHECK the stored row must satisfy, and the send-time recipient
checks. Optional mail is unaffected, and an unsubscribe still never applies to
a mandatory notice. A mandatory notice is emailed once per event either way.

The cost is accepted deliberately: an Organization outside the beta cohort can
now receive account/security mail. A final deletion warning nobody receives is
worse than an extra email.

## Amended 2026-09-24 — a cancelled publication tells the author and the approvers

`review.reply.publication_cancelled` had no notification consumer. A reply that
was approved, whose author was told "It is queued to publish to Google"
(`reply.approved`), silently returned to draft on a Google disconnect, a
Property Archive or a lost publishing authority (`policy`), a guest revising
their review (`source_changed`), or a different reply already live on Google
(`provider_truth`). No badge, no email, no row: the team went on believing the
reply was on its way.

`reply.publication_cancelled` is now a live type, category `urgent_operational`
and deliberately NOT in `URGENT_TYPES` — a cancellation only stops RepKey
sending, so none is worth breaking quiet hours for. Its copy is chosen by the
event's own closed cause, because each cause asks for a different next step:
reconnect Google, nothing to do at this Property, write a reply to the new
review, or look at what is already live. Only a cause that cancels cycles
never dispatched (`disconnect`, `policy`) may say the reply never went out;
`source_changed` and `provider_truth` can stop a cycle Google may already
hold, so they say what RepKey did and ask the reader to check Google (amended
2026-09-28). The notice never says "your": it goes to the reply's author AND
to the people who can approve it again, the same audience
`reply.pending_approval` asks — the Property's responsible managers who may
approve, and the AccountAdmins only when none of them can. The author is
removed before that fallback is considered (amended 2026-09-28).

For the `policy` cause only, an approver who is no longer eligible for the
Property is left out at fan-out: a policy cancellation is exactly what taking
that authority away looks like, and asking someone to re-approve what they can
no longer touch is noise. The other three causes take nobody's authority, so
every approver is kept. The author's own notice carries the `property_operator`
audience, whose delivery check re-tests Property eligibility anyway.

The fact carries `authorId` (identifier only, nullable) from this date. Facts
recorded before it reach the approvers alone. The author is whoever last
submitted the reply, or its creator when no submitter was recorded (amended
2026-09-28).

## Amended 2026-09-24 — a deliberate Google disconnect tells the other admins

Disconnecting the Organization's Google account stops review updates and every
reply to Google, for every Property, and it said so nowhere: only somebody
watching the Integrations page could tell. `integration.google_disconnected` is
now a live type. It goes to every current AccountAdmin except the one who
disconnected — nobody is notified about their own action — and a fact the
recovery reconciler could not attribute excludes nobody rather than everybody.
The fact carries that actor (`userId`, identifier only, nullable) from this
date.

The notice is **Organization-scoped and not mandatory**, the third shape this
policy admits and the second type named in `notifications_mandatory_scope_check`
(migration 0030): category `workflow_collaboration`, no Property, and the
connection as its resource. It is in-app only — an Organization-scoped notice
has no Property preference row that could opt it into email, and the email
queue's own scope CHECK refuses it — which is exactly why it can be scoped
honestly. `integration.reauthorization_required` still anchors itself on an
arbitrary Property because it is urgent_operational and therefore mailed.
With no active Property to anchor it, it falls back to this Organization
shape, in the bell only (amended 2026-09-28).

That needed a new audience kind. `account_admin` is Property-scoped: the
delivery authorizer refuses a Property-less job under it, which is why the
mandatory Purge Pending notice still reaches nobody. `organization_account_admin`
authorizes a Property-less notice against the AccountAdmin role itself. The
Purge Pending audience stays an open product decision and is untouched: which
audience a mandatory final notice should have is a different question from who
hears about a connection.

The copy never names the admin who disconnected. Rule 8 excludes other
employees' data, and the payload carries nothing at all.

## Amended 2026-09-24 — an offboarding release tells whoever owns the gap

Offboarding a member, or reconciling one who no longer qualifies for a
Property, unassigns every Inbox item they held. Each item recorded an
`inbox.inbox_item.unassigned` fact, all of them history, and nobody was told:
the work simply stopped being anyone's while the queue still showed it open.

The release now records one grouped close fact,
`inbox.inbox_items.assignments_released`, in the same transaction as the rows
it describes, counting and anchored on the OPEN items released only; a Property
where only closed items were released gets no group (amended 2026-09-28; the
same holds for older Reviews, amended 2027-01-02). `inbox.assignments_released`
is delivered from it — ONE notice per Property, never one per item, because a
departing manager can leave dozens behind and the news is the gap, not each
item. It goes to the Property's responsible managers (AccountAdmins when none
is eligible), less the departing member, who no longer owns it, and less
whoever released them, who already knows. The row opens the Property's open
queue, as the other grouped Inbox notices open theirs.

Category `urgent_operational`, and not in `URGENT_TYPES`: the items are where
they always were and nothing is on a clock.

The fact groups by Property in the producer — an anchor item and a count, not
one entry per released item. A departing fleet manager's assignments are
unbounded, and the notice is one per Property either way, so listing every
item would put an unbounded array on the bus for nothing.

The fact's closed reason is named `releaseReason`, not `reason`: the outbox
adapter denylists `reason` as content, with one carve-out, and widening that
denylist for an enum is the wrong trade.

## Amended 2026-09-23 — quiet hours are the person's, not the Property's

Quiet hours and the urgent bypass were stored per (Property, category,
channel). A manager with 30 Properties needed about 60 saves to stop 03:00
email, and a window set on only some Properties broke r.4: the quiet
Properties' digest rows were deferred while the rest went out, so one person
got two digests of one day.

They are now one setting per person, stored in `notification_user_settings`
beside the timezone that decides what they mean, with an OPTIONAL per-Property
override in `notification_property_delivery_windows`. The override's row is
the override: a row with no times means "hold nothing back at this Property",
and it replaces the personal window WHOLE, bypass included, because it is one
deliberate answer rather than a patch of three fields.

Delivery reads them like this:

- Immediate mail is scoped to one Property, so it reads that Property's
  override if there is one, else the person's window.
- The daily digest covers every Property at once, so it reads the person's
  window only — asked ONCE per recipient per sweep, before any row is
  considered. Quiet means the whole digest waits to the same minute, so the
  next sweep still finds one digest (r.4).

Whether a category is delivered at all, and at which cadence, stays per
Property: that is what a Property is for. What was missing is inheritance. A
Property added or reassigned after the person configured everything else had
no row and fell through to r.1's versioned defaults — urgent email,
immediately, at 03:00, whatever they had chosen for every other Property.
`notification_category_defaults` held the person's answer per (category,
channel) (it was later replaced by Property-less preference rows and dropped by
migration 0161), and resolution is now: the Property's own row, else that default,
else r.1's versioned defaults. "Apply to all my properties" writes the default
and clears the per-Property rows that would have overridden it.

Mandatory notices stay unconfigurable on every one of these tables, by CHECK.
Migration 0030 lifts a person's per-Property quiet hours into their personal
window only where every row of theirs agrees, and drops the rest rather than
inventing a merged window nobody chose; it seeds the category defaults the same
way.

## Amended 2026-09-23 — the notification locale is an English convention

`notification_user_settings.locale` offered Bulgarian, which translated
nothing: every word in the product is English (docs/BETA.md), and the setting
only moves the day in front of the month. It now offers English (US) and
English (UK), and the settings card is called "Timezone and date format"
rather than "Language and timezone". A row storing a locale no longer offered
is still honoured when a timestamp is formatted; it just cannot be saved again.

## Amended 2026-09-24 — a guest edit of unhandled work is workflow, not urgent

`review.updated` is now `workflow_collaboration`. It was `urgent_operational`,
the only immediate-email-by-default route a guest could trigger, while
`review.created` — a fresh one-star review — was workflow and waited for
somebody to open the bell. A guest correcting a typo therefore outranked the
review it corrected.

The two guest-revision cases are deliberately kept apart, and only the first
moves:

- **An edit that supersedes an OPEN cycle** (`inbox.handling_cycle.opened`
  with `openReason = material_revision_changed`) is `review.updated`. The work
  was already unhandled and already announced; the edit adds no demand the
  open item did not carry, so it now sits in the same category as the arrival
  it amends.
- **An edit that reopens a CLOSED cycle** (`inbox.handling_cycle.reopened`) is
  `inbox.reopened` and stays `urgent_operational`. Somebody had considered
  that item finished, so being told is the point. Until 2026-09-28 the code
  could not produce it; see that amendment.

`review.created` is NOT raised to urgent in exchange. Urgency for an
unanswered review comes from its Inbox Response Target — the reminders at the
halfway point and at the target time — which is where a rating may shorten it
(next amendment). Feed neither stores nor reads a rating class (r.8).

## Amended 2026-09-24 — a rating shortens the target, not the notification

Urgency for an unanswered review comes from its Inbox Response Target. Feed
still neither stores nor reads a rating class for a provider review (r.8), and
`review.created` stays `workflow_collaboration`; what changes is how soon the
target's reminders fall. The Google Review Organization policy may now carry a
shorter duration for the Organization's own low-rated reviews — a star
threshold and a shorter target on the same policy row — so a one-star review
reaches the halfway prompt and the target time sooner than a five-star one,
through the reminder route that already exists.

It is off by default, and off is exactly today's behaviour. Shortening a target
changes which cycles count as late, so no Organization's recorded performance
moves until somebody chooses it. See
`docs/operations/inbox-response-targets.md` and migration
`0030_inbox_low_rating_response_target`.

## Amended 2026-09-24 — notices state the closed facts their events carry

Four routes carried a governed fact and dropped it, so the copy could only
describe the KIND of thing that happened. Each now passes the fact into the
allowlisted payload; each stays a closed enum or a key, never prose, and r.8
is unchanged.

- `inbox.reopened` carries `reopenReason`. The manager's free-text
  explanation beside it stays in Inbox.
- `portal.health_attention` carries the health status and the closed reason.
  It said "may need attention", which is true of every cause; it now says
  whether guests can reach the portal at all and what to do.
- The two Response Target reminders carry `targetDueAt`, the target instant
  from the immutable snapshot the released slot belongs to. It is stored as an
  instant, never a rendered label, because two managers responsible for one
  item need not share a timezone: `renderNotification` takes an optional
  render context carrying the READER's zone, and a surface that cannot know it
  (the frozen snapshot written at insert time) leaves the clause out rather
  than guessing UTC. The product term is **target time**; no notice says
  "due".
- The two Goal notices carry the month as a `YYYY-MM` key on the Property's
  own calendar, the subject kind (Property, Portal Group or Portal) and the
  outcome direction. A correction that leaves a month ineligible reports no
  usable result, which is not a missed target.

  Since 2026-10-11 they may also carry one marker, `goalMarker`: a closed enum
  that says the month's target did not stand for the whole month. Either the
  goal was set after its month began (`set_in_month`): a goal may start in the
  month it is created in, and the metric counts that whole month, so "goal
  met" can be true of a goal set on the 20th, and the notice adds "The goal
  was set during the month." Or the month's target was changed while it ran
  (`target_changed`, raised since 2026-10-12, ADR 0066): the month closed on a
  target of its own, and the notice adds "The target was changed during the
  month." A month that is both carries `target_changed` alone, because the
  changed target is the one it was judged against. A month put back on the
  target it started with stores none of its own and carries no marker for the
  change. The marker is read from Reporting when the notice is raised, as the
  other Goal facts are, so no Goal event changes. It never says when, by whom
  or against what number; the goal's page does. The Recent Activity row of a
  month that closed as met carries the same token.

Copy stays English, produced only by `domain/notification-templates.ts` (r.5),
so only the ZONE crosses into the render context, never a locale.

**Considered and not done: one notification identity per monthly result.** A
`goal.completed` and a later `goal.result_revised` for the same result remain
two rows. Merging them would mean coalescing on `(user, resource)` rather than
r.2's `(user, type, resource)`, and a row's `type` is what gives it its filter
tab, its icon and its Mute action, so a merged row would have to pick one of
two types to be filed under. The ten-identical-rows complaint that motivated
it is answered by the month, subject and direction above. Naming the
individual Portal a result belongs to needs a Portal display-name lookup Feed
does not have; that is the open follow-up.

## Amended 2026-09-24 — a notice stops asking once its work is done

"Approve a reply", "Escalated", "Follow-up reopened", "Response target
passed" and "Choose a responsible manager" stayed unread, in the present
tense, after somebody handled them, and a reply approved at 23:00 still
produced a 07:00 "Approve a reply" email: delivery re-checked the recipient's
standing, never the state of the work. Three rules close that:

1. **Actionable types settle.** The types that ask their reader for work are
   named in `domain/notification-actionable.ts`. A settling fact — a reply
   approved, rejected or published, an escalation resolved, a Handling Cycle
   closed, a responsible manager chosen again — retires every recipient's
   still-waiting row for its (type, resource) and cancels the mail queued
   behind them as `cancelled` / `work_settled`. Mail the provider may already
   hold is left alone. A grouped reopen stands for many items and is filed
   under the first of them, so one closed cycle must not retire it by
   resource; it is settled by row id once none of its items still stands
   (amended 2026-09-28).
2. **Resolved is not read.** Settling stamps `notifications.resolved_at` and
   leaves `status`, because docs/BETA.md says read is not resolved. A settled
   row leaves the unread count and the Unread tab, keeps its place in the
   feed, and shows a "Done" marker. A repeat event on the resource is a new
   request: a new row with its own email, while the settled row keeps its
   marker (amended 2026-09-28). The bell's count therefore means "work still
   waiting for you".
3. **Freshness is checked before the provider effect.** Immediate mail and the
   digest both apply `isStillActionable` to the row they are about to render:
   an actionable notice is mailed only while it is unsettled, unread and
   undismissed (an email-only anchor counts as unread), and while the work
   itself still waits (amended 2026-09-28), and is otherwise retired as
   `work_no_longer_waiting`. A notice that reports an outcome is unaffected —
   that news is owed whether or not the reader saw it in the app first.

Settling routes are part of the executable trigger matrix, under `settles`
rather than `notifications`: they announce nothing, carry no audience, and do
not count as a type's one announcing trigger. A settling route may only retire
an actionable type, or a retractable warning (amended 2026-09-28).

## Amended 2026-09-24 — the responsible scope is asked first, admins are the fallback

Approval requests and escalations went to every AccountAdmin in the
Organization, however many Properties they look after, while the Property's
responsible managers — who hold `reply.manage` and could approve in one click —
were never asked at all. AccountAdmins were told an escalation had been raised
and never that it had been dealt with.

- `reply.pending_approval` goes to the Property's responsible managers who may
  approve, under a new `reply_approver` audience; to the AccountAdmins only
  when none of them can; and never to the submitter, who cannot approve their
  own draft. The submitter is removed before the fallback is considered, so
  "the only approver is the author" still reaches somebody who can decide.
  Responsibility and `reply.manage` are separate authorities: the audience
  check and the pre-send standing check ask both, because either can end alone.
- `inbox.escalated` follows the item's own scope — the Property's responsible
  managers for a review, the Portal's for private feedback — with AccountAdmins
  as the fallback the responsible-recipient resolver already provides. The
  escalating manager is removed before that fallback is considered (amended
  2026-09-28).
- `inbox.escalation_resolved` additionally reaches the AccountAdmins who were
  told it was raised, and only them: the evidence is Feed's own rows for
  (`inbox.escalated`, that item), read whatever their state, that arrived at
  or after the item's current escalation (amended 2026-09-28). An admin who
  was never told is not told now, and one who is no longer an AccountAdmin is
  dropped.

## Amended 2026-09-24 — notes and rework reach the people doing the work

A note reached the assignee and nobody else, so a note written BY the assignee
reached nobody and notes could not be used to ask for help. `review.updated`
and `inbox.reopened` ignored the assignee, so a non-responsible manager
drafting a reply was never told the review had changed. A previous assignee was
never told the item had moved on.

- `inbox_note.added` reaches the assignee, the item's responsible scope and
  everyone who has written a note on it before, minus the actor. Each recipient
  keeps the audience that admitted them — `inbox_assignee`, the responsible
  scope, or the new `inbox_note_author` — so the send rechecks the right thing.
  There are no @mentions: the note text never crosses the Feed seam.
- `review.updated` and `inbox.reopened` (and a grouped reopen) include the
  item's eligible assignee beside its responsible scope, the way a passed
  Response Target already did. The delivery-time cycle check admits them on the
  same rule.
- A manual reassignment tells the previous holder, as the new
  `inbox.unassigned` notice (`workflow_collaboration`, audience
  `property_operator` — they are no longer the assignee but may still act on
  the Property). It never names who holds it now. An eligibility-loss release
  produces no assignment fact and therefore stays silent, and a claim tells
  nobody, because the claimant is both actor and previous holder. A bulk
  reassignment tells each previous holder once per Property (amended
  2026-09-28).

## Amended 2026-09-24 — nobody is asked to fix the gap they just opened

Removing a manager who owned ten Properties sent every AccountAdmin ten urgent
"choose a responsible manager" emails — the removing admin included.

`property.responsibility_became_needed` and `portal.responsibility_became_needed`
now name the actor whose release opened the gap, threaded from the
member-authority seam through both release paths. The fan-out drops that
person, exactly as every other route drops its own actor. A system reconcile
names nobody, so every AccountAdmin is still asked.

The `responsibility_gap` audience already re-checks the gap at delivery: a
manager chosen in between retires the notice, and the settlement route above
retires its in-app row. A failed publication whose author can no longer act on
the Property already falls back to the Property's responsible managers, and to
the AccountAdmins when none is eligible.

Still open (I17): grouping one offboarding's fallout into a single notice per
recipient that names the affected Properties and Portals. That notice belongs
to the Organization, not to any one Property, and invariant 6 of the Feed
CONTEXT admits only the non-mandatory Organization-scoped types it names —
another one needs its own ADR and a CHECK change, plus a grouped upstream fact
that spans the Property and Portal release paths.

## Amended 2026-09-24 — one summary when a Property's review history is imported

The 2026-09-21 amendment above stopped announcing imported Google history
review by review. It left nothing in its place: an import finished and nobody
was told. This amendment replaces those suppressed per-review notices with one
summary per Property, `property.review_import_finished`, category
`workflow_collaboration`. An import that finished is work to pick up, not an
emergency: it respects quiet hours and never bypasses them, including when it
failed.

**Where the numbers come from.** The Property import itself cannot produce
them. `gbp_import_sagas` carries no review counts; the import only _enqueues_ a
review sync into the Review context, which runs later. The counts exist at the
end of that sync, so the durable fact is written there —
`review.property_history_import.finished`, emitted by the transaction that
makes a snapshot run terminal (`failLockedRun`, and the completion branch of
`applyDeletionBatch`). It carries identifiers, the unique reviews the run had
listed, and, on failure, a closed reason.

It is a new fact, not an extension of
`review.google_reputation_snapshot.verified`: that one fires on every completed
run including ordinary polls, has no failure counterpart at all, and its
`reviewCount` is the provider aggregate rather than what a run observed.

**Which run ends the import** is decided from state that already exists, with no
new column: the run's epoch has a history cutoff, no earlier epoch of the
Property has one (so this is the first import, not a relink's), and no completed
run has listed that history yet — the verified reputation fact each completed
run writes is that proof, and it is read before this run writes its own. So the
import announces itself exactly once and every later poll that completes says
nothing. A failure additionally requires the run to be carrying the import: an
ordinary poll failing on an imported Property is not the import failing.

**A failure RepKey retries by itself reaches nobody.** The snapshot run's
twenty failure codes collapse to four reasons a reader can act on —
`google_authorization`, `property_source_changed`, `location_too_large`, and
`temporary` for everything the discovery ladder retries on its own. Only the
first three notify. Notifying on every transient provider blip would be the
flood this amendment exists to replace, in a different costume.

**The unanswered count is measured when the notice is built, not when the
import ended.** An Inbox item is projected asynchronously from `review.created`,
so at the instant the snapshot run becomes terminal the items the notice is
about may not exist yet; a count taken there would say "0 still need a reply"
about 260 that do. Reading it at fan-out time does not close that race on its
own — the projections, and the reply observations that close items, can still
be in flight when the finished fact is consumed — so the summary first waits
for them (amended 2026-09-28): see that amendment. Feed reads the count
through `InboxItemLookupPort` and the copy is present-tense to match. It counts
open Handling Cycle heads rather than measured Response Targets, because
performance eligibility decides what the analytics measure and imported
history is exactly what that excludes. Older Reviews are left out (amended
2027-01-02). The count remains a best-effort detail:
a read that fails, or a wait that runs out, costs the sentence its second
number, never the notice.

**Recipients**, in order: whoever asked for the import
(`gbp_import_requests.initiated_by`, answered by the Integration context's
public API) while they are still eligible for the Property (amended
2026-09-28), then the Property's responsible managers, then the AccountAdmins.
Each carries the audience that re-decides it at delivery, so somebody who has
since lost the Property hears nothing. The initiator is a normal `null`: those
request rows are purged 30 days after the import becomes terminal.

The notice opens the Inbox at that Property's open queue, because that is the
work it is about.

## Amended 2026-09-28 — a notice follows its work and the person waiting on it

A second review of notifications found the rules above sound but leaky at the
edges: a request raised again after its first notice was settled reached
nobody by email; a notice written seconds after its work was done still asked
for it, urgent email included; several notices that ask for work never
settled; and some outcomes went to people who had moved on while the person
waiting heard nothing. What changed:

**A settled row leaves the coalescing slot.** r.2 coalesces into the one row
still asking its reader for something, so `notifications_unread_resource_unique`
(migration 0036), the coalescing lookup and the upsert now cover rows that are
unread AND unsettled. A repeat on a settled resource is a new request: a new
row with its own `${id}:email` and its own email. The settled row keeps its
"Done" marker. Reviving the settled row and mailing it under an event key was
rejected: it needed a wider email-queue unique index, and the racing-upsert
path could not tell that a revival had happened.

**An email-only anchor has no read time.** It is stored `status = 'read'` with
`read_at` NULL, because nobody read it; `isEmailOnlyAnchor` is exactly that
shape, and `isStillActionable` treats it as unread. Settlement stamps anchors
too, so their queued email is cancelled once the work is done. Anchors stored
before this date keep `read_at = created_at`, so an actionable email still
queued behind one is retired one last time; that is transient and has no data
migration.

**A fourth settlement rule: the work is asked, not only the row.** The
2026-09-24 rules above settle the rows that exist when the settling fact is
handled, and the insert job runs later on the shared default queue, so a
notice could be written after the fact that settles it. Freshness is now
asked, per type, of the context that owns the work — Inbox for escalations
and Handling Cycles, Review for replies (through `ReplyWorkStateLookupPort`),
Portal for Health, Property and Portal for responsibility, Identity for the
Organization lifecycle — at three moments:

- before a notice is written: finished work settles the delivery as obsolete,
  with no row and no email;
- before its immediate email or digest line leaves: finished work retires it
  as `work_no_longer_waiting`;
- before a settling fact retires a type: only types whose work is done now
  are retired, so a resubmitted approval, a re-escalation or an item open
  again keeps its notice.

A type whose owner cannot answer is neither held back nor retired. Two gaps
are known: Integration exposes no connection status to Feed, so a reconnect
notice written after its reconnect was settled would stand (unlikely, since a
reconnect is an OAuth ceremony); and a notice written after
`property.archived` was handled is not gated at insert, though its email is
still held by the active-Property checks.

**More notices settle.** The actionable list now also holds `review.created`,
`review.updated`, `feedback.created`, `integration.reauthorization_required`
and `portal.health_attention`. The settling facts are:

- `inbox.handling_cycle.closed`, for any close reason — replied, handled
  privately, withdrawn by the guest — settles the item's arrival, revision,
  reopen and Response Target notices. An arrival is therefore no longer
  mailed or put in a digest once its reader has read it in-app, and one whose
  item is already closed when its notice would be written is not written.
  The same fact settles a grouped reopen by row id once none of its cycles is
  still its item's open head, read back from the bulk-reopen fact; the grouped
  email is recounted at send, and retired when nothing is left. A grouped row
  that coalesced a second bulk reopen is not settled in-app; outbox retention
  (30 days) bounds that.
- A Google reconnect settles "Reconnect Google". So does a deliberate
  disconnect: the connection was removed on purpose, and asking every admin
  to restore it would contradict the admin who removed it.
- Portal Health moving into an interval that needs nobody settles its notice;
  a move to a different actionable reason keeps it waiting.
- `review.reply.publication_cancelled` settles `reply.publish_failed`: the
  reply is back in draft and there is nothing left to retry. The failure is
  also mailed only while the reply is still `publish_failed`.
- `property.archived` settles, by Property rather than by resource, every
  notice still asking for work there and cancels its mail. The Google
  reconnect request is left: the connection is the Organization's. A Restore
  unsettles nothing.
- `account.organization_purge_pending` is defined and still rendered, but no
  fact triggers or settles it: the Organization lifecycle fact is gone, so
  notices already stored still read and no new one is queued.
- A report reaching the outcome it last reached (accepted, reproducing,
  accepted) is not announced again.

A close handled while its item is already open again leaves the item's
notices waiting on purpose: the item still needs work.

**A guest edit of an answered review reopens it.** The 2026-09-24 amendment
promised `inbox.reopened` for an edit on a CLOSED cycle, but Inbox emitted
every material revision as an opening, and Review read the old owner reply,
still live under the edited review, as a new reply answering it, so the new
cycle closed at once and the notice was dropped. The owner decided that a
reply written for revision N does not answer revision N+1:

- Review: a live reply whose text equals the previous head's, recorded in the
  same source epoch at an earlier revision, is carried over, not added. It
  resolves `unchanged` and raises no `review.reply.observed`. A changed reply,
  one first seen at the new revision, or a RepKey reply confirmed for it still
  answers the edit.
- Inbox: a material revision landing on a closed Review cycle is a `reopened`
  transition with reason `material_revision_changed`; on an open cycle it
  stays an opening.
- Feed delivers it as `inbox.reopened`, urgent, to the cycle's responsible
  recipients: "The guest changed their review after it was handled." The
  reply to the edit closes the cycle and settles the notice.

A source-epoch carry (Archive/Restore, a Google relink, a reconnect) is not an
edit. `review.updated` now reaches the Inbox after one: the carry moves the
head in place, and a real guest edit after it opens a cycle and is announced
like any other.

**Reply outcomes go to whoever submitted the reply.** Approved, rejected,
published, publish failed and publication cancelled are addressed to the
fact's `authorId`, which is now the reply's author as `domain/reply-author.ts`
defines it: whoever last submitted it (`replies.submitted_by`, migration 0037),
else its creator for replies submitted before that was recorded. The creator
who handed the item on is no longer told. "Nobody is told about their own
action" now compares the decider with the submitter. An edit-and-republish
keeps the submitter, so its publication outcome still reaches them.

**Who else is told.**

- A cancelled publication: see the corrected 2026-09-24 amendment. On a
  Property that is no longer active it tells nobody, the author included:
  nothing there can be approved or published. The admin who deliberately
  disconnected Google is still told about their own disconnect, because the
  fact names no actor.
- A Google disconnect cancels only publication cycles never dispatched
  (`requested`, `authorized`), the rule a Property Archive already used. A
  `sending` or `pending_observation` cycle may already be live; the publish
  worker and the reconciliation sweep settle it, ending in the
  `reply.publish_failed` "unconfirmed" notice when no read can prove it.
- An escalation: the escalating manager is removed before the AccountAdmin
  fallback, so a scope that names only them reaches the other AccountAdmins
  (audience `account_admin`); an empty scope keeps its `responsible_scope`
  recovery, and an escalation that reaches nobody logs a warning. Its
  resolution's handling tier follows the scope the escalation went to — the
  Portal's managers for private feedback, no manager for feedback with no
  known Portal — and the admins "who were told" are those with an
  `inbox.escalated` row whose latest arrival,
  `COALESCE(coalesced_latest_at, created_at)`, is at or after the item's
  current `escalated_at`.
- A bulk reassignment, a take-over included, tells each previous holder once
  per Property with the new grouped type `inbox.bulk_unassigned`
  (`workflow_collaboration`, audience `property_operator`, opens the
  Property's open queue, never names the new holder). A per-item
  `inbox.unassigned` could not be used: the trigger matrix admits one
  announcing trigger per type, and a bulk command notifies once per recipient
  per Property. A bulk release stays silent, as a single one does.
- A grouped assignment notice stands for the items still assigned to its
  recipient and states their count at delivery, as a grouped reopen does.
- `integration.reauthorization_required` with no active Property to anchor it
  goes to the AccountAdmins' bell at Organization scope (audience
  `organization_account_admin`, resource `integration`, no email); migration
  0035 adds that fifth branch to `notifications_mandatory_scope_check`. With
  an anchor nothing changes: that one Property's urgent_operational row still
  decides its email and quiet hours. Its email, and that of any type
  delivered through a Property it never names, links to the preferences page
  without `List-Unsubscribe-Post`: no one-click unsubscribe, and no unsubscribe
  scope recorded, alone or as a digest line.
- The admin who clears a Property's responsible managers is the actor of the
  gap that opens and is not asked to fill it; a queued gap email is sent only
  while its recipient is still an AccountAdmin.
- A member who leaves still gets the mandatory access notice, as a
  confirmation: "You left the organization". It is the one notice about the
  reader's own action. `identity.member.removed` carries an optional
  `removedBy` (additive at version 1), and Feed's payload keeps only a
  `leftOrganization` flag, never the actor (r.8).

**The import summary waits for the Inbox.** Reading the unanswered count at
fan-out did not avoid the race the 2026-09-24 amendment describes. The summary
now asks whether any `review.created`, `review.updated` or
`review.reply.observed` recorded for the Property before the finished fact
still lacks its Inbox receipt, and while one does it throws, so the dispatch
retries (about 30 seconds, doubling). Large imports therefore log retrying
consumer errors; that is expected. After 15 minutes
(`REVIEW_IMPORT_SUMMARY_SETTLE_HORIZON_MS`) it sends the notice without the
unanswered number rather than a wrong one. The summary, and a
report outcome, no longer says "This happened N times" after coalescing; each
states how it ended.

**`goal.result_revised` is keyed by event.** Its jobs were keyed by head
revision, so a later correction shared the first one's job and its own
delivery was left for the repair sweep to replay, minutes later. Keyed by
event id like every other durable route, each correction owns its job, and
late corrections that agree with the head coalesce into the reader's one
unread row (r.2).

**Reading and clearing act on what the reader sees.** "Mark all read" and
"Clear all" touch only rows the reader's feed shows: Properties they can
still reach (`notification.read`), plus Organization notices, less
categories they switched off in-app. Hidden rows stay untouched and come
back unread if access returns. The in-app list hides a Property notice whose
in-app preference resolves off — the Property's row, else the person's
category default, else the versioned default — and never hides a mandatory,
urgent_operational or Organization notice. In the browser, "unread" means
still waiting: a settled row counts in no badge and sits under "Earlier".

**Digests and quiet hours.** A frozen digest the provider may already hold is
re-sent exactly as frozen (the stored request, migration 0038; see the
corrected digest paragraph above): one stale line surprises less than losing
the day's digest. It waits out quiet hours without touching its members, but
never past its retry horizon (amended 2026-10-13). A
quiet-hours hold on an immediate email schedules its own release for the
minute the window ends; the hourly sweep is only the fallback.

**The suppression list has its own key.** Refused addresses are keyed with
`NOTIFICATION_EMAIL_SUPPRESSION_KEY` when it is set. `BETTER_AUTH_SECRET`, the
old key, is honoured as retired, and an entry moves to the new key the first
time it matches. Until the new key is set, rotating `BETTER_AUTH_SECRET`
after an account incident empties the list; after that it does not. Rotating
the dedicated key always does.

## Amended 2026-09-30 — arrivals are opt-in, and an assignment is work

The owner reviewed the notification surfaces (docs/design/notifications) and
decided two policy changes (D3, D4).

**Arrivals get their own category, off by default (D4).** A new review
(`review.created`), a guest's edit of unhandled work (`review.updated`) and
private feedback rated 4 or 5 stars now belong to `arrivals` — "New reviews
and feedback" — which is off on both channels until the person turns it on.
The Inbox is where arrivals are worked, and announcing each one buried the
notices that ask for a decision. This is the one deliberate exception to "every
category is on in-app": a category off on both channels persists nothing, which
is the intent here, and the test that guards the rule names the two types.

Private feedback rated 1–3, or not rated, stays `urgent_operational` — always in
the app, emailed by default — because it is a guest concern. Only the locally
collected Portal rating decides that (r.8 admits it). A provider review is
classified by type alone: Feed still neither stores nor reads a rating class for
one (amended 2026-09-24). A low-rated Google review reaches people through its
Response Target reminders, which a low-rating target can make sooner.

Existing email choices carry over: every person's Workflow email switch — per
Property and as their default, on or off — is copied to `arrivals` by migration
`0041_notification_arrivals_email_carryover`, so nobody gains or loses review
email without deciding to. In-app is not carried over.

**An assignment waits on its reader (D3).** `inbox.assigned` and
`inbox.bulk_assigned` join the actionable types. "Assigned to you" settles when
its Handling Cycle closes, when its Property is archived, or — for the previous
holder only — when the item moves to somebody else (`SUPERSEDED_FOR_READER`: an
`inbox.unassigned` retires that reader's `inbox.assigned`). An assignment shown
in the app also takes over its reader's own arrival notice about the item, so
one piece of work is one row. A grouped assignment waits until it is opened or
its Property archived; settling it item by item is a follow-up.

## Amended 2026-09-30 — timezone and date format are set on Profile

The "Timezone and date format" card moved from the notification settings page
to Profile (docs/design/notifications, D6). They are the person's clock, not a
Property's: quiet hours, the daily digest and every time a notification shows
go by them, and between the Property picker and quiet hours they read as one
Property's. Nothing about storage changed: the row is still per Organization
membership (r.3), so the card names the Organization it sets them for, and the
quiet-hours card names the clock it runs on and links to Profile.

## Amended 2026-09-30 — a low rating reaches people by their own threshold

With new reviews off in the bell by default (D4), a new one-star Google review
sent nothing until its Response Target's halfway reminder — unless someone
escalated it. The owner asked for low reviews to notify, with a setting for
how low, per channel.

**Low ratings is a category** (`low_ratings`). Each channel is on or off, and
on for ratings **at or below a threshold the person chooses**: 1★ only, or 2,
3 or 4★ or lower. Unless they choose, it is **3★ or lower in the app and 2★ or
lower by email**, emailed immediately. Like every other category it is set
per Property and as the person's default, and a Property's own setting is
kept when the default changes (D7). The bell's Mute turns it off in the app
at that Property.

It covers a new review (`review.created`), a guest's edit of unhandled work
(`review.updated`, so an edit down to one star notifies), and private feedback
with a rating. The decision is made **for each reader when the notice is
written**: at or below their threshold on a channel, the notice is a Low
ratings one there; on a channel it is not low enough for, the reader's New
reviews and feedback answer still applies (off by default). Above both, the
notice is an arrival. Private feedback **without a rating** stays Action
needed: a guest concern. Priority stays normal — no toast, no quiet-hours
bypass — and an assignment still takes over only an arrival (#645).

**Rule 8 is narrowed, for reading only.** Feed may read a provider review's
**current rating at the moment a notice is written**, through Review's
eligible read (`getEligibleRatingById`), to decide that routing. Past
Google's cache window the read answers nothing, and the review is routed as an
arrival. Feed stores **only the outcome** — the `low_ratings` category and
the payload's `lowRating` flag — never the rating: job data, notification
rows, emails and logs carry no star count, and a Low ratings notice about a
Google review says "Low-rated review", with the stars shown in the Inbox when
it is opened. This is the pattern the Inbox's low-rating Response Target
already follows (a threshold-derived decision is kept, the rating is not), and
it leaves ADR 0031's cache lifecycle untouched: a read does not extend the
clock, and nothing is copied. Private feedback's rating is RepKey's own, still
carried in the payload and shown. The statements above that Feed "neither
stores nor reads a rating class" and that "a provider review is classified by
type alone" are superseded as to reading; storing stays forbidden.

**Nobody's email changes without deciding to.** Rated private feedback used to
be Action needed (1–3★). Migration `0042_notification_low_ratings` copies each
person's Action needed EMAIL choice — per Property and as their default, on or
off — to Low ratings at 3★ or lower, so their feedback email continues as it
was; everyone else gets the 2★ default. In-app needs no carry-over: Action
needed could not be turned off there, and 3★ or lower is what it covered.

## Amended 2026-10-01 — two account notices, and account notices that name the Organization

Identity's access facts raise two more mandatory notices. They join the other
account types: Organization-scoped, no Property, pointing at the Organization,
and they cannot be muted. No migration: `notifications_mandatory_scope_check` already
admits that shape for every mandatory type.

- **A member's Property access changed.**
  `account.organization_property_access_changed` comes from
  `identity.member.property_access_changed` (an AccountAdmin granted or revoked
  a PropertyManager's Properties). It tells that member, the fact's
  `memberUserId` and never the AccountAdmin who acted, under the
  `affected_organization_user` audience, and opens Properties.
- **An invitation was accepted.** `account.invitation_accepted` is the second
  durable consumer of `identity.invitation.accepted`, in a receipt of its own.
  It tells the inviter the fact names (`inviterId`, additive at version 1)
  under the `account_admin` audience, which is decided by the role alone and so
  needs no Property, and opens Members. Its job id is
  `<eventId>-inviter-<inviterId>`. A fact recorded before it named its inviter
  gets an `obsolete` receipt and notifies nobody. An inviter who is not an
  AccountAdmin of the Organization at delivery is refused there: a former
  AccountAdmin, a platform operator who invited through the console, or a
  PropertyManager who invited before PropertyManagers lost invitations (ADR
  0033's 2026-10-01 amendment).
- **No notice names another person (r.8).** The access notice says "Your
  property access at {organization} changed", the invitation notice "Someone
  you invited joined {organization}". Neither counts Properties or people:
  repeats of a type merge into one unread row, which says only that it
  happened again.
- **Every account notice names the Organization**, from the payload's
  `organizationName`, and the role-change notice names the role the member now
  holds (`memberRole`, a closed enum: `account_admin` or `property_manager`).
  Rows written before this render their earlier sentences from the payload
  they have.

Each invitation an AccountAdmin sent therefore sends them a mandatory notice
when it is accepted, by email too. An in-app-only exception would need a migration and an ADR, as
ADR 0059 did.

## Amended 2026-10-12 — a withdrawn AI draft tells the people waiting on it

The AI draft purge (`src/shared/db/ai/ai-draft-purge.ts`) withdraws an
unedited AI-assisted reply when it can no longer be published: something it
was generated from changed (the review, the Property, the AI Authorization,
the processing profile or an AI execution control), or its time ran out. An
unedited AI draft is publishable for ten minutes after the suggestion was
issued; once that has passed, the next sync that sees the review withdraws it.
The purge used to work silently. A reply awaiting approval disappeared and its
approval request stayed in the bell, pointing at an item with no reply.

`review.reply.publication_cancelled` gains a fifth closed cause,
`ai_draft_withdrawn`, recorded by the purge for each reply that was awaiting
approval, or confirmed and not yet dispatched. It goes to the same audience as
the other causes: the author, and the people who can approve. Its copy differs
in the one way that matters. Every other cause leaves a draft to approve again;
this one leaves none, because the purge removes the AI-derived text. So the
notice is titled "AI draft removed", says nothing was posted to Google, and
asks for a new reply. The fact does not record why the purge ran, so the body
states the rule every reason falls under and asserts none of them: an AI draft
nobody edited can only be published within minutes of being written, and only
while the review, the property and its AI settings stay the same. Copy that
named only the changes would be false for a draft whose time simply ran out.
The purge withdraws a reply only while no attempt of its current request is
out (never claimed by the worker, or requeued after an attempt that posted
nothing), so the notice may say so.

The same fact now also settles `reply.pending_approval`: the reply the request
asked about is gone. The other four causes cancel a reply somebody already
approved, so they meet no open request; if one is handled late, after the reply
was submitted again, the work-state check keeps the new request because the
reply is awaiting approval again (`notify/settle.server.ts`).

A plain AI draft nobody was asked about is removed without a fact or a notice.
A dispatched AI-assisted reply that a guest edit returns to draft is emptied
too, under the `source_changed` notice that cancellation already sends.

## Amended 2026-10-13 — the publish worker's claim records the same cause

The purge is not the only place an unedited AI reply stops being publishable.
The publish worker's claim is the last gate before a request leaves RepKey, and
it refuses AI text whose binding is stale: text no worker claimed while it was
current, and text whose inputs changed since, claimed before or not. A refused
claim used to leave the cycle open until the reconciliation sweep reported the
reply as not published, twenty minutes later. It now ends the cycle at once.

`policy`, the cause of the claim's other refusals, was the nearest existing
one, and its notice would have said "This property can no longer publish to
Google… The draft is saved." Neither half would be true: the Property can
publish, and the next sync's purge would empty the saved draft without telling
anyone. So the claim withdraws the reply exactly as the purge would (cycle
cancelled, AI text removed, authorization and attempts kept) and records
`ai_draft_withdrawn`. The copy needs no change: nothing was posted for the
cycle the claim refused, and a retry is only ever authorized for a reply whose
last attempt is settled as not on Google. The audience is the cause's own: the
author and everyone who can approve.

## Amended 2026-10-21 — the publish worker reads Google first, so `provider_truth` can stop a cycle before it is sent

`reviews.reply` is an upsert: it creates the owner reply or replaces the one
there, with no precondition. About 97% of replies on the beta are written on
Google itself, and RepKey learned of them only at the next sync, which is about
to run much less often. A manager who approved a RepKey reply for a review
someone had already answered on Google silently replaced that answer.

The worker now reads the review (`reviews.get`) and records it through the
writer sync and push use before it claims a fresh publication. A reply RepKey
had not seen moves the observation head, and the existing head fence ends the
cycle with the existing cause. Nothing new is added to the notice:

- A cycle that has not sent is cancelled by the observation store, in the
  transaction that records the read: `provider_truth`, the attempt (if any)
  `superseded`. A requeued cycle (tried once and back to `authorized`) is left
  by the store, refused by the claim and cancelled by the job with the same
  cause; before this it waited for the sweep to call it "not sent" about twenty
  minutes later.
- Google showing a reply whose text it did not return (a translation-only
  envelope) is read as a reply being there, and ends the cycle the same way.
  Nothing can be recorded for it, and the write would replace it.
- The sentence "A different reply is live on Google, so this one is not" is now
  literally true: the cycle is stopped before anything was posted. It is still
  loose for two cases the head cannot tell apart from a new reply: the reply
  was deleted on Google since RepKey last saw it (the head turns `absent`), and
  someone typed the same words. Both cancel, and the notice still asks the
  reader to open the reply and check. A distinct cause for either would be an
  event-schema, template and ADR change with no SQL; it is not made.
- Google no longer having the review ends the cycle as `publish_failed`
  (`refused`), like a 404 on the write. A read that fails is retried like a
  failed write, consumes no claim, and on the last execution ends the cycle as
  `not_sent`; a connection that waits for a reconnect keeps the
  `google_reauthorization_required` cause the write path gives it.

The read is an observation of the Review, with what that carries: a guest edit
it finds cancels open cycles (`source_changed`), and it runs the AI draft
purge's `expiry` scope. An unedited AI reply that is past its ten-minute window
and waiting for a worker is therefore withdrawn at the read (`ai_draft_withdrawn`)
even when its text was claimed before, which the claim alone would have excused
(Review CONTEXT, Model). It is a narrowing, never a widening.

**Residual race.** A reply typed on Google between the read and the write is
still replaced; the window is now about a second and Google's upsert offers no
precondition. A reply Google holds back for moderation is not parsed (the
adapter reads a reply as comment and update time), so the read does not see it.

**Quota.** One publish now makes two Google calls. Reply writes moved to their
own lane, `google-reviews-write-v1` (30 a minute per credential, project and
endpoint, 4 in flight, the review lane's size then), so a sync scan cannot starve a
reply (incident of 2026-08-23); the read stays on `google-reviews-v1`.

_Note 2026-12-07 (reply pre-read lane)._ The read before the claim moved to its
own lane, `google-reviews-priority-v1`, with the read-back of an uncertain
publish, the publication check, the manual "Check on Google" and the push fetch.
It has the write lane's size (30 a minute per credential, project and endpoint,
4 in flight), so a burst of 25 approvals still fits its 25 reads and an import
or scan on `google-reviews-v1` can no longer delay a publish. The lane is an
optional `lane: 'priority'` on the `reviews.get` and `reviews.list`
descriptors: no new route, no catalogue version and no migration. A permit
stores the policy it was issued under, and admission accepts only a closed list
per route (`googleRouteQuotaPolicyIds`, `route-catalogue.ts`). The callers are
named in `src/shared/architecture/review-priority-lane-callers.test.ts`.

_Note 2026-12-07 (project-wide limits and the bulk raise)._ Each of the three
Reviews lanes now also has a project bucket (`project-minute`), spent with the
connection's bucket in one all-or-nothing step, as the notification policies
have. All sizes come from one constant, `GOOGLE_REVIEWS_PROJECT_QUOTA_PER_MINUTE`
(Q = 600): the project's "Requests per minute" quota in Google Cloud as read on
2026-12-07, the lower of the two per-minute rows that may apply ("V4 General
Requests per minute" is 3,000; Google does not say which row reviews.list, get
or updateReply counts against, so reads and writes are assumed to share Q).

A project bucket refills at its share of Q a minute (bulk 0.55, priority 0.09,
writes 0.05) and holds a burst of ten seconds of that refill, never less than
one connection's own burst. The bound that matters is the worst rolling minute,
a full burst and then a minute of refill, summed over the three lanes: it is
kept at or under 0.9 Q (534 at Q = 600; `quota-policy-coverage.test.ts` sums
it). A burst of a whole minute would admit twice a lane's share in one rolling
minute and let the lanes together pass Q. The tenth left over is margin for a
quota row that counts more than we assume; retries are not margin, they go
through the same buckets.

The bulk per-connection rate rose from 30 to `min(60, Q/8)` = 60 a minute: four
connections importing at once then use at most half of Q, and once the imports
are under way at least 0.15 Q of the bulk refill stays free for every other
organisation's scans and head checks, which do not retry a refusal. In the first
minute or two after several imports start together a few head checks may be
refused (they wait for their next look): each new connection's full 60-token
burst can drain the 60-token project burst before the refill catches up. The
fairness test runs several start staggers and head-check offsets; the refusals
all fell in the first three minutes (at most 9 of 60 head checks in a run (the test allows 10), all by
`project-minute`) and none fell after. A larger project burst would not remove
them without breaking the 0.9 Q worst-minute rule. Four at once is the sizing
assumption; the import queue does not enforce it, and more importers leave the
bulk bucket empty (shown by `quota-fairness.integration.test.ts`). A fresh import's newest 100 pages fit
in two minutes (3 x 60). The priority and write lanes keep 30 a minute per
connection. A refusal names its bucket (`refusedBucket`, and `refusalsByBucket`
in the per-minute summary), so a project refusal is told from a connection's
own pacing. No migration and no catalogue version change.

The buckets live in each environment's own Redis, so Q is the whole project's
budget only while the beta is the only environment calling Google with this
OAuth client.

There is no daily bucket. Google also lists 250,000 requests a day and 10,000
update requests a day for the project, and does not say whether review reads
count against the first. A property with 750 reviews costs, per day, 30 calls
for each full reconcile (2 listings x 15 pages) plus one call for each head check
(`discovery-backoff.ts`, `discovery-reconciliation.ts`; a look is full when the
next look would pass the six-hour window, so a warm property is reconciled every
5 hours and a hot one every 5 hours 45 minutes): about 120 cold (4 full, no head
checks), 163 warm (4.8 full, 19 head checks) and 218 hot (4.2 full, 92 head
checks). So 250,000 a day would bind at about 1,150 hot properties (1,500 warm,
2,100 cold) if review reads count. The levers, in order: skip the confirmation listing when the
main scan found no deletion candidates, and lengthen the reconcile window.
Operators read this in `docs/operations/runbooks.md` §3.

## Amended 2026-10-13 — a guest edit also returns a reply that was put forward to draft

`source_changed` used to be recorded only for a reply whose open publication a
guest edit stopped. A reply a manager had written and that was still awaiting
approval stayed where it was, and so did one whose publication had failed.
Confirm & Publish, or Try publishing again, then published text written for
the review as it stood before the edit. Review now returns both to draft in
the transaction that records the edit (Review CONTEXT, Model) and records the
same fact for each. The fact and its audience are unchanged: the author, and
the people who can approve. Two things follow for Feed.

The copy no longer says "approved". It read "RepKey stopped publishing the
approved text", which is false of a reply nobody had approved yet. It now
reads "RepKey stopped the reply that was written before the change", which is
true of all three: a publication in flight, a reply awaiting approval and a
failed one. It still says nothing about delivery, because the first of the
three may already be on Google, and so may a failed one whose outcome RepKey
never learned: a guest edit returns that reply to draft too (its attempt can
no longer be confirmed for the edited review), and the notice sends its reader
to check what Google shows.

The fact now meets open requests. It retires the approval request of the reply
it returned to draft, and the "Reply not published" or "Reply not confirmed on
Google" notice of the failed one, through the mapping the fact already had
(`reply.returned_to_draft` settles `reply.publish_failed` and
`reply.pending_approval`); the work-state check still keeps a request made
again since. The 2026-10-12 amendment says the four
older causes cancel a reply somebody already approved and so meet no open
request. That holds for `disconnect`, `policy` and `provider_truth`, and no
longer for `source_changed`.

## Amended 2026-10-13 — a digest the provider may hold stops retrying before its key lapses

An open digest batch was left to "its bounded retries", and the bound was a
count: five attempts, at most an hour apart. That is a time bound only while
the hourly sweep runs. When the worker or the scheduler stops for more than a
day (a deploy gone wrong, or the stop procedure of `docs/BETA.md` §7), a batch
whose first attempt the provider may have accepted (a timeout, a 5xx, a worker
lost between the call and the record of its answer) was re-sent on restart
under its frozen key. The provider forgets an idempotency key after 24 hours,
so that retry was a second copy of the same digest. Quiet hours could hold
such a batch with no limit either.

A batch the provider may have accepted now has the retry horizon an immediate
email has: 23 hours from the start of the first attempt that may have been
accepted. Past it the batch is closed unsent as `digest_retry_horizon_passed`
and its remaining rows are suppressed with that reason, before quiet hours are
consulted. The horizon is counted from that attempt and no later one: the
batch records it when the attempt starts, a later attempt or settlement never
moves it, and only an attempt that follows nothing but refusals opens it
anew. A batch the provider refused on every attempt is not bounded this way,
because its key protects no delivered mail; it keeps its five attempts. A
batch no attempt was started for has no horizon and is sent.

A batch already open when this was deployed is the one exception to "that
attempt and no later one": until then the batch recorded its latest attempt,
not its first, so for such a batch the 23 hours are counted from its latest
attempt. The first sweep after the deploy closes any of them already past it.

The cost is the reverse error: when that first attempt did not reach the
provider and the sweep then stops for a day, the day's digest is not sent at
all. Its in-app notifications are untouched, and a day-old digest is worth
less than a duplicate costs.

## Amended 2026-10-14 — the Property Google rating goal's five change notices are Goals

(Since 2026-10-17 they are the category's only types, and the row is shown as
"Google rating goal"; see "Portal goals get their own row" below.)

ADR 0067 (decision 6) gives a Property's Google rating goal five notices and
says they ship with this amendment. They report changes only:

1. **Reached** (`goal.rating_reached`): Google shows the target. It is the
   only notice of that evaluation, even when the same change is a tenth
   gained. It offers the next goal ("Set next goal", the Property's Goals
   page).
2. **A tenth gained or lost** (`goal.rating_changed`): Google shows another
   tenth than the goal last saw, up or down.
3. **Entered Below pace** (`goal.rating_below_pace`): a climb goal fell below
   90% of its chosen pace, at most once every 14 days per goal. It says the
   new reviews a week over the last four weeks (since the goal was set, while
   it is younger) against the goal's pace.
4. **Entered Can't reach at this mix** (`goal.rating_cant_reach`): the recent
   average stars of new Google reviews no longer clear the target's
   threshold, at most once every 14 days per goal, like Below pace (a mix that
   hovers near the threshold would otherwise tell the managers each time it
   crosses). It says only that new reviews lately average below what the
   target needs, and opens the goal for what it takes. It states no number of
   stars.
5. **A keep goal dropped below** (`goal.rating_keep_dropped`): Google no
   longer shows the tenth a keep goal keeps. It replaces the tenth-lost notice
   for the same change.

**Category.** All five are `recognition`, shown as **Goals**, in name only:
they tell a Property's managers about a Property figure, Google's own rating,
and are not workforce recognition (ADR 0049 rule 2). They share the Goals
settings row, filter tab and Mute action, and add no setting. Goal email is
still a daily digest only (amended 2026-09-22); in the app they are on by
default and by email opt-in, like the monthly results. The Goals settings
description now names them.

**Recipients.** The Property's responsible managers, with the AccountAdmins as
the fallback when nobody is responsible: the resolver the Goal notices use
(`resolveResponsibleRecipients`, Property scope). Never staff: a Member is
never a responsible manager and never sees the goal (ADR 0067). The queued
audience is `responsible_scope` for the Property, so delivery asks again who is
responsible.

**Change only, once.** Reporting decides the notices
(`reporting/domain/rating-goal-notices.ts`) in the evaluation that stores the
change, and writes one identifier-only `goal.rating_goal.transitioned` fact
per notice in the same transaction. A status is "entered" against the last
status that was not a wait for Google, so a day without Google's numbers never
repeats a notice. The status a goal is set in, or that a manager's change of
plan puts it in, is stored without a notice: these notices report what Google
and the reviews did, never a manager's own change. A goal that ends tells
nobody. The write is a compare-and-set on the tenth, the known status and the
times of the last Below pace and Can't reach notices it read, so a second
evaluation of the same change (a page read, the snapshot consumer, a repeated or
late fact) stores nothing and tells nobody. Below pace moves with the calendar
rather than with a new Google fact, so a daily sweep, `rating-goal.evaluate`
(`goal.use`, each goal's Organization and Property decided by its own scope
authorizer), evaluates every active goal once a day. The Feed route
`notification.on-rating-goal-transitioned` queues one notice per recipient
under the job id `${eventId}-${recipient}` and records its receipt after; one
unread row per (reader, type, goal) absorbs a later change of the same kind
(r.2), and the row states its latest change.

**What the payload may carry (r.8).** The notices state the Property-level
tenths (the tenth Google shows for the Property now and before, and the goal's
target), the goal's mode and chosen pace, and the recent pace of new Google
reviews (reviews a week), each a bounded integer in the payload allowlist
(`rating*`), and nothing else. Never a review's rating, text or reviewer, and
never an average or any other figure that RepKey works out from review ratings.
The only rating figures are the tenths Google itself shows for the Property
(now and before) and the goal's target. The Can't reach notice carries no
figure of its own, and neither the `goal.rating_goal.transitioned` fact nor the
payload holds the recent average.
The 2026-09-30 amendment is not touched. It keeps a review's rating out of job
data, notification rows, emails and logs (Feed stores only the outcome, never
the rating), and these notices add no such figure. A Low ratings notice still
carries only its outcome.

## Amended 2026-10-15 — "New reviews too low" replaces the Google rating goal's Can't reach notice

(The category is shown as "Google rating goal" since 2026-10-17; see "Portal
goals get their own row" below.)

ADR 0067 (amended 2026-10-15) gives a climb goal a planned quality and judges
the Google reviews that arrived since the goal was set, from the tenth of them
on, instead of the recent mix. Its fourth notice changes with it:

4. **Entered New reviews too low** (`goal.rating_too_low`, transition
   `entered_reviews_too_low`): at least ten Google reviews since the goal was
   set average at or below what its target needs. At most once every 14 days
   per goal, as before. Title "New Google reviews for {Property} are too low for
   {T}"; body "Since you set the goal they average below what {T} needs. Open
   the goal to see what helps." Action "View goal", the Property's Goals page.

The Can't reach notice (`goal.rating_cant_reach`, `entered_cant_reach`) is
retired; no row of it exists, so the type is renamed rather than kept beside
the new one. There is no notice for merely trailing the plan's quality. The
category (Goals, `recognition` in name only), the recipients (responsible
managers, AccountAdmins as the fallback, `responsible_scope`), change-only and
once (compare-and-set on the mark the evaluation read) are as amended on
2026-10-14. The 14-day mark is stored in the same column, `cant_reach_noticed_at`,
which kept its name.

**Payload (r.8).** Unchanged: the notice states the goal's target and no number
of stars. Neither the `goal.rating_goal.transitioned` fact nor the payload holds
the average of the reviews since the goal was set, nor the planned quality.

**Reached** (same day, review fixes). ADR 0067 now offers Keep only while
Google shows 4.9 or 5.0. The Reached notice's body follows it: "Set your next
goal." below 4.9, and "Set your next goal, or keep 4.9." (or 5.0) only there. Its
title, action, payload, recipients and category are unchanged.

## Amended 2026-10-16 — Below pace reads per day, and Keep is offered from 4.7

A Google rating goal's pace is now stored in tenths of a review a week and read
per day (ADR 0067, amended 2026-10-16, rounds 3 and 4), so the Below pace notice
says it the way the plan reads:

1. **Below pace per day.** When the payload carries the goal's pace in tenths a
   week (`ratingPaceTenthsPerWeek`, an integer 10 to 3500), a plan of one a day
   or more reads "0.9 new reviews a day over the last 4 weeks; the plan is 2 a
   day." (since the goal was set, while it is younger; "No new reviews …" at
   none), and a plan under one a day "1.5 new reviews a week …; the plan is 3 a
   week." A payload without the field (a fact from before the release) keeps
   the weekly sentence. The figures are the same two as before, the recent pace
   of new Google reviews and the goal's pace: no star figure, nothing worked
   out from review ratings (r.8 unchanged). Feed restates the one-a-day rule,
   as it reads no Reporting module.
2. **Keep is offered from 4.7.** The Reached notice offers "Set your next goal,
   or keep 4.7." from a shown 4.7 (owner, X1), where the next tenth needs new
   reviews of nearly five stars; it said so from 4.9 before.
3. **A window since the pace changed** (round 5, ADR 0067 tracking detail;
   PLAN-D E24). The Below pace payload's window (`ratingPaceWindow`) may also
   be `since_pace_change`, and the notice then reads "… since the pace
   changed; the plan is 2 a day." Feed, the fact's schema and the consumer
   accept it a deploy before Reporting writes it (the pace anchor that judges
   a new pace from its change follows), so an older worker never refuses a
   newer fact. Same two figures; nothing else in the payload moves.

## Amended 2026-10-17 — the Google rating goal's pace anchor; the check-in is no notice

1. **Reporting writes `since_pace_change`** (ADR 0067, amended 2026-10-17;
   owner answer Q3). A goal's pace is judged from when it came into force, so a
   Below pace notice whose window starts at a pace change (shorter than four
   weeks) carries `ratingPaceWindow: since_pace_change`; Feed accepted it a
   deploy earlier. The fresh start after a pace change is no status the goal
   knows: leaving it tells Below pace only when the goal was not below before
   the change, at most once in 14 days as before.
2. **The Monday check-in is not a notice.** It is a card on the page (Q4, Q11
   stands): no bell row, no email, no digest; it asks nothing of Feed.

## Amended 2026-10-17 — a portal goal's notice states its month's count, its target and its subject, and goes to the Property's responsible managers

The Monthly portal goal (ADR 0068) keeps the two existing notice types,
`goal.completed` and `goal.result_revised`, with the wording the owner
approved under P-8 (PROPOSAL §4.5). They used to say "This Portal goal hit its
target" and send the reader to the goal for the numbers; a reader with one
monthly goal wants the numbers.

1. **Four payload fields.** `goalMeasure` (closed enum: `qualified_scans`,
   `portal_rating_count`, `portal_rating_average`); `goalCount` and
   `goalTargetCount`, whole numbers from 0 to 10^9, kept by the allowlist only
   with a count measure; and `goalSubjectName`, the tenant-authored name of
   the Portal or Portal Group a goal is on, capped like `goalName`. A Property
   goal carries no subject name: its notice names the Property. Like the
   month and the marker, they are read from Reporting's monthly-result facts
   when the notice is raised: the month as it stands now (its latest
   correction's figure, else the closed row's), the target it was judged
   against (its own, else its version's), and the name through an adapter
   join (ADR 0008 r.2). No Goal event changes (ADR 0030). This closes the
   open follow-up of the 2026-09-24 amendment: Feed now names the Portal.
2. **r.8, widened.** ALLOWED gains a Portal's or Portal Group's name (tenant-
   authored, as goal and Property names are) and a portal goal's whole-number
   counts. A count of private ratings is a count, never a rating: no key is
   named `rating`, no average is stated (an average goal's notice states no
   figure), and the Google and review boundary is untouched.
3. **The marker rule is unchanged.** `goalMarker` still says, in the same two
   sentences, that the goal was set or its target changed during the month
   ("today's marker sentence stays", P-8). It follows the figures in the body
   and, as before, in the in-app row's line under the title: "met" against a
   goal set on the 20th would overstate it. Only the fallback "Open the goal
   to see the numbers." stays out of the row.
4. **The copy (P-8).** Met: "Seaview Hotel met its November portal goal" /
   "Your portals brought in 41 private ratings. The goal was 40." For a goal on
   one Portal or Portal Group: "Reception met its November portal goal" /
   "Reception brought in 22 private ratings. The goal was 20." A correction:
   "Seaview Hotel’s November portal goal: no longer met" (or "now met") / "A
   correction changed November to 39 of 40.", and "…: result unavailable" /
   "A correction left November with no usable result." Scans say "scans", one
   is singular, and an average or a missing figure keeps the title and says
   "Open the goal to see the numbers." With no name or month the title
   shortens: "Portal goal met", "Seaview Hotel met its portal goal",
   "November portal goal met", "Portal goal result updated". The action is
   "See the goal" for both. Email's facts line names only the Property, so a
   goal's daily digest line, under that Property's heading, shows the body.
   The bell row's facts line names the Property too, for a goal on one Portal
   or Portal Group as well, whose title names only the Portal. The copy lives
   in `domain/notification-templates-portal-goal.ts`.
5. **Recipients.** Every Portal-goal notice, whatever its subject, goes to the
   responsible managers of the Property the goal sits in, with AccountAdmins
   as the fallback: a goal on one Portal is still the Property's news, not
   one outlet manager's. The fan-out and both delivery rechecks ask the same
   rule (`goalNoticeScope`), so they agree. Still not sent: a missed month, a
   below-pace month, a number ready, a check-in.

Rolling deploy: web first (it renders rows with and without the new fields),
then the worker (it writes them). A row written before carries no figures and
renders the fallback sentence; stored rows are never rewritten.

## Amended 2026-10-17 — Portal goals get their own row

The owner split what the two goals shared (P-7): one "Goals" row meant that
muting the Google rating goal's changes also silenced a portal goal's monthly
result, and the other way round.

1. **Two categories.** `recognition` keeps its name in the model, because
   stored rows, preferences and unsubscribe scopes carry it, and keeps the
   five `goal.rating_*` types. It is shown as **Google rating goal**
   ("Changes to your Google rating goal."). The new `portal_goals` takes
   `goal.completed` and `goal.result_revised` and is shown as **Portal goals**
   ("Monthly results of your portal goals."). Each is a Property settings row
   (Google rating goal first), a feed filter and a Mute action of its own, in
   the app on by default and by email opt-in.
2. **Daily email for both.** Goal email stays a daily digest only (amended
   2026-09-22) on both rows: the constructor refuses an immediate row and
   delivery sends a stored immediate row in the digest.
3. **The old answer carries over** (migration 0063, data only). Every
   `recognition` answer is copied to `portal_goals`: the Property rows and the
   person's defaults, on and off alike, both channels. So are the one-click
   unsubscribe scopes kept for sent mail, with their date, so an old "Goals"
   email's link stops both rows it offered and lapses when it would have. An
   unsubscribe never covers less than the email offered; the copy errs toward
   fewer emails, never more. An answer already stored under `portal_goals` is
   kept.
4. **No row is rewritten.** Stored notices and queued emails keep the category
   they were written with: an old web server asserts a notice's category when
   it reads one (`notification-row.mapper.ts`), so a rewrite would break its
   bell during a rolling deploy. For the same reason the split is
   forward-only: once the new worker writes `portal_goals` notices and queues
   `portal_goals` emails, an old web or an old worker (a worker rollback, or an
   old worker still running while the new one starts) cannot read them, since
   the bell and the email jobs load notices through that check. Undoing 0063
   by deleting the copied answers is enough only while no `portal_goals` notice
   or queued email exists; after that it also means moving those rows back to
   `recognition`. Either is data-destructive, so it waits for the owner. A
   `goal.completed` notice written before the split stays under `recognition`;
   the beta had no portal goal, so none exists. A link bookmarked with
   `?filter=recognition` opens Needs you, like every filter the page no longer
   offers.

## Amended 2026-10-21 — a Google-review reminder checks Google first

About 97% of replies are written directly on Google, and RepKey learns of them
only at the next sync, which can be six hours apart. A halfway or
target-passed reminder could therefore go out for a review a manager had
already answered. Before it releases a **Google-review** reminder the
`release-response-target-reminders` job now reads that one review from Google
(through Review, the same observation writer as a sync, under
`property.connect_gbp` and the provider authorizer).

- A reply Review already shows, observed at or after the cycle's target start
  and on its Material Review Revision, **holds** the reminder. A held slot
  writes nothing and stays pending; the close that reply observation raises
  cancels it. A read that shows such a reply holds it the same way. Anything
  else releases: the check fails open, because a reminder is only a prompt.
- A Google that cannot be read delays a reminder by at most 15 minutes from
  its `scheduled_for` (15 to 20 in practice, the job runs every five minutes),
  then it is released. A permanent condition (capability off, no Google
  provider in the environment, a connection needing reauthorization, a
  rejected request) releases at once.
- Private-feedback reminders, which have no Google side, are never checked.
  No row, column or migration is added: the cap is measured from the slot's
  own `scheduled_for`.
- The notification contract is unchanged: recipients, copy, routes and
  Feed's exact-current revalidation at delivery are as before. What changes is
  only whether and when the fact is released.

The job now causes Google egress, so its entry-point rows carry
`externalEffect`, and the recorded tenant-cross gap in
`tenant-cross-schedule-authorization.test.ts` says what the provider
authorizer decides per Organization. See
`docs/operations/inbox-response-targets.md`.

## Amended 2026-10-21 — Google's reply moderation state is parsed and logged, not decided on

The residual race above says a reply Google holds back for moderation is not
parsed. Google's v4 reference documents `reviewReplyState` (`PENDING`,
`REJECTED`, `APPROVED`, or unspecified) and `policyViolation` (set only when
`REJECTED`) on a review reply, and the review adapter now reads both. It records
them in the log only; nothing in this ADR changes behaviour.

- Every list page and every `reviews.get` (so the pre-publish read, the reminder
  pre-check, the push fetch and both read-backs) writes one count line of
  replies per state. RepKey's own two read-backs of a publication attempt also
  write one `reply_publication_readback` line: the state, whether Google sent a
  `comment` and an `updateTime`, whether the text matched the attempt, and the
  policy code when `REJECTED`. No line carries reply text.
- A confirmation, supersede, Inbox close or reopen, and the metrics, are decided
  exactly as before. A test asserts that a `PENDING` read produces the same
  observation as the same read without the field. So a reply Google is still
  reviewing is still read as live and, if Google still sends its text, so is
  one it rejected; the residual race stays open on purpose.
- Google does not document what `comment` and `updateTime` hold while a reply
  is `PENDING` or `REJECTED`, or how an edit of an approved reply behaves. A
  past incident here came from building against a payload we imagined, so the
  behaviour (a distinct wait for approval, a rejection that is not a deletion)
  is designed in a later change from the lines this one writes.
- No column, event field or digest is added. The policy code is never an event
  payload (ADR 0030 allowlist), and nothing is named `reason`.

## Amended 2026-10-21 — a reply written on Google completes the target at Google's reply time

The same fact drives the other end of the Google Response Target. A reply
written directly on Google is noticed only at the next read, so stopping the
target at that read counted replies written on time as "Responded after
target", while Reporting's reply time already used Google's own time.

- When a reply observation closes a Handling Cycle, the target completes at
  Google's reply `updateTime`, kept between the target's `start_at` and the
  observation time. The start is applied last, so `completion_at >= start_at` always
  holds and a reply older than a manual reopen completes at the reopen
  instant. With no reply time from Google the observation time is used, as
  before. This applies to every closing reply, whether written on Google or
  published by RepKey and confirmed.
- Review's exact-current permit carries `providerReplyUpdatedAt` (the stored
  `provider_updated_at`) to Inbox. The `review.reply.observed` event is
  unchanged and gains no time.
- The time is written once, when the cycle closes; a later edit of the reply
  never moves it. `updated_at`, reminder cancellations, the closed transition
  and `closed_at` stay at the observation time, which the row triggers
  require. `inbox_items.first_reply_published_at` uses the same time, as the
  projection rebuild already did.
- No migration and no marker column. Targets closed before the release keep
  their read-time completion and are not backfilled, so the average and the
  on-time counts mix both bases until older closes age out; the analytics and
  settings copy say so. A reminder delivered before RepKey saw an earlier
  reply stays delivered, and the cycle can still complete on time.

See `docs/operations/inbox-response-targets.md`.

## Amended 2026-10-26 — a Linktree site waiting for approval tells the account admins

A custom site a Linktree link opens needs an account admin before guests can
see the link. A manager's request sat under "Sites allowed for links" and
nobody was told (`portal.approved_destination.updated` fed only the operational
action history).

1. **One new type, `portal.link_approval`**, raised when the site's
   first state, `pending`, is recorded, for every AccountAdmin of the
   Organization (the owner's call: not the manager who asked, who cannot
   approve). One notice per site, never per link: it is filed under the site
   (`resourceType: portal_destination`, the site's id), so the unread key is
   (admin, site). An admin who asked for the site from the list is left out.
2. **Category `workflow_collaboration`**: in the app by default, mail opt-in,
   respects quiet hours. Nothing is broken while a site waits and only an
   account admin can clear it, which is the class the Portal admin design
   record gave "Ask an Account admin".
3. **Actionable, settled by the site's decision.** Approved, turned off or held
   back for safety (`portal.approved_destination.updated` in any state but
   `pending`) retires every admin's notice and cancels its mail; a Property
   archive retires it like every other notice asking for work there. Portal
   answers whether the site still waits (`findDestinationApprovalNotificationFacts`)
   before the notice is written, before its mail leaves, and before a decision
   retires it. A site that is gone is not waiting.
4. **r.8, widened.** ALLOWED gains a site's host (`siteHost`, never the
   address or its path), the name of the Portal whose Linktree the admin is
   sent to (`portalName`), that Portal's id for the deep link only
   (`portalId`, never rendered) and a count of the other Portals whose links
   open the site (`otherPortalCount`).
5. **The Portal named** is the earliest live Portal (not deleted or archived)
   whose links open the site; if none does, the Property's earliest live
   Portal. A refused tile saves no link, so a site is usually waiting before any
   link opens it, and the list of sites is the same in every Portal of the
   Property. A site with no live Portal to point at is not announced, and a
   notice whose Portals are all gone stops waiting at delivery (the work state
   and the raising route share that rule). The body says "and N other portals".
6. **Not done: retiring on "no link uses it anymore".** A site no link opens is
   the usual case (above), so that condition would retire every notice at once.
   A notice stays until the site is approved, turned off or held back.

7. **Not replayed.** Sites already pending when this shipped are never
   announced: the notice is raised by the event that records a site's first
   state, and no backfill reads the sites waiting before it.

No migration: the Property-scoped shape and the content-free check already
admit the type, the resource and the payload.

## Amended 2026-10-30 — an Urgent review raises one alert

Review analysis v3 can find a review Urgent: a guest reports a risk to safety or
health, discrimination or a legal threat (annotation guide v3; about one review
in a hundred). ADR 0031 (amended 2026-10-30) allowed exactly one AI-triggered
message for it and left this ADR to say how it is delivered. The owner decided it
on 2026-10-29 (v3 contract decision 10). It shipped dark with the rest of v3 and has
been live since the switch-on of 2026-10-30: nothing fires for a Property until its
history has been analysed again.

1. **One new type, `review.ai_urgent_detected`**, raised by one identifier-only
   fact, `ai.review_analysis.urgent_detected`, which the AI context writes in the
   transaction that stores the Urgent analysis. The fact names the review
   revision and the analysis and nothing else. It carries no reason, and could
   not: a field called `reason` is stripped from an outbox payload as content.
2. **One alert per review revision.** The fact's id is derived from the Organization,
   Property, review, source epoch and source revision, and an existing fact is not
   written again, so a re-analysis of the same revision (a new epoch after a
   re-consent, a reopened analysis, the replay of history) is the same alert.
   A fact that has since left the outbox (the retention sweep deletes a published
   fact after 30 days) is not written again either: the earlier Urgent analysis of
   that revision, which lives 24 months, says the alert was raised. A guest
   changing the review is a new revision and a new alert.
3. **The existing urgent channel and the reader's existing preferences.** Category
   `urgent_operational` ("Action needed"), priority `urgent`: in the app always,
   by email immediately unless the reader turned that off, and past quiet hours
   where the reader chose the urgent bypass (`URGENT_TYPES`). There is no category,
   preference row or default of its own, so a reader who already receives Action
   needed notices needs to change nothing and one who muted its email hears
   nothing by email.
4. **Recipients: whoever receives this Property's review notifications.** The
   Property's responsible managers, AccountAdmins when none is eligible, under the
   same `responsible_scope` audience as `review.created`. The assignee and the
   people who wrote notes are not added: the alert is not about who is working on
   the item. Eligibility is asked again at delivery, as for every notice.
5. **The words.** The title is "An urgent review needs you", followed by "at" and
   the Property's name where it is known; the body says to open the review and
   decide what to do. The email's subject is the title, its pill says "Needs
   attention", and it has one button, "Open review". **No reason, topic, rating,
   person or word of the review appears in the notice or its email** (r.8). The
   reason shows in the app, where the notice opens the Inbox item
   (`/inbox?itemId=`): the item's reading says "Urgent" and the guide's sentence for
   its reason, and Guest voice's Urgent strip says it beside the issue.
6. **Actionable, settled by the handling of the review.** It stands while the Inbox
   item's cycle is open, is retired with the others when the cycle closes or its
   Property is archived, and is held back from email once read, dismissed or
   retired (`ACTIONABLE_NOTIFICATION_TYPES`). Inbox answers whether the item is
   still open before the notice is written, before its mail leaves and before a
   closing fact retires it.
7. **When the route stays silent.** It raises none, and records an `obsolete`
   receipt, when the item is gone, is closed, stands at a later revision than the
   fact (that revision has its own analysis and its own alert), arrived as imported
   Google history (never announced, above), is private feedback, or has waited
   more than seven days. The last rule is what stops the replay of history after a
   re-consent from announcing a year of old reviews as urgent. An item the Inbox
   has not projected yet, or still holds at an earlier revision, is waited for by
   retrying the dispatch for 15 minutes and then dropped.
8. **It changes nothing about the review.** The route reads the Inbox and writes
   nothing there: no status, assignment, escalation or priority, and a manager's
   own priority still wins (ADR 0071).
9. **r.8 is unchanged.** The payload gains no field. It carries what every Inbox
   notice carries: the Property's name, the platform and, as a fact beside the
   sentence, how long the item has waited.

No migration: the Property-scoped shape and the content-free check already admit
the type, the resource and the payload.

## Amended 2026-10-30 — a Property's Guest voice, mailed on Monday mornings to the managers who ask

Guest voice 2.0 gives a manager the page's three lines (what to fix first, what guests
love, what changed). The owner decided on 2026-10-29 that they may also arrive by email, on
Monday mornings, to managers who asked (v3 contract decision 11). It shipped dark with the
rest of v3 and has been live since the switch-on of 2026-10-30; the preference is offered
in Settings.

1. **One new type, `guest_voice.summary`**, raised by one governed fact,
   `ai.guest_voice_summary.ready`, which the AI context records at most once per Property
   per Property-local Monday (its id is derived from the Property and the day). It is filed
   under the Property and the day (`resourceType: property`, `resourceId: <property>:<day>`),
   so each Monday is a row of its own and an unread row from last week never absorbs this
   week's email (r.2).
2. **Its own category, `guest_voice`** ("Guest voice summary"), opt-in on both channels:
   in-app off and email off until the person turns them on, per Property or as their
   default. No other category's answer switches it on. Its email is one message on its
   Monday morning, so `immediate` is the only cadence it offers: it is never a line of the
   daily digest. A reader's quiet hours still hold it back to the end of their window; it is
   not urgent.
3. **When.** An hourly sweep (`ai-guest-voice-summary-sweep`, five minutes past the hour,
   under the AI capability and the schedule's own action) lists the Properties with Review
   Analysis enabled whose own clock reads Monday between 08:00 and 10:59. The first hour is
   the target, the two after it catch a sweep that ran late, and the fact's id keeps it to
   one. Each Property is decided again under current platform policy before anything of it
   is read.
4. **What sends.** The same read the Guest voice page is drawn from, for today and for a
   week ago. A Monday sends when the week held something: Fix first moved (a different
   order, an issue in or out), an issue is new to Fix first or Watch, or a review was Urgent
   in the last seven days. **A quiet week sends nothing.** The first Monday of the month
   (a Monday on the 1st to the 7th) sends the monthly roundup whatever the week held, and
   says when the page has nothing to name. A Property with no v3 analysis, or with under
   about ten reviews with text in twelve months, sends nothing; a Property too full to read
   a year before its window cannot be compared with last week, so it is never called quiet.
5. **Recipients.** The Organization's AccountAdmins and PropertyManagers who are eligible
   for the Property (`property_operator`, read again at delivery). Whether one asked is the
   preference's answer, not the list's: the insert path persists nothing for a category that
   is off on both channels.
6. **r.8, widened.** ALLOWED gains the Guest voice summary's facts: the summary's kind
   (weekly or monthly), the window, and at most three lines, each one of the page's "In
   short" kinds with one of the twelve fixed topics, counts of reviews ("19 of 128"), which
   way it moved and whether the reviews that moved praise it or complain of it, and, on the
   fix-first line, the stars it may be worth on the Property's own average to the nearest
   0.05 (`upToHundredths`). That last figure is an association over the Property's own
   reviews, the one the page prints beside it as "worth up to about 0.2★ on your 90-day
   average"; it is the one rating-derived figure a notice carries, and the owner may drop it
   from the email without any other change. FORBIDDEN is unchanged: no issue name (the
   guests' words boiled down), cause, quote, sentence, review, Inbox item or person, and no
   review's own rating. The page's links to an issue are not in the payload.
7. **The words.** Title "Your Guest voice this week at <Property>" ("this month" for the
   roundup); one sentence per line from fixed words ("Fix first: Facilities and equipment,
   in 19 of 128 reviews, worth up to about 0.2★ on your 90-day average."); the button
   "Open Guest voice" opens the Property's page. The email lists the sentences as
   paragraphs (`RenderedNotification.lines`); every other surface reads the same sentences
   run together in the body.
8. **Not actionable.** It reports; nothing settles it.

No migration and no new table: the Property-scoped shape and the content-free check admit
the type and the payload, the preference rows already hold any category name, and the
sweep keeps no state of its own (the fact in the outbox is its record, and the notice
follows the notifications' retention).

## Consequences

- Missing preferences cannot silently enable email.
- Resource coalescing and durable idempotency prevent duplicate delivery for
  in-app recipients. For email-only recipients only durable idempotency does:
  each event is its own email, and deliveries of one resource under different
  event ids are not merged. Mandatory mail is never merged: a second role
  change or purge-pending notice is a second email. A request raised again
  after its notice was settled is a new row and a new email (amended
  2026-09-28).
- Recognition email requires explicit opt-in and arrives in the daily digest;
  so does Portal goals email (amended 2026-10-17).
- Provider/capability admission remains the outbound activation authority for
  every optional message. Mandatory account/security mail is admitted by the
  core mandatory capability instead, so a tenant allowlist cannot silence it
  (amended 2026-09-24).

## Rejected alternatives

- Default-on optional email sends without deliberate consent.
- Event-ID uniqueness defeats resource-level coalescing.

## Amended 2026-10-30 — manual Guest voice team summary

Copy team summary is a deliberate local clipboard action. Its template uses
only fixed universal topic labels, topic-level distinct review counts, period
days and serious-concern group/report totals; incomplete analysis is stated.
It contains no guest text, cause, issue title, manager rename, person, individual
rating or Inbox URL. It sends no notice and creates no event or notification
type. The Monday fact, opt-in schedule, recipient rules and rule 8 payload
whitelist remain as written. The page retains `inShort` and `whatChanged` for
the existing identifier/topic-only Monday summary.

## Amended 2027-01-02 — the import summary and the release notice leave older Reviews out

An import brings years of Reviews that nobody means to answer. Those from before the
day a Property's Inbox starts are now listed under Older and not in Needs reply
(ADR 0057, amended 2027-01-02), so the second number of
`property.review_import_finished` leaves them out with the same condition: "We imported
240 reviews; 8 still need a reply." says how many need one now.

When that number is 0 the notice says "No new review is waiting for a reply." in place
of "Nothing is waiting for a reply.", because Reviews may still wait under Older. The
sentence with a number, the sentence without a second number, the other words, the
payload and the recipients are unchanged.

The number is still counted when the notice is built. That is usually before anybody
answers where the Inbox starts, so it follows the line of 30 days an import sets. A
notice sent before this release keeps its number; one that kept a 0 shows the new
sentence in the app, because the list makes the words from the stored numbers.

The grouped close fact of an offboarding release (amended 2026-09-24) leaves older
Reviews out too: they are released like the rest, but `inbox.assignments_released` asks
for a new assignee and opens All open, where they are not. A Property where only older
Reviews or closed items were released gets no group and no notice.
