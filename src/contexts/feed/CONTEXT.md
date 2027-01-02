# Feed — Context

**Audience:** Developers and agents working in `src/contexts/feed/`.

## Responsibility

Feed owns two related downstream experiences:

- Restricted Operational Action History and retained Recent Activity records.
- In-app notifications, notification preferences, email queueing, digests, and
  one-click unsubscribe.

It consumes durable, identifier-only facts from upstream contexts. It does not
own source review, inbox, property, portal, identity, or goal state.

## Boundaries

- Cross-context consumers import only `public-api.ts` or a Feed server
  function.
- `buildFeedContext` is the sole composition module. Its `activity` and
  `notification` dependency records preserve the former independent build
  boundaries, while its `publicApi` merges both surfaces. The activity half is
  built in `build-activity.ts`, and `notify/register-routes.server.ts`
  registers every notification route.
- The email renderer (`email/render.server.ts`) lives in `email/` beside
  `send-emails-job.server.ts`. Its React templates (`digest-email.tsx`,
  `urgent-email.tsx`, `notification-facts.tsx`) and their story stay in
  `infrastructure/email/` until a feature may hold a server-side `.tsx` file.
- The small single-answer lookups other owners provide (active Property,
  display names, feedback Portal, reply approval, reply state, review rating)
  share `notify/cross-context-lookups.port.server.ts`.
- Activity and notification lifecycle/export contributor identifiers remain
  distinct because the persisted lifecycle and archive contracts distinguish
  those data families.
- The notification audience may read Goal monthly-result facts only through
  Goal's application public API.
- Whether a notice's work still waits is asked of the context that owns it,
  through `notify/settle.server.ts` (built into the delivery
  processors in `email/notification-delivery-processors.server.ts`, which
  pass it to the insert, immediate-email and digest jobs): Inbox's lookups, Review's reply state through
  `ReplyWorkStateLookupPort` (`review.lookups.reply.findStatesByReviewIds`,
  internal replies only), Portal Health, responsibility, and the Organization
  lifecycle. Feed reads the Property lifecycle through `ActivePropertyLookup`
  and a bulk reopen's cycles through `GroupedReopenStorePort`, which reads that
  one fact's outbox payload by id.

The area is split into feature folders:

- `notify/`: audience and recipients, notice routes and outbox consumers,
  `insert-notification`, settlement and its consumers, payload facts, and the
  lookup adapters with their ports.
- `email/`: the immediate and digest jobs, the delivery processors, the sender
  adapters and `EmailSenderPort`, the Resend event handler, frozen requests, the
  unsubscribe token and repository, recipient timezone, and the delivery scope
  repositories.
- `feed/`: the in-app feed reads, the access-removal read behind `/unavailable`,
  and the browser contracts (`contracts.ts` for Mark all read and Clear all, plus
  `notification-list-filter`, `notification-page` and `notification-view`
  `.contracts.ts`).
- `public-api.ts` sits at the area root. `infrastructure/` keeps
  the email templates and the two fixtures the shared route harness imports.

## Preferences

`preferences/` is a feature folder. `contracts.ts` holds the browser-safe
request shapes (preference, quiet hours, formatting) that the settings screens
and the server functions share; `mute-category.server.ts` and
`user-settings.server.ts` are server-only and are built in `build.ts`. Browser
code and stories import `contracts.ts` only.

## Audit storage

`audit/` contains the server-only content-free audit contract, shared fact mapping,
idempotent writer and bounded operator read. Feed owns the central
`audit-events.schema.ts` table. Source identity is unique within an Organization;
a conflicting replay fails. Unknown fields are refused, not stripped.
`pnpm ops audit-events --operator <id> --org <id>` reads at most 100 rows within
the last 365 days. The operator read and daily retention rule are exposed through
`public-api.ts`. Composition passes the rule to the daily sweep,
which uses occurrence time and records its result through the existing retention
evidence and failure alert.

This is an additive storage expansion: production facts still write Operational
Action History, using the shared audit mapping. No source history has been copied
and no existing RPC, legal hold, privacy/export contributor or lifecycle safeguard
has been retired. Activating the writer requires verified source copying, coordinated
policy-audit writers, privacy coverage and the published retention wording.
See [audit operations](../../../docs/operations/audit-events.md).

`audit/` also holds Operational Action History: its store and port, the access
and lifecycle use cases, and `activity-outbox-consumers.server.ts`, which maps
facts through `fact.server.ts`.

## Model

Recent Activity rows only age out (90-day expiry); their erasure
(`activity-rights.adapter.server.ts`, `activity-organization-erasure.server.ts`)
lives in `rights/`. No projection
writer, recovery command or manager read API remains. Existing rows retain their 90-day expiry. Inbox item timeline and
Portal history use their own stores. Operational Action History is append-oriented,
organization-scoped evidence with restricted list/export access. The
legal-hold table and the erasure check that refuses while a hold is active stay;
the operations that placed or released holds, redacted subjects, assessed
retention or reported readiness were removed as unused. `listOperationalActionHistoryFn` and `exportOperationalActionHistoryFn`
are that restricted AccountAdmin API and have no UI on purpose
(`docs/operations/operational-action-history.md`, "Access and export"). A
restricted read takes the tenant's sequence-head lock first and reads after it,
at the default isolation level: an append in flight makes it wait, where a
snapshot taken before the lock ended it with
SQLSTATE 40001 and a false "authority unavailable" access record. A Google
disconnect is recorded as the AccountAdmin's action when its fact names one, and
as a system action when it does not.

Notifications are mutable delivery records. Copy is rendered from typed
payloads at read/send time so in-app rows, urgent email, and digests cannot
silently drift. Preferences and current responsibility are rechecked before
external delivery: each queued email keeps the audience descriptor that
admitted its recipient, and immediately before a Property-scoped send the
recipient must still be an eligible manager for the Property (membership
and access) and, for a responsible-scope, Portal-health or
AccountAdmin audience, still hold that responsibility or role. A digest drops
only the rows that fail. A digest already frozen for retry does too when the
provider refused every attempt at it: it is retired and the remaining rows go
out under a new key. A frozen digest the provider may already have accepted is
re-sent exactly as frozen, under its key, from the provider request stored
while it is open: a line read or settled since stays in it, because one stale
line is less surprising than losing the day's digest. It closes unsent only on
an authorization, standing, preference, suppression or address change, once
every member was settled elsewhere, or once its retry horizon has passed, and
until then it waits out quiet hours untouched. The horizon is 23 hours from
the start of the first attempt the provider may have accepted
(`possiblyAcceptedSince`): the provider forgets an idempotency key after 24
hours, and a stopped worker or scheduler can carry an open batch past that.
The stored request holds the rendered mail and is cleared when the batch is
accepted or closed.
Organization-scoped mandatory mail is exempt: an access-removed notice goes to
someone who is no longer a member.

An AccountAdmin audience is decided at the Organization, with or without a
Property, because that is where the role is held. The Purge Pending final
notice depends on it: it carries no Property, and refusing it for that reason
dropped the last warning before an irreversible deletion. Every other audience
still fails closed without a Property.

Rows for a Property that is not active are
held, by the digest and the urgent path alike.

The browser receives a `NotificationView`, never the stored row: the event
correlation id, the frozen title/body snapshot, `updatedAt` and the recipient
and Organization ids stay on the server.

A guest revision is categorised by the work it lands on. One that supersedes
an OPEN cycle is `review.updated` and is `arrivals`, like the `review.created`
it amends (D4: off in the app and by email until the person turns arrivals
on): the item was already unhandled and already announced, so an edited comma
must not outrank the review itself with an immediate email. One that reopens a CLOSED cycle is `inbox.reopened` and stays
`urgent_operational`: a reply written for the old revision does not answer the
new one, so the old reply still live on Google does not close the reopened
cycle, and the reply to the edit settles the notice. Urgency for an unanswered
review comes from its Inbox Response Target. A low rating is the reader's own
threshold instead: when a new or edited review, or rated private feedback, is
at or below it, the notice is Low ratings for that reader (per channel, 3★ or
lower in the app and 2★ or lower by email unless they choose). Feed reads a
Google review's rating for that decision only, through Review's eligible read,
and keeps only the outcome — the category and the payload's `lowRating` flag,
never the stars (ADR 0046, amended 2026-09-24, 2026-09-28 and 2026-09-30). A
reader whose answers differ by channel gets the row under one of Low ratings and
New reviews and its queued email under the other, in either order; the
pre-send check pairs them on user and Property and accepts that pair for these
three types and no other (`isEmailCategoryOfNotice`), so the email is neither
suppressed as `notification_unavailable` nor paired with an unrelated row.

Every new Inbox Item is announced to its responsible recipients except Google
history: an item whose first Handling Cycle was observed as
`historical_onboarding`, a past review an import brought in, is never
announced. The fan-out and the missing-notification gauge share one predicate,
so such an item is never a gap either (ADR 0046).

What an import brought in is announced ONCE instead, per Property:
`property.review_import_finished` (`workflow_collaboration`), from the Review
context's `review.property_history_import.finished` fact — what the import
listed, and how much of it still needs a reply (ADR 0046, amended 2026-09-24).
Its second number is counted HERE, when the notice is built, through
`InboxItemLookupPort.countOpenReviewItemsForProperty`, NOT in the import's
terminal transaction: an Inbox item is projected asynchronously from
`review.created`, so at that instant the items the notice is about may not
exist yet. Reading late is not enough on its own, so the consumer first asks
`hasPendingReviewProjections` whether any `review.created`, `review.updated`
or `review.reply.observed` recorded for the Property before the finished fact
still lacks its Inbox receipt; while one does it throws and the dispatch
retries. After `REVIEW_IMPORT_SUMMARY_SETTLE_HORIZON_MS` (15 minutes) it sends
the notice without the second number rather than a wrong one (ADR 0046,
amended 2026-09-28). The copy is present-tense to match, and a count that
cannot be read costs the sentence its second number, never the notice. The
count is open Handling Cycle heads, not measured Response Targets: imported
history is exactly the performance eligibility that would exclude. It leaves
Older reviews out (`src/shared/db/older-reviews.ts`), and the sentence for zero
speaks of new reviews only, because reviews may still wait under Older (ADR
0046, amended 2027-01-02). A failure
the discovery ladder retries by itself (`temporary`) is recorded obsolete and
reaches nobody. Recipients: whoever asked for the import (Integration's public
API answers it) while still eligible for the Property, then the Property's
responsible managers, then the AccountAdmins.

ADR 0046 r.2's one-unread-row coalescing is an in-app rule, and only a row
whose work still waits (unread and unsettled) holds its key: a settled row
leaves the slot, so a request raised again gets a row, and an email, of its
own (migration 0036). A recipient with in-app off and email on gets an
email-only anchor row stored already read, so it never holds the unread
`(user, type, resource)` key: every event on a resource is emailed, and none
of those rows resurfaces as unread if in-app is turned back on. Consequences of
that choice, pending product confirmation:

- Nothing coalesces for such a recipient. Ten notes on one Inbox item are ten
  immediate emails, or ten digest lines.
- Only durable receipts fence repeat deliveries for them. The unread key no
  longer does, so two deliveries of one resource under different event ids,
  such as an outbox replay overlapping the original, each send an email.
- The anchor's `read` status is not a read by the user, so its `read_at` is
  NULL (`isEmailOnlyAnchor`), and the send treats it as unread; settlement
  stamps it like any row. Anchors stored before 2026-09-28 carry `read_at` =
  their creation time. The Organization export reports them as stored, and
  once in-app is back on they show in the feed as read history, one row per
  event.

One notice is answerable by mail: the Purge Pending final warning names the
monitored support address in its copy and sets it as the message's reply-to.
The From address is unchanged — it stays the sending identity SPF/DKIM are
aligned for. Every other notice is answered in the product and sets none.

The account notices are Organization-scoped and mandatory, and every one names
the Organization (the payload's `organizationName`); the role-change notice also
names the role the member now holds (`memberRole`). Two come from Identity's
access facts: `account.organization_property_access_changed` (to the member, from
`identity.member.property_access_changed`, audience `affected_organization_user`,
opening Properties) and `account.invitation_accepted` (to the inviter named by
the accepted fact's `inviterId`, audience `account_admin`, opening Members; a
fact recorded before it named its inviter gets an `obsolete` receipt). Neither
names another person, and neither counts Properties or people in its copy:
repeats of a type merge into one unread row, which says only that it happened
again. An inviter who is not an AccountAdmin of the Organization at delivery is
refused there: a former AccountAdmin, an operator who invited through the
console, or a PropertyManager who invited before PropertyManagers lost
invitations (ADR 0033, amended 2026-10-01).

Mandatory notices coalesce in-app like any other: every account notice keys
on the Organization, so a second role change while the first is unread bumps
that row. Mandatory mail is not coalesced. The repeat's email is anchored on
the same unread row and keyed on its own event (`event:<eventId>:<userId>:email`),
so the queue admits one email per mandatory event on one row, where every other
row still carries at most one. The email renders the row's merged, newest facts,
and the delivery-lag report times it from its own event, read from that key.

A read, dismiss or settlement that lands between the unread lookup and the
bump is kept: the bump only touches a row whose work still waits, and the
event opens a fresh unread row (with its own email) instead. So is another
event's bump: the write carries the count the lookup saw, and a row that has
moved on is not overwritten with a stale sum. The event falls through to the
insert, whose conflict rule counts it with a relative `coalesced_count + 1`.

The settings page and in-app timestamps read the same effective timezone the
delivery jobs resolve (ADR 0046 r.3): the user's own, else the Organization's
representative zone, else UTC, together with where it came from. A settings
save writes only what the user changed; because the column cannot hold "follow
the Organization", a first save that changes only the date format stores the
zone delivery was already using. The format is an English convention, not a
language: every word in the product is English (docs/obligations.md).

Quiet hours and the urgent bypass sit in that same row, one window for every
Property the person has (ADR 0046, amended 2026-09-23), with an optional
per-Property override whose existence IS the override: a row with no times
means "hold nothing back here", and it replaces the personal window whole,
bypass included. Immediate mail is scoped to one Property and reads that
Property's override where there is one; the daily digest covers every Property,
so it reads the person's window only, once per recipient per sweep, and a quiet
window defers the whole digest to one minute rather than half of it (r.4).

Whether a category is delivered, and at which cadence, is still per Property,
but a Property with no row of its own now inherits the person's default for
that (category, channel) before falling through to the versioned defaults. A
Property added or reassigned after everything else was configured used to fall
straight through, which is how a brand-new Property mailed urgent notices at
03:00. "Make this my default" writes that default and clears the selected
Property's row for that channel. Other Properties keep their own settings,
including bell mutes, until explicitly reset. While email is not allowed
for the Property in view it applies the in-app half only and says so. The
in-app list and badge resolve in-app the same way — the Property's row, then
the person's category default, then the versioned default — and hide a
Property notice that resolves off. Mandatory, urgent_operational and
Organization notices are never hidden.

`/settings/notifications` opens the signed-in person's defaults. A
`propertyId` in the URL selects a workspace Property. Team and My notifications
show eligible review alert recipients and each Portal's private feedback
recipients separately. The Portal overview supplies assignments in one read.
Each list falls back to AccountAdmins independently. Names require `member.list`.
Delivery still checks current policy and the person's own channel choices.

`updateNotificationDefaultFn` saves one personal category and channel without
choosing a Property or clearing any exception. `readNotificationPreferences` uses
the feed's current `notification.read` access to return Property rows and quiet
windows. A manager who loses a grant keeps personal defaults and no longer sees
that Property's exceptions.

“Use these there too” shows both channels for each exception, including mutes.
`notification-reset-review.ts` captures the choice and its inherited default.
`resetNotificationPropertyCategoryFn` removes one checked channel only after
the current access, email capability where applicable, row identity and both
versions pass. Quiet hours and the urgent bypass follow the personal window
together in a separate confirmation. A failed reset keeps only the outstanding
choices in the dialog for retry. In-app changes invalidate the feed and bell.

The person's category default is a preference row with no Property. The earlier
`notification_category_defaults` table is dropped (migration 0161); the preference
row is the only home of the answer, and the rights export and erasure no longer
list the table.

Settings controls and their serialized save hook live in
`preferences/ui/` (the `notification-*` files and
`use-notification-preference-saves.ts`); the notification feed screens live in
`feed/ui/`. Saves, two-channel defaults and
multi-Property resets share one browser write queue per
category in `notification-preference-writes.ts`: a reset waits for earlier saves,
and later edits use the inherited values or new default it established. Other
categories remain independent. Preference reads, apply-default writes,
resets and mute Undo share their user/Organization/Property/category scope in
`preferences/notification-preferences.server.ts`. Property
quiet-window reads and clearing share their recipient scope there too. Undo
removes a mute-created row when the Property previously inherited, or restores
only the switch when it had its own row, preserving cadence and threshold.

Known gaps that need a nullable column or a product decision: that stored zone
is the Organization's, or UTC while the Organization has no active Property,
and from then on it no longer follows the Organization; the page calls it the
user's own. Rows the old page saved with its UTC pre-fill look exactly like a
chosen UTC and were not repaired.

Quiet hours that start and end at the same time are refused on save, by the
constructor and by a CHECK on both tables that can hold a window. Rows stored
that way earlier read back as no quiet hours, which is how delivery has always
treated them, so they never block a later save of their row.

The in-app feed is ordered by latest activity, newest first:
`COALESCE(coalesced_latest_at, created_at)`, with id as the tiebreak. A
coalesced row therefore moves to the top when a repeat event is absorbed, the
same instant its body starts saying how often it repeated ("This happened N
times.").

Pages below the polled head continue by keyset, never by offset: each page
carries a server-minted `nextCursor` (the last row's latest-activity instant to
the microsecond, and its id), and the next page reads strictly after it. Rows
arriving or leaving above a page cannot shift it. The browser keeps one polled
head and, below it, one older list read only on "Load more". The older list is
never polled: a head read whose last row is no longer where the list starts,
or that proves it stale (the head is the whole feed, or the rows on screen hold
more still-waiting rows than the unread count), re-reads it from the head down
to the depth already loaded; if that read fails the list goes and "Load more"
continues from the head's own cursor. Changes to one list run one at a time.
A write in flight is applied over every surface (the bell's and the page's,
every filter) from the mutation cache, never written into the cached reads,
and stops applying once the feed has been read again after it settles; a
confirmed write is then applied to the older lists, and an Undo or a failed
write marks them for the next head read to re-read.

In the browser "unread" means still waiting (`isStillWaiting`, exported from
the public API and matching the repository's rule): the badge, the Unread tab,
the "New" group and the optimistic counts skip a settled row, which stays
`unread` until opened but is listed under "Earlier". The head poll stops on
401, 403 and 409; focus or Retry reads again.

"Mark all read" marks the unread rows of the filter tab the reader is on, not
every unread row: tidying Workflow leaves urgent Action-needed and account
notices unread. The feed head therefore carries, from the same snapshot as the
unread count, the filter's share of it (`filterUnreadCount`); a tab offers the
action exactly while that share is above zero. It and "Clear all" act only on
rows the reader's feed shows (`NotificationFeedScope`): Properties the reader
can still reach under `notification.read`, plus Organization notices, less
categories switched off in-app. Rows hidden by revoked access or an in-app
opt-out stay untouched and come back unread if access returns. On the All tab
a settled row is marked read too, since the server matches `status =
'unread'`; the Unread tab leaves it, as the server does.

An empty notification list says "No new notices" and never that nothing is
waiting: a notice that was read or dismissed leaves its review unanswered. The
Needs you list, on the page and in the bell, says "No new notices need you",
because Updates can still hold unread rows, and the bell's live region says the
same while it does. Under those words that list says how many reviews need a
reply and links to them. That number is the Inbox's own count of its
Needs reply queue (`getInboxPropertyCountsFn`, under the Inbox's cache key), of
the one Property when the page is filtered, and it is read only while the list
is empty. At zero, or when the read is refused or fails, there is no line; nor is
there one while publishing replies is switched off, when that queue holds every
open review (`replyStages` is false). The badge still counts notices only
(ADR 0046).

Every Property-scoped notice names its Property, read when it is fanned out,
so a reader with several Properties can tell rows and urgent emails apart. The
Google connection's notices are the exception: the connection belongs to the
Organization. `integration.reauthorization_required` is mailed, so it is filed
under a Property that is only a delivery anchor and never named in its copy;
with no active Property to anchor it, it goes to the AccountAdmins' bell at
Organization scope instead, unmailed (migration 0035).
`integration.google_disconnected` is in-app only, so it is Organization-scoped
outright and points at the connection. Both Organization shapes reach every
current AccountAdmin — the disconnect notice less the one who disconnected —
through the `organization_account_admin` audience: `account_admin` is
Property-scoped and the delivery check refuses a Property-less notice under
it. On `/notifications`, rows with no Property are grouped as "Account and
security" when mandatory and "Organization" otherwise.

An Urgent review raises one alert (`review.ai_urgent_detected`; ADR 0046, amended
2026-10-30), the one notice an AI finding may start. Review analysis v3 writes one
identifier-only fact per review revision (`ai.review_analysis.urgent_detected`, from the AI
context; the fact says which revision and nothing of why), and
`notification.on-ai-review-urgent-detected`
(`notify/goals.server.ts`, registered in `notify/goal-notice-routes.server.ts`) turns it into "An urgent review
needs you at <Property>" for whoever receives that Property's review notifications: the
Property's responsible managers, AccountAdmins when none is eligible, under the
`responsible_scope` audience of `review.created` (the assignee and the people who wrote
notes are not added). It is `urgent_operational` and in `URGENT_TYPES`, so the reader's
existing Action needed preferences decide it, in the app always and by email immediately
unless turned off, past quiet hours where the reader chose the urgent bypass; it has no
category or preference row of its own. The notice and its email carry no reason, topic,
rating or word of the review (r.8): the payload is the Property's name, the platform and how
long the item has waited, and the reason is read in the app, where the notice opens the Inbox
item. The route reads the Inbox and writes nothing there. It is silent, with an `obsolete`
receipt, for an item that is gone, closed, at a later revision than the fact (that revision
has its own analysis and alert), imported Google history, private feedback, or waiting more
than seven days (`FRESHNESS_HORIZON_MS`: the replay of history after a re-consent must not
announce a year of old reviews); an item the Inbox has not projected to the fact's revision
is waited for by throwing, so the dispatch retries, for `PROJECTION_HORIZON_MS` (15
minutes). The type is actionable: it stands while the item's cycle is open (`itemStillOpen`)
and is retired by the cycle closing or the Property's archive.

The Monday email is `guest_voice.summary` (ADR 0046, amended 2026-10-30), raised by
`ai.guest_voice_summary.ready`, which the AI context records at most once per Property per
Property-local Monday when the week held something or it is the first Monday of the month.
`notification.on-ai-guest-voice-summary-ready`
(`notify/goals.server.ts`, registered in `notify/goal-notice-routes.server.ts`) queues one notice per
AccountAdmin and PropertyManager still eligible for the Property (`property_operator`) and
leaves the rest to the reader's preferences: the category `guest_voice` ("Guest voice
summary") is opt-in on both channels and offers `immediate` only, so its email is a message of
its own on that Monday morning and never a line of the daily digest. The row is filed under
the Property and the day (`<property>:<day>`), so last week's unread row never swallows this
week's email. Its payload is the kind, the window and at most three lines of fixed facts
(`guestVoice*`, `domain/notification-payload.ts`): one of the twelve topics, counts
of reviews, which way a change went, and the stars a fix-first problem may be worth to the
nearest 0.05; never an issue name, a cause, a quote or a review. The email lists the
sentences as paragraphs (`RenderedNotification.lines`).

A notice states the governed fact its event carried, never a category of
event: why an item was reopened, what is wrong with a Portal and whether
guests can reach it, the target time a reminder is about, and which month a
Goal result covers, whose goal it is and which way it went. Each crosses as a
closed enum or a key; the sentence is written here (ADR 0046, amended
2026-09-24). Two facts are read on the RECIPIENT's clock rather than stored as
labels: a target time renders through an optional render context carrying only
the reader's timezone, and a Goal month is a `YYYY-MM` key on the Property's
own calendar. A surface with no timezone — the frozen snapshot written at
insert time — leaves the target time out rather than guessing UTC, and every
live surface re-renders.

A portal goal's two notices, met and result revised (ADR 0046, amended
2026-10-17; wording approved under P-8), also state the month's figures: the
measure, and for a count the month as it stands and the target it was judged
against, as whole numbers (`goalCount`, `goalTargetCount`, admitted only with a
count measure), and the name of the Portal or Portal Group the goal is on
(`goalSubjectName`). Reporting's monthly-result facts supply them when the
notice is raised; no event carries them. "Seaview Hotel met its November
portal goal" / "Your portals brought in 41 private ratings. The goal was 40."
An average or a missing figure keeps the title and sends the reader to the
goal. Whatever the goal's subject, the notice goes to the Property's
responsible managers, AccountAdmins as the fallback (`goalNoticeScope`, asked
by the fan-out and by both delivery rechecks). The copy lives in
`domain/notification-templates-portal-goal.ts`.

A Property's Google rating goal raises five Google rating goal notices
(`recognition`; ADR 0046, amended 2026-10-14, 2026-10-15 and 2026-10-17):
reached (offering to keep the number only when Google shows 4.9 or 5.0), a
tenth gained or lost on Google, entered
Below pace (at most once in 14 days), entered New reviews too low
(`goal.rating_too_low`: ten or more reviews since the goal was set average at or
below what its target needs; also at most once in 14 days; it replaced the
Can't reach notice), and a keep goal dropped below. Reporting decides them and writes one
`goal.rating_goal.transitioned` fact per notice with the change it stores, so
each is told once; `notification.on-rating-goal-transitioned`
(`notify/goals.server.ts`, registered in `notify/goal-notice-routes.server.ts`) only fans each fact out to
the Property's responsible managers, AccountAdmins as the fallback, under a
`responsible_scope` audience. They are `recognition` ("Google rating goal") in
name only: change notices about a Property figure, never workforce
recognition. A Monthly portal goal's results are `portal_goals` ("Portal
goals"), a row of their own, so muting one goal never mutes the other; migration
0063 gave it every "Goals" answer and unsubscribe scope (ADR 0046, amended
2026-10-17). Stored notices keep their category. The fact
carries the figures the copy states and Feed reads nothing from Reporting for
them: the tenths Google shows for the Property now and before and the goal's
target, the goal's mode and pace, and the recent pace of new reviews, admitted
by the payload allowlist as bounded integers (`rating*`). The pace is
`ratingPaceTenthsPerWeek` (tenths of a review a week, 10 to 3500, migration 0060) beside `ratingPacePerWeek`, its whole weekly mirror (1 to 350), which the
Below pace copy still reads until the plan reads per day; a fact written before
tenths carries the mirror only. A review's rating
never is, and neither is any figure RepKey works out from review ratings (the
only rating figures are the tenths Google itself shows and the target): the
New reviews too low copy states no star figure. The copy lives in `domain/notification-templates-rating-goal.ts`; a row
states its latest change and opens the Property's Goals page.

Each surface states a fact once. Titles name the Property; a locally
collected rating and a waiting age sit beside the copy (the in-app strip,
email's facts line) and never inside a sentence; a property-grouped digest
leaves the group's Property out of each line's facts.

A row that absorbed repeat events keeps their count in `coalesced_count` only.
Every read projects that column into the payload the copy renders from, and
the copy says it once, in the words for what repeated ("3 notes added").

A waiting age is never stored. A notice about something still waiting on its
reader (an approval, an escalation, a Response Target reminder) stores when the
current wait began, the start of the current cycle's measured Response Target.
The read measures that wait to the row's latest event, the time the row shows,
and every surface shows that fixed age ("waited 2d"): the item may have been
answered since, so no surface measures against its own clock. Notices about
finished work, closed items and met targets carry no wait, and a repeat event
that measured none drops the row's earlier one.

Nobody is notified about their own action. Every route whose fact names a
person as the actor drops that person from its recipients — a claim, a
self-assignment, an AccountAdmin's own escalation or submission, a submitter
approving or rejecting their own reply — and keeps everyone else. A reply's
outcomes (approved, rejected, published, publish failed, publication
cancelled) go to its author as Review defines it: whoever last submitted it,
else its creator. Google's publication outcomes have no actor and always
reach that author. One notice is about the reader's own action on purpose: a
member who leaves still gets the mandatory access notice, as "You left the
organization", from an optional `removedBy` on `identity.member.removed`; the
payload keeps only a `leftOrganization` flag, never the actor.

A note reaches the assignee, the item's responsible scope and everyone who has
written on it before, minus the actor, each under the audience that admitted
them (`inbox_assignee`, the responsible scope, or `inbox_note_author`). A
Review revision and a reopen reach the item's eligible assignee beside its
responsible scope, as a passed Response Target already did. A manual
reassignment tells the previous holder, as `inbox.unassigned`, without naming
who has it now; a bulk reassignment, a take-over included, tells each previous
holder once per Property, as the grouped `inbox.bulk_unassigned`
(`property_operator`, opening the Property's open queue). A bulk release, and a
release caused by lost eligibility, tell no previous holder.

Assignment retirement carries the fact that moved the item away. Both that
consumer and a delayed `inbox.unassigned` delivery leave the reader's assignment
notice and its mail open if a later recorded assignment fact gave them the item
again, including when that assignment coalesced into the earlier unread row.
Assignment facts carry the committed item command revision; wall clocks never
order generations. A legacy removal without a revision is fenced by the current
persisted assignee through the Inbox lookup adapter.

An approval request goes to the Property's responsible managers who hold
`reply.manage` (the `reply_approver` audience), falling back to AccountAdmins
only when none of them can act, and never to the submitter. Responsibility and
that permission are separate authorities, so the audience check and the
pre-send standing check ask both. An escalation follows the item's own
responsible scope, Property or Portal, with the same admin fallback every
responsible-scope route has; the escalating manager is removed before that
fallback is considered, so a scope that names only them reaches the other
AccountAdmins, and an escalation that reaches nobody logs a warning. When it
is resolved, the notice goes to the tier the escalation went to (the Portal's
managers for private feedback, no manager for feedback with no known Portal)
and to the AccountAdmins who were told it was raised — proved by Feed's own
`inbox.escalated` rows for that item whose latest arrival is at or after the
item's current `escalated_at` — and to nobody who was not.

A notice that asks its reader for work stops asking once the work is done.
The actionable types are named in `domain/notification-actionable.ts` — the
arrivals (`review.created`, `review.updated`, `feedback.created`) included;
the settlement consumers retire every recipient's still-waiting row for a
(type, resource) when the finishing fact arrives and cancel the still-sendable
mail behind them. `property.archived` settles by Property instead, every
actionable notice there except the Organization's Google reconnect request. A
grouped reopen is settled by row id, once none of the cycles it stands for is
still its item's open head. Settling stamps
`resolvedAt` and leaves `status` alone, because read is not resolved: a
settled row leaves the unread count and the Unread tab and stays in the feed
under a "Done" marker; a repeat on the resource is a new row. The work itself
is asked (`notify/settle.server.ts`) before a notice is
written (finished work settles the delivery as obsolete, with no row), before
its email or digest line leaves, and before a settling fact retires a type,
so a request made again since keeps its notice. Immediately before the
provider effect, the immediate path and the digest both also ask whether the
row is still actionable — unsettled, unread (an email-only anchor counts as
unread), undismissed — and retire it as `work_no_longer_waiting` otherwise. A
notice that reports an outcome is never held back that way; a retractable one
is held back only once taken back.

A request to choose a responsible manager is raised for AccountAdmins other
than whoever opened the gap — the fact names them, including an admin who
cleared the responsible managers — and only while the Property or Portal
still has no eligible manager, rechecked at delivery by the
`responsibility_gap` audience; its email is sent only while the recipient is
still an AccountAdmin. One offboarding still raises one notice per affected
Property and Portal; grouping them into a single Organization-scoped notice is
open, because invariant 6 admits only the Organization-scoped types it names. A
failed publication goes to its author while they can still act on the
Property, otherwise to the Property's responsible managers (AccountAdmins when
none is eligible), so it always reaches someone who can retry it.

A custom site a Linktree link opens waits for an account admin before guests
can see the link (Portal CONTEXT). When it is first asked for
(`portal.approved_destination.updated` in state `pending`) every AccountAdmin of
the Organization is told, once per site rather than per link, in
`workflow_collaboration` (in the app by default, email off until the reader opts
in; not urgent):
"A customer link is waiting for approval". It is filed under the site
(`resourceType: portal_destination`, the site's id) and decided by the role
alone (`account_admin` audience), not by Property responsibility. An admin who
asked for the site from the list is left out; so is the manager who asked,
because they are not an admin. The payload names the site's host, never its
address (`siteHost`), the Portal whose Linktree the admin is sent to
(`portalName`, and `portalId` for the deep link only) and how many other
Portals open it (`otherPortalCount`). That Portal is the earliest live one whose
links open the site, else the Property's earliest live one: a refused tile saves
no link, so a site is usually asked for before any link opens it, and the list
of sites it is approved in is shared by the Property's Portals. The link opens
`/properties/$propertyId/portals/$portalId?tab=page&section=linktree`. The
decision (the same event in any other state) retires every admin's notice and
cancels its mail, a Property archive retires it, and Portal answers whether the
site still waits before the notice is written, before its mail leaves and
before a decision retires it (`findDestinationApprovalNotificationFacts`). A
site no link opens does not retire its notice: it stays until it is decided. A
site with no live Portal to point at is not announced, and a notice whose Portals
are all gone is retired at delivery the same way. Sites already pending when
this shipped are not announced (no replay).

A publication cancelled after approval reaches the reply's author and the
people who can approve it again — the Property's responsible managers who may
approve (`reply_approver`), AccountAdmins only when none can, the author
removed before that fallback — with the copy its closed cause asks for. Only
`disconnect` and `policy`, which cancel cycles never dispatched, may say the
reply never went out. `source_changed` is most often a guest edit (a
source-epoch carry that stops an open publication records it too). Besides
stopping an open publication, a guest edit returns to draft a reply a manager
wrote that was still awaiting approval, or whose publication had failed,
whether or not its outcome was learned (Review CONTEXT, Model; ADR 0046,
amended 2026-10-13), so its notice says the reply was written before the guest
changed the review, never calls it approved and never says it was not
delivered, and the fact retires the approval request or the failure notice
that was waiting on that reply.
`ai_draft_withdrawn` is the AI draft purge's cause
(ADR 0046, amended 2026-10-12): an unedited AI reply that was awaiting approval
or confirmed and not yet posted is gone, so its notice says "AI draft removed",
that nothing was posted, and to write a new reply, and the fact also retires
the open approval request. It asserts no reason, because the fact carries none:
the draft may only have run out of time. Review's publish claim records the
same cause when it refuses to send AI text and withdraws the reply (ADR 0046,
amended 2026-10-13). Under the `policy` cause — a Property
Archive, a lost publishing authority — an approver who is no longer eligible
for the Property is left out: that cause is what taking their authority away
looks like. Every other cause keeps them. On a Property that is no longer
active the cancellation tells nobody, the author included. The fact names no
actor, so an admin who disconnected Google is still told about their own
disconnect.

The signed List-Unsubscribe URL accepts an RFC 8058 one-click POST in either
form encoding and answers 204. Its token names only the queue row or digest
batch, which retention deletes after 90 days, so the optional scopes a message
stands for are kept when it is sent, for a year; a valid token that matches
nothing still answers 204 and is logged as a warning. A browser GET on the same URL gets a confirm
page and never unsubscribes, because link scanners fetch every URL in a
message; that page's form is answered with a page. No answer reveals whether
a token is valid. A notice delivered through a Property it never names
(`PROPERTY_ANCHORED_NOTICE_TYPES`, today the Google reconnect request) is
still optional mail with a preferences link, but its List-Unsubscribe points
at the preferences page without `List-Unsubscribe-Post`: no one-click, and no
unsubscribe scope is recorded for it, alone or as a digest line. A keyring
the endpoint cannot parse is treated as unset (503 `unsubscribe_disabled`),
and the worker refuses to boot on one while `notification.send_email` is
enabled.

## Runtime

Durable outbox consumers project activity and enqueue deterministic notification
jobs. One consumer family does the opposite: the settlement consumers subscribe
to the facts that finish work and write through the notification and email
repositories directly, because settling is one bounded update per fact with no
per-recipient decision to fan out. A bulk Inbox command (assignment, reopen) notifies once per recipient per
Property from its completion fact; the per-item facts it covers stay history.
An offboarding or eligibility release does the same: one notice per Property to
the Property's responsible managers, less the departing member and less
whoever released them, counting only the open items released.
So a grouped reopen stands while any of its items is still the open head the
recipient is responsible for, and says how many are when it is delivered; a
grouped assignment likewise stands for the items that are still open and still
assigned to its recipient on that Property (the work check is given the
recipient for it). Both counts are restated at send. A closed cycle settles a grouped
reopen in-app once none of its items stands, except a row that coalesced a
second bulk reopen.
Notification jobs perform immediate-email and digest work. Notices are written by the notice writer, in the transaction of the step they report; the operator's manual final warning writes through its direct form, all recipients on one transaction.
`email/send-emails-job.server.ts` sends immediate mail: it renders a row once, stores the
provider request on the row (`provider_request`) before the first attempt, and every
retry re-checks the recipient and sends that stored request under the same key until the
23-hour retry horizon closes the row. An attempted row without a stored request is closed,
never re-rendered. The daily
digest groups lines in queue order and freezes membership from those same lines.
`email/digest-batch-identity.server.ts` owns member, request and provider-key fingerprints;
assembly uses the email renderer's group contract. `email/notification-digest-batch.server.ts` retains the
transactional batch and member settlement boundary.
A durable delivery is settled when its consumer's receipt is claimed, in the transaction that writes its notices: a row was written, preferences asked for none, or the recipient no longer qualified. A redelivery that finds the receipt writes nothing.
All queue, clock, logger, identifier, capability-policy, and upstream lookup
dependencies are provided by composition; modules do not read ambient roots.
Notification rows (`notify/notification-rows.server.ts`, `notify/notification-feed.server.ts`),
the email queue, refused-address list and digest batches (`email/notification-email-*.server.ts`,
`email/notification-digest-batch.server.ts`) and preferences
(`preferences/notification-preferences.server.ts`) are plain functions taking
the database client first; delivery code receives the client (or the notice's
transaction) and calls them directly.
Immediate mail for an Organization-scoped mandatory notice is a job of its
own name (`mandatory-email`) under its own action and core capability, so the
beta email allowlist, which gates every other message, cannot hold an
account/security notice back (ADR 0046). It is the same processor: the stored
row must still be mandatory, Organization-scoped and immediate. The digest
run's orphan sweep authorizes its Organization leg under the same action.

Delivery-lag evidence judges immediate email only in scopes where the injected
`notification.send_email` decision allows sending: a capability-dark scope's
rows are never attempted, so they are not late mail. Its bounded scan reads
only those scopes' rows, so a dark backlog cannot saturate it. The in-app
delivery-lag count leaves out route facts whose consumer announces nothing
(`notify/silent-route-fact.server.ts` restates those consumers' rules in SQL: a change to
either belongs in both), so an import's silent facts do not page: its
historical arrivals, the cycle opened with an item, and the provider's close of
a history item's first cycle. The source read finds the facts still missing a
receipt first and tests only those for silence, so only the silent facts still
missing a receipt are tested, not every silent fact in the window; the scan
limit applies to the facts left after that. The report also counts the pending source facts
per route event type (a closed set of names), and the alert carries that
breakdown as its facts. A quiet-hours hold on an immediate email schedules its own release job for the
minute the window ends (`quiet-release-<emailId>-<ms>`); the hourly sweep is
the fallback. Each email's
source is one outbox primary-key lookup (a uuid event id, never `id::text`),
and the gap and delivery-lag health reads run under a PostgreSQL statement
timeout, so a stalled statement is cancelled rather than left running, with JIT
off: a short OLTP read should not pay compile cost, which was 80% of the
delivery-lag source read once a bulk import raised its cost estimate.

## Invariants

1. Durable facts and queue payloads contain identifiers and governed facts, not
   review text, reply text, notes, reviewer identity, or provider snippets.
2. Every read and mutation remains organization-scoped, with one named
   exception: the access-removal read behind `/unavailable` is scoped to the
   caller's own user id, because the notice it looks for lives in an
   Organization the caller can no longer open. It admits one notification type,
   answers only with an instant (the latest occurrence) and whether the reader
   left on their own — no Organization id or name, no actor, no row id — and
   takes its subject from the session. A
   second user-scoped read needs its own decision here. Notification mutations
   additionally prove row ownership by the current user. The in-app feed and
   its unread badge also follow the reader's current Property access for
   `notification.read`, so a revoked or expired grant hides that Property's
   rows; Organization-scoped notices are never Property-gated.
3. Operational Action History and notification delivery are idempotent. Redelivery must
   converge through receipts and deterministic identities.
4. Email delivery rechecks preference, capability, responsibility, delayed
   execution policy, and whether the work still waits immediately before the
   provider effect.
5. User-facing notification copy is rendered through
   `domain/notification-templates.ts`, with arrival/import and reply-outcome
   copy in named family modules alongside the account and goal renderers.
   Reply outcome delivery derives the notice type from the durable event and
   shares payload construction for authors and responsible-manager fallbacks.
6. Mandatory notices are Organization-scoped; every other notice is
   Property-scoped, with three named exceptions. `beta_feedback.outcome`
   (ADR 0059) and `integration.google_disconnected` (ADR 0046, amended
   2026-09-24) are Organization-scoped `workflow_collaboration`: in-app by
   ADR 0046 defaults and never mailed. `integration.reauthorization_required`
   is Organization-scoped `urgent_operational` only when no active Property
   can anchor it, and then is never mailed either (ADR 0046, amended
   2026-09-28). Each is admitted by name, in a branch of its own, in
   `notifications_mandatory_scope_check`. A new exception needs its own ADR and
   a CHECK change.
7. Operational Action History list/export responses are private and no-store.

## Verification

Unit tests stay beside domain rules, use cases, consumers, jobs, and server
contracts. PostgreSQL-backed repository, export, and
lifecycle tests stay beside their subjects in the feature folders. The build test pins
that one Feed build exposes both former APIs without widening either lifecycle
surface.

Notification route examples live in
`notify/beta-notification-route-contract.test.ts` and
`notify/notification-acceptance.test.ts`. Their shared producer fixtures
and dispatcher harness in `src/shared/testing/` also drive
`notification-acceptance.integration.test.ts`, which reads the persisted outbox
envelope and checks delivery receipts,
redelivery, and same-user isolation across Organizations in PostgreSQL. Unit
controls catch an omitted consumer and incorrect application read/mutation scope;
database isolation still requires the integration project.

`notify/inbox-workflow-acceptance.test.ts` checks producer-to-dispatcher
payload/copy parity, note audience precedence, bulk/per-item arrival order and
receipt-last retries for assignment, note and escalation fanout. Those single-item
routes share `inboxWorkflowNotices` in
`notify/inbox.server.ts`; grouped routes keep their
per-Property identities. The Inbox and reply consumers return their notices to
`deliverNotices`, so on the worker each notice commits with its receipt;
`notify/consumers.server.integration.test.ts` runs every producer route, the
Low ratings routing of arrivals and a stale assignee through PostgreSQL. Database concurrency and assignment-generation
fences require separate PostgreSQL coverage.

`notify/notification-family-acceptance.test.ts` preserves recipients,
categories, defaults and copy for invitation acceptance, review updates, reply
outcomes, import completion, goal results and feedback outcomes through real
producers and the dispatcher. Its preference contract round trips keep Google
rating goals (`recognition`) independent from Portal goals (`portal_goals`);
database persistence remains covered by the preference store integration tests.
