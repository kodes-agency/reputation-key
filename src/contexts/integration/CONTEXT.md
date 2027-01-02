# Integration — Context

**Audience:** Developers and agents working in `src/contexts/integration/`.

## Responsibility

Owns Google OAuth connections, governed provider access, opaque property-import
discovery, the durable v2 import lifecycle, live Business Profile Performance
retrieval, and Pub/Sub subscription management.

## Boundaries

- Property state changes cross only `PropertyGoogleBindingPublicApi`; Integration
  does not construct or insert Property entities directly.
- Browser DTOs and durable events never expose provider account/location
  identifiers. Access tokens are encrypted at rest and never logged.
- Browser consumers use the Integration public API for provider-content clearing,
  view-epoch guards, stale-completion outcomes, and expiry delays; feature
  components do not redefine that policy.
- Performance data is live-only and Property-scoped; the base Dashboard does not
  depend on provider availability.
- Organization export answers what state the Integration is in, never what Google
  told RepKey. Export and lifecycle contributors stay outside `publicApi`.

`provider/google-client.server.ts` owns the shared provider-call stages: credential
liveness, request-bound permits, one refreshed 401 retry, response parsing and
error classification. The governed egress gateway performs fetch and Redis-backed
admission. Composition imports the provider construction helpers through `build.ts`.
Refresh reauthorizes the same scope and acquires a new permit; a refused
retry preserves the first call's answered evidence. Feature adapters retain their
provider schemas and product-specific error mappings.

Before clearing an account's push setting, notification management reads other
active connections and their Property bindings through the named read seams.
An active binding in any Organization retains the setting; a failed read refuses
the clear, as does exhaustion of the 1,000-read budget. Retained accounts report
`account_still_bound` as not cleared, so lifecycle evidence cannot claim they
stopped. Disconnect still finishes locally.
An account-scoped PostgreSQL advisory lock orders the usage read and provider
clear against subscription attempts in every process. Contention leaves the
import follow-up owed for retry; provider calls hold no database transaction.

Review list, head, single-review reads and reply writes all use this client.
The single-review read keeps a 30-second deadline and treats an answered 404 as
not found only after rechecking authorization. Late responses are scrubbed;
timeouts retain unknown dispatch evidence. The Review parser owns resource
binding, reply moderation and translation handling. Opaque cursor uses are
released only on explicit not-sent evidence; ambiguous reply writes remain
readback-only recovery.

## Model

A GoogleConnection owns encrypted credentials and the verified Google OIDC
subject. Discovery normalizes bounded provider pages into durable
`google_import_discovery_records` rows, found only through opaque references, for
at most 24 hours. A confirmed import creates one durable import and
per-location checkpoints in one transaction. The import is the browser-visible
job; the checkpoints are what workers claim.

`imports/import-store.server.ts` implements the store on `google_imports` and
`google_import_items`. It commits the import, all checkpoints and the dispatch
fact together; preserves claim, retry and receipt fences; derives progress with
grouped item reads; and releases retention facts for every item before the
whole import cascade in one transaction. Its 30-day clock starts when the whole
import first becomes terminal and retries never renew it. Query indexes cover
parent reads, recovery appointments, expiry, retention and lifecycle scopes.

The import lifecycle cancels by connection, user or one request, and its
maintenance surface is `inspectBacklog` and `sweep`. Organization-wide and
Property-deletion cancels, per-scope and per-request inspection and the
operator request cancel were removed as unused; `property_deleted` stays a
stored outcome.

Connecting or reauthorizing locks the initiator’s current AccountAdmin
membership before writing the grant. A departure or revocation records the
fenced lifecycle version on the reauthorization fact. Delayed delivery and
retries cancel imports and delete discovery records only through that version,
even when another admin has since reauthorized. Connector departure and
provider revocation use the same recovery guidance whichever worker finishes first.
Removal cleanup still sweeps imports when the user has rejoined, including
work on a different admin's grant. Each batch preserves only work authorized
under the current admin's permission version. Scrubbed items cannot fence a
new import that still has other items in progress.
Reconciled successes keep their destination Property link.
Discovery holds the scope lock through publication. User cleanup keeps
references only for a current admin's active permission version.

The earlier import tables (`gbp_import_requests`, `gbp_import_request_items`
and `gbp_import_sagas`) are gone; history in them was not copied.
The public-command acceptance and recovery suites in
`src/shared/architecture/google-import-store-*.integration.test.ts` run against
the store, including large selections, receipt recovery and retention. The
checkpoint suite there proves concurrent completion and atomic retention
release. The stored enum contracts keep their `google_import_v2_*` names.

The worker job is `import-gbp-property-item`.

Each active item has a durable recovery appointment. The minute sweep reserves
at most 100 due items with `FOR UPDATE SKIP LOCKED` and advances their
appointments before attempting work. Pending redispatch preserves the dispatch
epoch; claim release, takeover and manual Retry advance it. Every acquired claim
spends one of the revision's five PostgreSQL-held attempts, independent of queue
delivery counts. Expired or exhausted work returns through the item processor
for receipt reconciliation and its existing follow-ups. Item failures defer
only that appointment and do not abort the page. An item past its effect deadline
ends as retryable `temporarily_unavailable`. Retry opens fresh discovery and asks
the manager to confirm the Google location again; confirmation creates a new import
with a new deadline rather than extending or executing the expired work. Before
the deadline, Retry preserves the existing revision and replay fences.

`imports/import-claims.server.ts` owns the stored authorization columns and
reconstructs the frozen vector for item reads. An effect holds its item claim
lock and a root key-share lock, allowing sibling claims and effects to proceed.
Transitions serialize on a root no-key-update lock before the item lock; closure
locks roots for update before connections, so the nested Property effect can
finish its connection authority check while closure waits. Inside that Property
transaction and during discovery publication, lock the initiating admin's
membership, the connection and then the frozen permission version. A
demotion can hold the permission row first while granting Property access.
The final lock uses NOWAIT so a busy row releases the transaction for retry.

`imports/import-completion.server.ts` owns every terminal transition,
including lifecycle and isolated restore. It locks the import and then the item
before reading the Property receipt through Property's transaction-aware API,
fixes Review's history cutoff before success, scrubs routing state and starts
the import's retention clock once its last item is terminal, in that
transaction. Receipt failures leave the recovery appointment intact.
Completion rechecks the grant before storing a policy denial or access change.
An importer who rejoins before delivery gets the same reconnect guidance from
either departure handler or the worker. Explicit cancellation and isolated
restore keep their own outcomes. Revocation cleanup targets only items covered by its original lifecycle
cutoff. A newer active grant changes their outcome to `authorization_changed`.
After a failure the connection identifier is scrubbed. Progress offers both a
connection check and a fresh import in case access has already been restored.

Three independent `property.google_binding.changed` consumers initialize the
conditional public name, assert notification subscription desired state, and admit
initial review sync. Only facts explicitly marked for these follow-ups are eligible;
retained unmarked facts are acknowledged without repeating finished imports.
Before completing an unfinished item with a committed receipt, recovery asks
Property to preserve a marked fact in the same transaction. Existing marked facts
are reused; an unmarked fact's acknowledgements cannot settle the recovered work. Each
checks the current binding epoch. Failed effects leave
no acknowledgement. Review persists one initial run identity before enqueue and
acknowledges after its worker commits snapshot progress or records the terminal
retry schedule. Failed initial admissions reuse their run so binding redelivery
preserves Review's backoff, including the day-long cap pause. Binding facts with
missing acknowledgements remain retained after import completion and enter durable
outbox delivery even after exhausting the legacy redelivery budget. Failed
executions follow the delivery ledger's retry schedule and remain visible for
operator repair if quarantined.

A Property Google binding remains Property-owned. Business Profile Performance is
returned with source/retrieval metadata and never persisted.

The Google page's periods and its change rule are pure domain (ADR 0050 §10, as
amended 2026-12-01), now shared with every page that reads one period: the
planner (`#/shared/domain/period/period-plan`), the vocabulary, the address and the
change rules (`#/shared/domain/period/`) hold the logic, and what is Google's is its
profile, `GOOGLE_PERIOD_PROFILE` (confirmed yesterday, 18 months back).
`domain/google-performance-period.ts` binds the planner to that profile: a
preset of whole weeks or a calendar month, its comparison (the period before,
the month before, or last year; or off, while the Compare switch is off, the
default), what to ask Google for, and `LOOK_BACK_MONTHS`,
how far back it may ask. `domain/google-performance-change.ts` works out every
change once, on the server: totals for complete windows, matching day positions
otherwise, no percent against zero, and the 2·√(a+b) noise line that only
greys a change and keeps it out of a headline (`countChange`). The address is
`#/shared/dashboard/google-performance-search`, the shared period address under
Google's names.

Who asked for an import stays here. The import request rows are Integration's
alone, so the public API answers one identifier-only question about them:
`imports.findInitiator(organizationId, propertyId)` — the initiator of the
FIRST import that produced a Property, so a later relink does not take credit
for the history the original brought in. Feed addresses the import-finished
notice with it (ADR 0046, amended 2026-09-24). `null` is a normal answer: those
rows are purged 30 days after the import becomes terminal, and the notice falls
back to the Property's responsible managers.

All of `publicApi` is Integration's request surface (`docs/standards.md` §3.1):
`connections`, `oauth`, `imports` and `performance` are what Integration's
server functions and the Google OAuth callback route call. Its exceptions to
that section's rules:

- `oauth.getAuthorizationUrl` does not authorize its caller. Its one caller,
  the server function in `server/google-auth-url.ts`, asks the policy for
  `integration.manage` and passes the user, Organization and session it
  resolved.
- `oauth.redeemState`, `oauth.admitPreState` and `oauth.admitResolvedTenant`
  are edge controls of the callback, not commands: the state-handle redemption
  and the two abuse budgets, published as they are. The callback route
  (`src/routes/api/auth/google/callback.ts`) runs them before it calls
  `connections.connect` or `connections.resume`.
- `imports.findInitiator`, described above, is a store read published as it
  is and the one member another context reaches: the composition root fills
  Feed's import-initiator port from it. It takes no caller and answers by
  identifier only.

## Runtime

`build.ts` is wiring only: it calls the feature runtimes below, passes them to each other
(only the disconnect hooks are late-bound) and assembles the public groups.

- `connections/connections-runtime.server.ts` builds connection storage, the OAuth
  adapter, token encryption, token refresh, the OAuth state and callback gates, and
  the connect, resume, disconnect, list and departure commands. Disconnect and
  departure take the notification unsubscribe and the import cancellation as hooks,
  because those runtimes are built later.
- `connections/notifications-runtime.server.ts` builds the governed notification
  executor and adapter and the subscription management, backfill and daily
  reconciliation. Its authorization authority comes from the review-sync runtime,
  which is built first.
- `connections/connection-usage.server.ts` matches the caller's visible properties
  to Google accounts in the same organization. Settings shows the property name
  and binding state without exposing provider keys. A removed property whose
  Google link was disconnected is left out until it is restored.
- `connections/ui/` holds the connect button, the account selector and the settings
  connection row with their stories and tests.
- `imports/import-runtime.server.ts` builds the import lifecycle, item processor,
  discovery and transaction around one import command authorizer.
- `performance/google-performance-runtime.server.ts` builds live Performance:
  authorizer, single-401-refresh provider read and lease. Nothing is stored; it is
  off unless the binding API, executor, content authority, principal keys and
  lease service are all present. It also owns
  `GOOGLE_PERFORMANCE_LIVE_DEPENDENCY_DESCRIPTORS`, which the architecture test
  checks against the real call site.
- `review-sync/google-review-sync-runtime.server.ts` builds the governed Google
  review API, the push-target resolver and the system authority the notification
  path shares with review sync.

Each feature folder holds its own ports, adapters, stores, jobs and consumers:

- `connections/` — OAuth and credentials (the token provider, refresh, encryption
  and refresh coordination); the connect, resume, disconnect, list and departure
  commands and their stores; the callback abuse gate and quota counter; provider
  recovery. It also holds Pub/Sub subscription management: `manage-notifications`,
  the daily reconciliation and its job, the account store, the notification
  authorizer and the topic config.
- `imports/` — discovery and its authorization; the transaction, replay, lifecycle
  and processor; the claim reaper and the item and reaper jobs; the
  queue; the durable discovery reference store; the dispatch and
  authorization-invalidation consumers; the binding follow-up and category-refresh
  consumers.
- `performance/` — the authorizer and snapshot, the live read, the report, the
  lease, the adapter and parser, and `contracts.ts`. The V2 read
  (`createGetPropertyGooglePerformance`) plans the period, sends one Google
  request (the current window alone when comparing is off, the default), or two
  together for last year (the comparison gets the time left
  minus 3 s and fails alone), and `google-performance-comparison.server.ts`
  composes the V2 report in request memory. Google answers dates before its
  history with zeros, so a leading run of days on which every metric is zero
  is a gap in each window, and a window of nothing but zeros has no figures.
  A change compares only finished dates: a recent day without views is left out
  for every metric, although an action Google sent for it stays in the totals.
- `provider/` — `google-client.server.ts` and its port, `contracts.ts` (the route
  and result contract), the authorization vector, the Property authorization read,
  the content authorizer and check, the active-member authority and the resource
  suffix.
- `review-sync/` — the sync and publication authorizers; the review API adapter
  with its error, page, cursor and moderation parts; the cursor store; push intake
  (`handle-gbp-notification`); the receipt and reference stores; the push dispatch
  consumer.

Server code is `*.server.ts`, and what the browser imports is a feature's
`contracts.ts` or `<name>.contracts.ts`. Server functions stay under `server/`. Only these stay in
`application/`:

- `google-import-contract.ts` and `dto/google-import.dto.ts`: browser screens
  reach them, and bootstrap or a shared test helper imports them.
- `google-authorize-request.ts` and `use-cases/gbp-subscribe-backfill.ts`: operator
  scripts import them.
- `oauth-state-handle.ts` and `oauth-callback-input.ts`: the Google OAuth callback
  API route imports them.

Dispatch evidence and recovery stay in the import stores and the claim reaper:
the dispatch consumer is registered by `build.ts` through the outbox registry.

`imports/google-import-command-authorizer.server.ts` reauthorizes import provider
calls against current membership and command authority after a credential refresh.
`provider/google-authorization-vector.server.ts` owns vector construction and the
comparison that permits only the credential generation to change.

Provider calls require a current connection, capability approval, execution
permit, quota admission, and generation checks. Admission acquires Redis in-flight
capacity, then quota, then starts the permit; a refused permit keeps its quota
charge until the bucket refills. Admission and egress share a local handle
rather than a signed Redis grant.
Completion retries only bookkeeping and preserves the provider response; the
permit sweep and Redis lease expiry settle leftovers. OAuth exchange, refresh,
revoke, notification, import, Review fallback, and recovery execute through the
shared Google client and governed routes. Credential operations have no direct
transport path; missing executor or authorization refuses the call. JWKS retrieval
remains the sole direct public-key trust read. Durable outbox dispatch is always
on; worker boot fails when delivery dependencies are unavailable.

`domain/google-call-error.ts` owns provider error codes and normalizes dispatch,
HTTP status, allowlisted Google refusal status, and retry hints. Import,
Performance, notification and Review boundaries map those facts to their existing
product errors. The reachable GBP Error tag and `kind` alias remain compatible;
neither a retryable code nor missing evidence proves a write was not sent.

The import, Performance, sync and publication authorizers share vector fields
with the transactional content resolver. Sync and publication share the
tenant-scoped binding and connection read; Performance keeps its interactive
scope, connection and content checks separate. Token access is bracketed by
authority checks; a routine refresh may advance credentials, but changed tenant,
member, Property or connection authority is refused. Permit admission checks
again and the SQL start predicate remains the final send fence. Notification
management retains its own system principal through the sync authorizer.

GBP push is desired state per Google account: each account bound to an active
Property publishes to `GBP_PUBSUB_TOPIC`. Import follow-ups reuse successful
verification of the same configuration for up to 24 hours across processes,
checking each distinct account once. Failed or uncertain writes and disconnects
invalidate that verification. The daily
`reconcile-gbp-notification-subscriptions` job re-asserts accounts oldest attempt
first, persisting progress before each attempt, including failures, so bounded
runs advance across restarts. It checks current Organization policy and reads each
account's setting first, writing only on a difference, so accounts imported
while push was off or broken and a changed topic converge without an operator.

A push names an account and a location, and no tenant. A location is unique only
within an Organization, so it is handed to every Property, in any Organization,
whose current binding is `active` on that account and location, each under its
own Organization, connection and source epoch. A Property that holds the
location through another account, or whose binding is no longer active, gets
nothing from it, and nothing of one tenant reaches another. The message's
receipt decides a redelivery once for all of them; each Property handed the push
gets a receipt row and an identifier-only handoff fact of its own, committed in
that one transaction. The handoff fact's `occurredAt` is the acceptance time:
the dispatch consumer carries it, with the notification kind, into the targeted
fetch job as `acceptedAt` and `notificationKind`, so Review's push health ledger
judges a push by when Pub/Sub accepted it and not by when the job ran. Receipts
still hold no Review identity.

The callback preserves one encrypted provider response behind a leased,
server-generated exchange-attempt identifier. Refresh uses a renewable Redis
single-flight lease and credential-generation compare-and-swap. A refresh Google
refuses for good (`invalid_grant`) moves the connection to `reauth_required`
under that lease, fenced on the lifecycle and credential generations the
refresh started from, and commits
`integration.google_account.reauthorization_required` (cause `provider_revoked`)
in the same transaction. `invalid_client` and `unauthorized_client` name
RepKey's own client configuration, not one grant, so they stay a retryable
`token_refresh_failed` like 5xx answers, timeouts and coordination denials. Disconnect erases
the local binding before gateway dispatch and reconciles ambiguous outcomes
without resending the token.

## Invariants

1. Import discovery data is bounded per provider page and by a 24-hour absolute deadline. It is stored as durable records keyed by a keyed digest of the opaque reference the browser holds; normalized rows grow linearly without a fleet-total cap and expired rows are swept.
2. A confirmed selection has no product-level 100-item cap. One transaction persists the replay-safe import, every item checkpoint, and one identifier-only dispatch fact.
3. The `integration.google_account.disconnected` fact names the admin who
   disconnected (`userId`, identifier only). It is null when the recovery
   reconciler completes an attempt it cannot attribute, and on facts recorded
   before 2026-09-24. Feed reads it to leave that admin out of the notice it
   sends the other AccountAdmins (ADR 0046).
4. Browser status, retry, and cancellation address the import. Partial item completion remains visible rather than being rewritten as all-or-nothing success.
5. Every credential-bearing Google operation executes in this deployment; there is no credential home or routing directory.
6. Discovery reads Google's output-only `metadata.newReviewUri`, validates it against the approved HTTPS Google-host policy, and hands it to the Property binding effect. It is never manually entered by an administrator. Discovery also reads the location's primary category (`categories.primaryCategory.displayName`); the import item carries it, in the form `normalizeGooglePrimaryCategory` gives it, from the claimed candidate to the Property the effect creates or relinks (`google_import_items.google_primary_category`, scrubbed with the item's other provider state). It is left out of the replay digests, so a category Google moved between two attempts of one request is not a conflict. The review adapter likewise reads each review's output-only `reviewReplyUrl` and keeps it only as `https://business.google.com/n/{the review's own location}/reviews/{token}` (`normalizeGoogleReviewReplyUrl`); anything else, of any type or length, is null and counted (`reviews_reply_url_refused`, a count and the route, never a value), and never fails the page. The schema stays non-strict. It also reads each reply's output-only `reviewReplyState` and `policyViolation` (Google's moderation of the reply) as `unknown` values, maps them to a closed type in `review-sync/google-review-reply-moderation.server.ts` (an undocumented state is `unspecified`, a code that is not an enum word is `UNKNOWN`, the code is kept only when `REJECTED`) and counts them per read (`reviews_reply_moderation`, `reviews_reply_moderation_unknown`: counts only, never a value or reply text). Nothing decides on them yet (Review CONTEXT, Model).
7. Production credential-bearing Google adapters have no direct-socket escape hatch. OAuth exchange/refresh/revoke, account and location discovery, notifications, and Review fallbacks fail before network access unless a governed executor owns the route; fixed-origin JWKS retrieval is the only current non-credential direct trust read.
8. `GOOGLE_PROVIDER_ROUTE_POLICIES` in `src/shared/google-provider-control/route-catalogue.ts` is the exhaustive executable authority for every provider route, its fixed production origin, method, size limits, and quota policy ids. A new route cannot compile without an explicit route-policy decision.
9. The browser can supply only the one-use code and opaque state; it never supplies PKCE verifier or token material to a general server function.
10. A bound callback replay carries no code verifier and can only claim that preserved response; it never re-exchanges the provider code. Claims use a 30-second lease, ciphertext expires after ten minutes, and every terminal path erases it. The five-minute provider-recovery sweep bounds abandoned ciphertext retention and records an unpreserved started exchange as ambiguous.
11. Provider success, provable not-sent, and ambiguous outcomes commit with local token/subject redaction; an elapsed attempt reconciles the linked permit and never sends the token again. An elapsed attempt whose connection has already moved on is closed with that outcome, without redaction or a fact of its own. The attempt window is 60 seconds and the same five-minute sweep bounds crash recovery. Neither route may fall back to a direct credential socket.
12. Coordination ambiguity denies the refresh before credential decryption or database mutation.
13. Lifecycle `prepareClosing` stops provider effects and deletes nothing. `verifyPurgeReadiness` is read-only and fails closed while credential, work, attempt, operation, or discovery evidence remains live. The closing evidence counts a connection's notification subscriptions as stopped only when every bound account's setting was cleared and read back: the notifications unsubscribe answers with an outcome, and a refusal or a connection with no account to target is recorded `not_sent`, a provider failure or a partly cleared connection `ambiguous`. Closing redacts the refresh token in the same transaction, so a subscription counted as stopped could never be stopped afterwards.
14. An Organization that never connected Google answers `no_data` — affirmative evidence, never an omitted contributor.
15. A `reauth_required` connection is never refreshed, and no sync, reply, import or Performance authorization admits it; only a fresh consent (reconnect) returns it to `active`. Credential refusals (the active-connection token provider and the refresh) say `reauthorization_required`, not `connection_disconnected`, and the review API adapter reports a reply refused for it the same way. The import and Performance authorizers keep their own refusal codes (`authorization_denied`, `connection_unavailable`, `reauthentication_required`). The review-sync authorizer says `connection_unusable` for a connection that is bound to the Property but not usable (status other than `active`, a credential use state other than `active`, no `business.manage` scope, or a refresh that learned Google refused the grant), and keeps `authorization_denied` for a refusal of a connection that IS usable (the permit vector changed, the content posture denied the call, or no such connection was found) and `runtime_unavailable` for a token provider failure that does not say the connection is unusable (a refresh that lost its credential fence, a transport error). The code is what lets the Review sync jobs end quietly, with no retry, dead letter or Sentry error, because the reconnect notice is already the signal (Review CONTEXT, sync-property-reviews); every other consumer of the sync authorizer's codes treats `connection_unusable` as it treated `authorization_denied` before.
16. A local disconnect is idempotent and never takes a row from a governed revoke. A connection an overlapping disconnect already finished repeats local category cleanup and source-content purge, with no provider cleanup or second `integration.google_account.disconnected` fact. A cleanup-only retry checks its disconnected lifecycle under the command lock; a reconnect that committed first refuses that retry before cleanup or purge. Property binding publication takes a connection share lock before its Property lock and rechecks active authority; disconnect serializes with it and clears every committed category. While a `disconnecting` connection's cleanup window is open, another disconnect is refused as in progress (`invalid_transition`); once the window has closed it finishes locally. A requested disconnect is not fenced on the credential it read, so a refresh that commits meanwhile cannot make it fail. A reconnect commits only against the exact lifecycle, access and credential versions its OAuth ceremony was approved for, and otherwise fails `oauth_failed` with nothing written. The committed connection fact drives a recoverable outbox refresh of bound locations through governed Google discovery; reconnect and reauthorization callbacks succeed without awaiting it, and completed callback replay makes no provider read. Provider failures and import-capability refusals leave the refresh without a receipt for later delivery. Property restores category hints under connection lifecycle/access, binding/profile and erasure fences: a purge after the original request wins even on redelivery. Missing categories never resurrect the cleared hint.

17. A review sync page token lives behind an opaque cursor ref with a replay bound of ten sends to Google (`review-sync/google-review-cursor-store.server.ts`). The adapter redeems before the call, because the gateway admits the exact request, and releases the redemption when the call never reached Google (dispatch `not_sent`: a quota or permit refusal). A dispatched Google 429 or 5xx, or a transport failure after `fetch` (`unknown`), keeps its use. A quota wait of any length therefore spends nothing; before 2026-10-18 each refusal spent one and the sixth failed the run as `cursor_failure`.
18. The cursor store keeps nothing across a restart (ADR 0050), so a deploy that restarts google-provider-redis drops the cursor of every review sync run then in flight. A `cursor_not_found`, from a redeem or from publishing the next page under a parent that is gone, carries when the store started (`INFO server` uptime, `startedAtMs` on the provider-ephemeral store), and the `reviews_cursor_rejected` warning logs it as `storeStartedAt`. The snapshot run ends as `cursor_lost` when the store started after the run did, and the sync job starts a fresh run at once with no coded failure, retry or dead letter. A store up since before the run began, or one that cannot say, leaves it `cursor_failure`, which fails loudly as before.
19. `reviews.list` has a head variant, `readReviewsHead`: page 1 only, `pageSize=50` with an explicit `orderBy=updateTime desc` (the route's one allowed ordering, a literal in the strict descriptor schema, `review-route-descriptors.ts`). It uses the same authorizer, route and `google-reviews-v1` lane as a list page but publishes and redeems no cursor and takes no run id; Google's `nextPageToken` is reduced to `hasMore` and dropped. A page whose `updateTime` values are not non-increasing, or that lacks one, comes back as `order_violation` and is never returned as reviews. The catalogue version is `2026-12-01` for it; admission refuses a permit from a different catalogue version.
20. `getReview` takes an optional `lane: 'priority'` and passes it to the `reviews.get` descriptor, which then draws on `google-reviews-priority-v1` instead of `google-reviews-v1` (30 a minute per connection and its own project bucket, sized from Q in `quota-coordinator.ts`). Any other lane value is `invalid_request` before the executor. The permit stores the policy, and admission accepts only the route's closed list (`googleRouteQuotaPolicyIds`). Only the five reads named in `src/shared/architecture/review-priority-lane-callers.test.ts` ask for it; scans, head checks, imports and reminders stay on the bulk lane.

## Verification

Unit tests stay beside OAuth, connection, view-lifecycle, import, Performance,
provider-route, worker, and public-boundary subjects. PostgreSQL integration tests
cover exchange preservation, permits, generations, imports, cancellation, replay,
closure, export, and purge. Redis tests cover renewable refresh leadership,
ownership proof, backoff, and ambiguity denial. Executable inventory tests pin
every production provider route and forbid direct credential sockets.

`src/shared/architecture/google-import-store-*.integration.test.ts` exercise
`integrationPublicApi.imports` through the composition root against PostgreSQL with
fake provider and queue transport. Its shared fixture builds the application
container with the production authorizers, discovery store, Property receipts,
worker recovery and lifecycle sweep. It covers stale authority, request replay, bounded crash
recovery, claim races, scoped discovery, partial success, cancellation and retention.

Reputation's `content/disconnected-content-expiry.integration.test.ts` covers
disconnect and provider revocation without renewing content clocks, retention
before the deadline, and expiry erasure with stable identity and manager text
preserved. The critical disconnect workflow also checks retained content after
publication stops and after a repeated disconnect.
