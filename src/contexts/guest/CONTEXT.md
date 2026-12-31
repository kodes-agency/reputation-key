# Guest — Context

**Audience:** Developers and agents working in `src/contexts/guest/`.

## Responsibility

Guest-facing interactions on public Portal pages: diagnostic and qualified scans,
private star ratings, optional feedback, destination actions, response integrity,
and the separately consented Contact Request, which stays off until its launch switch is on
(`CONTACT_REQUESTS_ENABLED`; the switch goes once the launch is approved).

## Where things live

| Feature                                                                                                                                                                     | Code                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Response lifecycle, command store, repository, ceiling, withdrawal journal, integrity and rating-language reads, feedback attribution, browser-safe view and form contracts | `responses/`                                                                                                |
| Public Portal read, Qualified Scans, Google and Linktree actions, observation store and loss monitor, network pressure                                                      | `page/`                                                                                                     |
| Contact Request: sealing, authority, repository, lifecycle, manager screen                                                                                                  | `contact-requests/`                                                                                         |
| Guest page and response screens                                                                                                                                             | `page/ui/` (Immersive renderer in `page/ui/public-portal/`), `src/components/features/guest/public-portal/` |
| Export, erasure, purge and restore replay for the rights command                                                                                                            | `rights/`                                                                                                   |
| Public endpoints, session, rate limits                                                                                                                                      | `server/`                                                                                                   |
| Composition                                                                                                                                                                 | `build.ts`                                                                                                  |

## Boundaries

- Guest endpoints are unauthenticated by design. Origin, CSRF, signed-session,
  PostgreSQL pressure, cache, and referrer controls protect public mutations.
- Guest resolves Portal state only through `PortalPublicApi`. Dashboard and
  Notification receive narrow content-free Guest public APIs and never read Guest
  tables directly.
- Rating/feedback bodies, contact material, session/network pseudonyms, and media
  remain Guest-owned. Inbox consumes identifier-only lifecycle facts.
- Contact Request has no domain event, log value, notification value, analytics dimension, Inbox field, AI input, or search field. Only content-free scope, lifecycle, authority basis, and reveal timestamps are retained.
- Export and purge run through the manual rights request command
  (`docs/operations/rights-requests.md`); neither is on `publicApi`.
- Not exported, and not queried: `guest_contact_requests` and its reveal audits (`portal.guest_contact` is safety-blocked, so exporting them would be an activation by the back door), `guest_response_session_bindings`, the `guest_qualified_scan` and `guest_destination_action` scopes in `idempotency_receipts`, `guest_network_pressure_records`, legacy `session_id`/`ip_hash` columns, and the rating/feedback source event ids.

## Model

A response begins with a private rating when the published Portal collects one. Every rating first offers the
same Google Review Action; eligible private feedback is additive. Each response
binds the exact Portal snapshot/configuration/locale evidence observed by the
Guest. Corrections and withdrawals are append-only and source-addressed.

The Immersive Hub (snapshot schemas v3 and v4) shows the Linktree from arrival, below the
rating card or the direct Google card (ADR 0044, amendments 2026-10-01 and 2026-11-02).
Every tap is a Qualified Link Action, before or after a rating (amendment 2026-11-01):
the origin-, CSRF- and session-bound POST counts it once per session per link, within
the existing network limits. Every tile navigates natively through the navigation-only
GET click route while an unload-safe request counts in the background, so counting
cannot delay or block the guest. The loader keeps a v3 page unchanged. For a v4
page it also exposes the published layout and rating question, including when a
direct Google page falls back to asking for a rating. Earlier v1 and v2 snapshots
remain immutable evidence, readable only in Portal history.

The public page and the inert editor preview pass the same v4 presentation to
`page/ui/public-portal/immersive/immersive-shell.tsx`. Its container selects the
phone or wide Heritage, Poster or Studio styling. The question uses the guest
pack's locale and the published choice. The response form, eligibility and
session logic stay shared across layouts. Only v4 mounts the extra self-hosted
font faces in `public/fonts/guest-layouts/` and artwork in `public/guest/`.

"Start over" and changing portals each advance the signed visit on a shared
device. A delayed update for an older visit cannot replace the new visit.
The server allows "Start over" to a
session whose response holds a durable rating and to one whose response the guest withdrew
(`canStartNewGuestResponse`): a session takes one response, so a withdrawn one can only be
replaced by a fresh session. Google actions still need a rating; Linktree taps do not.

No command moderates a response. `moderated` stays a stored status that the staff reads
honour (the text of a moderated response is withheld from Inbox snippets and content
filters), but nothing writes it. The manager moderation server function, which no screen
called, was removed: it took no actor, committed no fact, could not be undone, and a
guest's own rating correction overwrote it, because `moderated` shares the lifecycle
`status` a correction sets. A moderation command needs an actor, a fact committed with the
change through the command store, a way back and a state a correction cannot overwrite
before it returns; its Operational Action History kind (`guest_feedback.moderated`) stays
reserved (`docs/operations/operational-action-history.md`).

A Qualified Scan is a server-verified QR/NFC Access Artifact observation, accepted
once per signed session and Portal in a rolling 24-hour window. The observation names
its artifact by the `?accessArtifact=` marker on a long address, or by the address
itself when it is a print code (ADR 0069): the Portal public API says so from the
address's shape (`isPrintCode`, no query), the classifier takes that as the marker
(`markerImplied`), and the lookup reads the channel from the code. A visit with
neither (a website or "Public address" visit) is still `access_artifact_missing`
and never reaches the lookup. Its correction path
is reserved: `GuestObservationStore.retractQualifiedScan` appends
`guest.qualified_scan.retracted`, which Reporting's guest analytics consumes, but no
use case calls it yet, so nothing emits the fact. Network Pressure Records are
seven-day, content-free, daily-rotating pseudonymous admission facts, not Guest
identity or analytics attribution.

Opening a Portal issues a signed session, with no limiter of its own, if the
visitor has no valid session for it. Automatic refresh may renew an expired
visit only when no visit is active. If both requests leave after expiry,
the explicit visit takes priority in either response order. A replacement
check cannot start a visit.
So the per-session rules (one response, one Qualified
Scan per 24 hours, the "Start over" budget of 2 per session and 60 per network and Portal
per 24 hours) hold a guest who keeps the cookie and not a client that drops it. What holds
that client is the network-and-Portal layer, which does not depend on the session: for one
network pseudonym and Portal, 60 rating submissions per hour (corrections, private notes
and withdrawals 60 per hour each), and 300 scan observations and 300 Google or link
actions per hour. Submissions, private notes, Google and link actions and scans each have
a PostgreSQL pressure twin on the same window; a correction has none, so it never spends
the room for new ratings (the aggregate's one-correction rule, the session budget and the
Redis budget bound it). The numbers are sized for a busy venue, because the guests of a
hotel, a restaurant or a salon on its Wi-Fi share one public address: every budget lives
in `server/guest-rate-limit-budgets.ts`, and the session layer, which holds one device,
stays small. That is the bound ADR 0044 "Abuse and privacy" 1 names ("layered limits by
portal, session, network signal") and the one the limiter comment relies on ("the
network+Portal layer survives the new session identity").

A new rating is never refused for network volume. When the session layer allows it and
the network-and-Portal layer (Redis or its twin) is exhausted, the rating is submitted
with the automatic integrity assessment `filtered_automatically` / `network_volume`
(actor `guest-integrity-network-v1`), as a filled honeypot is with its own, and the
honeypot wins when both apply. The guest gets the normal view (the Google step, the
private note) because the response is durable; the rating stays out of the private-rating
figures and shows in Results' integrity line. A session-layer denial and a limiter outage
keep their 429 and the fail-closed rule. Whenever any network-and-Portal layer is
exhausted, filtered submit included, one content-free warning
`guest.network_budget_exhausted` names the action and nothing else: never the address,
its pseudonym or a session, and not the Organization or the Portal either, because the
log policy (BQC-7.3) bans tenant identifiers in log objects. After these controls, `responses/response-ceiling.server.ts` reserves each new response
once: 300 per Portal per UTC hour, 2,000 per Portal per UTC day, and 5,000 per
Organization per UTC day. PostgreSQL serializes reservations by Organization;
content-free pressure records make retries idempotent. Existing responses and
follow-up actions spend no additional slot. Beyond the ceiling no response or
content row is written. The signed session cookie carries the temporary rating
receipt; reload checks the admission outcome, retaining thank-you and Google and
hiding correction, withdrawal and private feedback. The Google action navigates
without a selection fact for an unstored response. One content-free warning per
exhausted window identifies only its kind. `responses/response-ceiling-budgets.server.ts`
owns the three constants. Admission outcomes use the existing seven-day pressure retention; a purpose- and
scope-separated HMAC of the session identifies each record without storing its
UUID. They stop deciding anything at the signed-session deadline.

The signed session ends 24 hours after the guest opens the Portal, or 24 hours after
their rating or private feedback if that is later. Its own records follow it: the
retention sweep deletes the session binding once it has expired and clears the legacy
`session_id` columns a day after each row was written. The session identifier lives
longer in one place. The Qualified Scan and destination-action receipts carry it in
their key and payload, and they are ordinary `idempotency_receipts` rows: they stop
deciding anything when the session ends, but only the shared 30-day receipt rule (or a
Property erase or Organization purge) removes them. The Privacy Notice states both
figures (`docs/legal/privacy-notice.md` §6), so changing either one is a notice change
(`docs/obligations.md` §2, §3).

The visit itself is kept for 24 months, the figure the Privacy Notice gives for base Guest
visit facts. The retention sweep deletes the counted visit (`guest_qualified_scans`) and
the visit record (`scan_events`) 24 UTC calendar months after the visit, and the rating
fact on the `retention_deadline` stamped when it was submitted. `scan_events` is deleted
on age because every visit still writes it. Deleting the Guest row does not remove the fact: Reporting recorded a
reading from each visit, rating, private feedback and destination selection, with the same
Portal, instant and source event, and no rule deletes a reading. For those copies the 24
months are unenforced (`docs/obligations.md` §3).

A Contact Request is a separate consented aggregate, encrypted for exactly 30 days
and backend-only until its approval and handling requirements are met.

## Runtime

`responses/` owns the response lifecycle, its command store and repository
(`*.server.ts`); `responses/contracts.ts` holds the browser-safe response view and its
action rules. `page/` holds the public Portal read, the observation store and loss
monitor, and network pressure. `rights/` holds the export, erasure and purge code for
the rights command and the restore replayers. Each port sits beside its implementation
as `<impl>.port.server.ts`. `build.ts` composes response lifecycle, public Portal resolution, qualified-action
stores, integrity reads, rating-language reads (private ratings by the language of the
page the guest saw, from the response's experience snapshot), reconciliation, and
retention. PostgreSQL receipts own
correctness; Redis provides abuse control and observation-loss monitoring. State,
source-event identities, and identifier-only outbox facts commit atomically.

Response and private-feedback withdrawals journal to the bucket through
`responses/guest-withdrawal-journal.server.ts`, always on. The command store checks the existing
session/state predicate, writes an IDs-only intent outside the deletion
transaction, then rechecks that predicate in the transaction. A failed bucket
write refuses the withdrawal before anything is deleted and produces a
content-free monitoring alert. The journal records the response ID under distinct
`guest_response` and `guest_feedback` target kinds, never the session or content.
Existing self-service session matching and 24-hour deadlines remain in force.
The isolated restore command replays both target kinds from the local journal
export. Bucket credentials and the 45-day expiry rule are required in every
environment that serves guests; without them withdrawals refuse.

`publicApi.requests` is Guest's request surface (`docs/standards.md` §3.1): what Guest's
own server functions call, and nothing another context is typed against. A guest has no
member to authorize, so these functions do not authorize a caller themselves; admission is
the exact origin, the signed session, the CSRF nonce and the public policy decision, all
applied in `server/` before a function is called. The surface therefore also holds edge
controls that are not commands: the session signer and verifier (`guestSessions`), the
network-pressure and observation-loss controls, and the network pseudonym hasher. The
reserved reviewer control for changing a response's integrity (`changeIntegrity`) was removed
as unused. Stored integrity outcomes, including `under_review`, remain readable.

Cleanup runs whether or not contact requests are on; it cannot submit, read, reveal, or withdraw a request.

## Published direct Google journey

Immersive snapshots may carry reviewGateway.skipPrivateRating (off by default;
absent in older snapshots reads false). With Google available and no existing
response, the same Google card leads the page without stars, a note or “Your
response”. Its body uses googleDirectBody in all six packs; the card takes no
rating. An unrated signed session can open Google through the same checks,
limiter and once-per-session receipt. New ratings and notes are refused while
this published mode is available. Google unavailable restores the rating path.
If Google becomes unavailable after arrival, a refused tap refreshes the
published page for this address. The guest can then rate without reloading.
Every refresh, including on tab focus, adopts a replaced session’s nonce and
response together. A refresh within the same session applies another tab’s
correction or withdrawal and keeps the open form for an unchanged receipt.
If a correction or a switch to direct Google makes an open note ineligible,
the guest can reveal and copy the unsent draft or discard it. Restoring rating
mode does not reveal the draft. A refusal or uncertain write that outlives
its visit gets a separate notice before showing the next receipt. Further
restarts on that Portal keep the notice until the guest acknowledges it.
Only the operation and outcome carry forward. A withdrawal, restart, confirmed
delivery or the end of the signed visit clears the draft.
Note recovery waits for a pending send and uses the server clock plus elapsed
page time to check the signed visit’s deadline.
The browser checks a returning receipt before showing it. While checking or
recovering from a failed refresh, the page keeps the property header and title
in place without a language control. Hiding the form closes its language sheet
so the guest can retry. A retry keeps the error visible and the button busy,
and repeated taps share one read. A paused check resumes on reconnect.
If a deploy requires a reload, retry first lets the guest copy an open unsent
note before discarding it, even when the first sign of the update is a removed
send action. After a lost send response the page checks the visit again, without
repeating the send. If that check requires a reload, the guest may copy their
text with a warning that delivery is unknown. Only that tab's form supplies
the text, until the rating's signed session ends. The unconfirmed receipt stays
hidden.
Refreshes reuse the document's copy only when the new language and immutable
pack version both match. The session and receipt still come from the server.
“Start over” aborts pending reads before rotating the session and pauses focus
and reconnect reads during rotation. It updates every cached language for this
address and keeps the confirmation visible. It expires the previous cookie
and gives the new session its own cookie name on the same three paths. A
late response can therefore neither replace the new guest’s cookie nor
shorten its recovery period. The server prefers an explicit visit to a
concurrent automatic renewal, then checks signed start times before matching
the newest such session to the requested Portal.
If a rating, correction, withdrawal or restart loses its response, check the
signed visit before allowing another attempt. A confirmed first rating clears
its error before a later correction. A confirmed note withdrawal reports
success even after a lost response. A confirmed change of session
after a lost restart response also signals the old session’s other tabs.
Open tabs showing the same session retire their receipts on a restart signal.
If a refresh returns a different visit, the page listens for that visit’s
restart signal and checks the signed visit again before showing its receipt
or rating form. This covers a restart through another printed address.
All automatic checks leave the current visit and its language alone, including
a retry after a lost response and the check after acknowledgement. If another
Portal is now active, the guest can explicitly reload to return to this one.
A normal refresh renews an expired visit. Verification of a replacement
visit never creates one. Opening a guest page in another tab during that
check starts a fresh check in browsers with BroadcastChannel. A delayed
restart response asks each open guest tab to check its own visit when
another tab has already restarted. The signal carries no guest data. A confirmed end to a visit hides its draft immediately. The page
waits for a pending action and retains a refusal or uncertain result through
later read failures. A confirmed note that finishes after a switch to another
Portal shows only the usual delivery confirmation, without the note text.
Existing responses keep the normal view, correction and withdrawal. Scans and
Linktree taps are unchanged. Legacy schema versions 1 and 2 ignore the switch.

## Invariants

1. Rating is an integer from 1 through 5. The initial response command cannot carry text; eligible feedback is a separate non-empty command capped at 2,000 characters.
2. **Anti-discouragement**: after a durable rating, Google is always first and identical for values 1–5. Private feedback is additive, never an alternative, prerequisite, delay, or replacement for Google.
3. If the Property-owned Google destination degrades after publication, the same first post-rating position shows gentle unavailable copy for every rating. Private feedback and secondary links remain usable, and no stale Google URI reaches the browser.
4. Later Portal edits, rollback, and rating corrections never rewrite captured experience evidence. Historical responses without reliable evidence remain explicitly unsnapshotted rather than inheriting current Portal state.
5. Client-provided channel labels never qualify a scan. Redis and the legacy diagnostic scan row are not qualification authority.
6. The guest-facing response view is a receipt: private feedback text, canonical response/session IDs, tenant/provider IDs, category IDs, and internal consent fields are never returned to the browser after submission.
7. Contact Request purpose and consent are explicit: omitted consent defaults to false, an email or optional name never implies consent or purpose, and phone is not an accepted field.
8. Reads deny Contact Request material at its 30-day deadline even before cleanup. Effective access is limited to the Portal creator, current assigned responsible managers, and AccountAdmins; unrelated Property Managers are not included.
9. Guest media is hard-blocked for the first beta cohort and has no public issuance, confirmation entry point, or persistence model.
10. Raw Guest IP addresses are never persisted. Network pseudonyms are separated by Organization, Portal, action class, UTC day, and derivation version so they cannot become a cross-purpose, global, or durable Guest identity.
11. Signed-session correctness is never replaced by network pressure: session bindings and destination/Qualified Scan receipts remain the dedupe and mutation authorities. Rating and private-feedback admission fail closed when either pressure store is unavailable; qualified-scan observation reports a retryable failure; an approved destination URL remains available when observation fails, without recording analytics.
12. True fail-open observation loss is durable and visible across replicas/process restarts through one global Cache Redis hash: a continuity epoch plus five-minute `scan`/`review_link` counters in a trailing 24-hour window, pruned on every access with a 24-hour-plus-one-bucket key TTL. Coverage and counters share the same evictable unit, so reset/eviction cannot silently remove one counter while leaving evidence that the window is complete. The key, fields, logs, and alerts contain no tenant, Portal, destination, session, network pseudonym, content, or analytics identity. If the monitor is absent, unreadable, reset, or still warming through its first full window, OperationsSnapshot marks `guest.observationLoss` degraded and the alert reports completeness as unknown rather than zero. Private rating is explicitly `not_applicable_durable`/zero here because its canonical response fact and outbox row commit atomically; retryable rating commands are never reclassified as analytics loss.
13. Missing historical lineage fails closed rather than adding a second reading or leaving a stale one.
14. `scan_events` is purged as **row deletes only**: it is the live visit record, and it is physical-drop-blocked, so the rows are guest content and must go while the table must not. No phase issues a DROP or TRUNCATE. The legacy `ratings` and `feedback` tables no longer exist: migration 0157 dropped them (it refuses to run over a row), and guest responses live in the `guest_response*` tables. Current-response consent checks and private-feedback expiry are unaffected.

## Verification

Unit tests stay beside public handlers, response lifecycle, pressure/observation
stores, integrity, reconciliation, retention, lifecycle, and export subjects.
PostgreSQL integration tests cover receipt atomicity, exact deadlines, replay,
withdrawal/reveal serialization, outbox readiness, and tenant fences.

Public Portal UI lives in `page/ui/public-portal/immersive/`; the look and hero
helpers the staff home also uses stay in `src/components/features/guest/public-portal/immersive/`.
`src/contexts/guest/page/ui/public-portal/language-packs/load-guest-copy.ts` loads one immutable template
pack for the selected locale. `guest-copy.ts` in the same folder defines the browser-safe copy
contract; locale module names are plain while stored pack IDs retain their
versions. Frozen copy from snapshot schemas 1 and 2 lives only in test fixtures.
The response phone stories leave feedback validation, rating correction and
withdrawal confirmation open in all six languages for the shared phone-width
and accessibility checks.

Manager relationships are freshly resolved immediately before a Guest operation; the documented cross-transaction revocation interval must be accepted or replaced by a transactional permit before activation.

`portal.guest_contact` stays safety-blocked, and `CONTACT_REQUESTS_ENABLED` is off by default; both must change before a guest can submit or a manager can reveal. The code lives in `contact-requests/` (`contracts.ts`, sealing, authority, repository, lifecycle and the manager screen), the guest form in `page/ui/contact-request.tsx`, the endpoints in `server/contact-requests.ts`. A guest acts only on the response their signed session holds; a manager needs the permission and a current basis (account admin, Portal creator or responsible manager) read fresh at each call; every reveal writes an audit row with the actor, purpose and basis, never the contact. Details are sealed with `CONTACT_REQUEST_ENCRYPTION_KEY` (AES-256-GCM, bound to the organization, Property, Portal, request and response), are hidden from managers 30 days after submission and erased by the daily contact-only purge within a day after, and are erased at once on withdrawal. The purge runs even while scheduled retention is inactive. A guest withdraws through the same signed session as a response withdrawal, so only for up to 24 hours; the form says so. Withdrawal binds to `portal.guest_response` (never `portal.guest_contact`), needs no sealing key, and is journaled in the erasure journal under `guest_contact_request` before the update; the guest erasure replayer repeats it after a restore. Withdrawal and the purge keep working while the switch is off. A manager sees the same 404 for a switched-off feature, a missing request and a foreign response. Turning it on needs the approved guest notice, the Privacy Notice change, the manager handling text and the per-Portal notice evidence in the publication snapshot, which publication does not write yet, so `create` answers `contact_disabled` for every published Portal. Phone stays excluded.

## Retention duties

- **Contact Request material**: hidden from managers 30 days after submission; the
  daily contact-only purge erases it within a day after, whether or not scheduled
  retention is on, and writes the `guest_contact_requests.expired_material` evidence
  row. Withdrawal erases at once and journals first.
- **Session records**: the session binding is deleted once expired; legacy `session_id`
  columns clear a day after each row; destination-action and Qualified Scan receipts
  follow the shared 30-day receipt rule.
- **Network pressure and admission records**: seven days.
- **Visits** (`guest_qualified_scans`, `scan_events`): 24 UTC calendar months, as row
  deletes only. Rating facts follow their `retention_deadline`.
- **Legacy tables**: `ratings` and `feedback` were dropped by migration 0157; no purge
  exists for them.

The operator side is in `docs/operations/runbooks.md` (switch-on of contact requests,
retention duties) and `docs/operations/erasure-journal.md`.

## Own-Organization visits — 2026-11-01 (ADR 0076)

The server excludes a browser signed in to the Portal's own Organization from Qualified Scan, Google-open and Linktree-tap observation. The page and destinations still work. An anonymous browser has no auth lookup. Another Organization's login and an unavailable auth lookup keep the ordinary counting behavior. This changes observation only, never the guest response flow.
