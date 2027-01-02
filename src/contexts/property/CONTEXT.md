# Property — Context

**Audience:** Developers and agents working in `src/contexts/property/`.

## Responsibility

Property management: creation, metadata updates, recoverable lifecycle
containment, Google-binding state, responsible managers, and narrow cross-context
Property lookups.

## Boundaries

- A Property belongs to one Organization. Portal, Staff Participation, Property
  access, Goal, Review, and Guest records retain their own context ownership.
- Integration changes Google binding state only through
  `PropertyGoogleBindingPublicApi`, which the build returns as its own
  `googleBinding` capability and never on `publicApi`. A Property's connection
  reference moves only there, with its binding state, epoch and fact: `publicApi`
  holds no write to it, and Integration never hard-deletes a connection row
  (disconnect redacts it in place).
- Identity supplies membership, role and Property access, which decide
  Responsible Manager eligibility. Responsible Manager assignment is notification
  routing, not authorization or attribution.
- `public-api.ts` exposes read, source-epoch, Google-binding,
  destination, and lifecycle facts; repositories and command stores remain
  internal.
- Export and irreversible lifecycle contributors remain outside `publicApi`.
- A Property server function answers with `BrowserProperty`
  (`profile/browser-property.contracts.ts`), never with the aggregate its use
  case returns. The Google account and location suffixes, the Organization
  connection reference and the review URI stay on the server; the manager app is
  given the binding state and the destination's state and read time (ADR 0050).

## Screens

The Property list and archive and restore screens sit in `lifecycle/ui/`,
Responsible Manager selection in `responsibility/ui/`, and the profile card,
settings and reply language in `profile/ui/`; routes import them from there.
The Google settings page also holds the card "Inbox start"
(`profile/ui/settings/property-inbox-start-card.tsx`), which saves through
`updateProperty`; a Property that was never linked has none.
The Google page is Integration's (`performance/ui/`), reply voice and templates
are Reputation's (`library/ui/`), and the ratings page is Reporting's
(`property-overview/ui/`). The setup wizard and strip are cross-area screens in
`src/components/features/property-setup/`; a few overview files still sit in
`src/components/features/property/`. Screens take other contexts'
server-function signatures as types only.

The list keeps its search, sort and view in the URL. Its counts cover all
visible working properties. Incomplete comparison or setup reads keep their
rows and omit the affected totals. Removed has its own recovery view. A
restore can select eligible review alert recipients without granting access
or changing Portal recipients. Admin fallback alone cannot unlock Restore.

Property details saves carry the displayed profile version, source epoch and
country. The write checks all three because a country edit can leave the
profile version unchanged. The Google response target is organization-wide.
The property override affects only new private feedback handling cycles.

## Model

A Property is the Organization unit under which product work is scoped. It owns
name, slug, timezone, lifecycle state, optional Google binding, a validated Google
review destination snapshot, and effective-dated Responsible Manager history.

A Property stores where its Inbox starts (`inbox_starts_at`) and the answer
that was given about it (`inbox_history`: `30_days`, `3_months`, `12_months` or
`all`). A null line means every review counts. A null answer means "not
answered, and 30 days apply"; it cannot be written back. A Google import sets
the line 30 days back and no answer. `updateProperty` writes an answer and the
server computes its date: 00:00 in the Property's timezone, that many days (30,
90 or 365) before the day of `created_at`, and no date for `all`. Saving an
answer moves neither `profileVersion` nor `sourceEpoch`, a later change of
timezone leaves a stored line where it is, and linking the Property to Google
again keeps both.

Archive is a recoverable in-place transition with a fixed 30-day window. It
preserves stable identity and history while fencing public and provider work.
Restore is explicit; Google disconnect is a separate archived-Property action.
A Property archived and restored with its Google binding untouched comes back
with the same Google review destination, verified under the same pin.

## Runtime

`build.ts` is the composition root. Server adapters resolve current tenant and
permission before calling Property use cases. A Property-owned lifecycle command
store commits state, `sourceEpoch`, revision, responsibility, destination state,
and identifier-only facts atomically. `isPropertyActive` is the request-time gate
used before provider and public Portal effects.

The code lives beside the feature it serves: `profile/` (the Property record:
its repository, mapper, reads and browser shape, the profile update and the
Google binding store with its receipts), `lifecycle/` (archive, restore, the
transition store, erasure and rights contributors) and `responsibility/`
(Responsible Managers, eligibility and member offboarding). Each port sits
beside its implementation as `<store>.port.server.ts`.
A Property's fields are listed once, in `profile/property-mapper.server.ts`:
reading a row, writing one and the columns a patch may set all derive from that
list, and a field added to `Property` does not compile until it is listed there.

The server functions retain their paths and validators and use
`shared/commands/command.server.ts` for the common request shell. Property owns
the action, target Property, error/status mapping in `server/property-shared.ts`
and browser DTO. Unexpected failures carry an opaque message and a request ID;
their cause remains on the server.

Organization closing suspends active Properties without deleting them. Purge runs
only after every owning context has supplied readiness receipts; restrictive
foreign keys deliberately stop cross-owner deletion.

## Invariants

1. Property slugs and canonical GBP location suffixes are unique within an
   Organization. Two Organizations can hold the same Google location, so the
   one lookup by location alone (`listByGbpLocationId`, for a verified Google
   notification) answers with every Property that holds it, in a fixed order,
   and never with a single arbitrary row.
2. Only `verified` Google review destinations may be rendered; `awaiting_refresh`
   and `unavailable` fail closed.
3. Destructive Property deletion is unreachable from the normal product in beta. The legacy `deleteProperty` server boundary fails closed before lookup, purge, provider fencing, or durable writes; `property.delete` maps to the permanently blocked `property.erase` capability.
4. Archive mutates the existing Property row in place, records the initiating AccountAdmin/reason/deadline, increments `sourceEpoch`, fences the Google review destination as `awaiting_refresh` when one is held (the URI and its pin are kept), and co-commits the content-free `property.archived` fact. It never deletes the Property or a dependent row.
5. Only an archived Property inside its original recovery window may be restored through the normal product. Restore revalidates at least one current eligible Responsible Manager, increments `sourceEpoch`, co-commits `property.restored`, and reports whether Google reconnection is required. It does not silently reconnect or resume provider work that current binding authorization still denies.
   The manager check runs before the transition's transaction, so the transition is fenced on `responsibleManagerRevision` as well as on `sourceEpoch` and `profileVersion`. A release or a save of the managers that commits after the check moves the revision under the Property's row lock, and the Restore is refused with `stale_property`: a release of an archived Property raises no notice (invariant 10), so a Restore committed over it would bring back an active Property with a gap nobody was told of. Asked again, Restore answers `property_restore_not_ready`. A release that commits after the Restore finds the Property active and announces the gap itself.
   Restore returns a fenced destination to `verified` when, and only when, the Google binding is still `active` (`googleReviewDestinationStateAfterLifecycleTransition`). Nothing re-reads it from Google and nothing has to: every binding change (disconnect, relink) moves the binding off `active` or replaces the destination, so an `active` binding still holding a fenced destination is the same binding (connection, account, location) that destination was accepted for. The URI and its pin are unchanged, so a Portal published against it offers the Google action again without republishing. Under any other binding the destination stays `awaiting_refresh` until a relink accepts a new one, and a Property with no destination keeps none.
6. Property Google disconnect is a separate, idempotent action available only after Archive. It changes only the Property-owned binding generation and destination readiness; the Organization Google connection, stable Property identity, provider suffix history, and retained managerial data remain intact. Permanent erasure is not part of this action.
7. An expired recovery window leaves the Property archived for support handling. There is no automatic purge and no product hard-delete path; permanent erasure
   is the owner's manual rights request (`docs/operations/rights-requests.md`),
   which turns the Property into a content-free `purged` tombstone.
8. A Google review destination is accepted only from provider discovery/import,
   restricted to approved HTTPS Google hosts, and pinned to the binding generation.
   It carries no age limit and there is no background refresh: the destination
   read at import or relink stands until the next relink. A Property imported
   while Google returned no review URI is `unavailable` and stays so, through
   Archive and Restore too; only a relink asks Google again, and that is
   Archive, Disconnect, Restore, then the Google import (Disconnect needs an
   archived Property and the import relinks only an active one).
   `awaiting_refresh` is therefore a hold, not a refresh under way: Restore
   lifts it for a Property that is still linked and a relink replaces it, and
   on an active Property it means Google was disconnected. No manager surface
   may say the link is being refreshed or will clear by itself. A Portal is
   published only against a `verified` destination, so the Property's Google
   card and the Restore result say, for every state short of it, that
   publishing is blocked or which step brings the link back.
9. Disconnect preserves the last destination only as `awaiting_refresh`. That state is not a public rendering authority.
10. Property creation never infers a Responsible Manager from the creator. Losing
    all eligible managers records `responsibilityNeededSince`; no replacement is
    guessed and offboarding is not blocked. Only an active Property also raises
    `property.responsibility_became_needed`: an archived one needs a manager to
    be restored, not an urgent notice (ADR 0052).
    Removing a member releases their Property responsibilities from
    `identity.member.removed` (`property.on-member-removed`), the fact every
    removal path records with the membership delete. Eligibility is asked at
    delivery, so a member invited again in the meantime keeps what they may
    hold.
    The assignment panel keeps eligible recipients whose directory entries have
    yet to load. A manager needs a visible name or email before their selection
    can change. Edits to other recipients retain the saved choices.
    A save of the managers reads eligibility twice: before its write, and again
    once the write has committed. The first read is not under the write's lock,
    so a removal, role change or lost access that commits in between is seen by
    neither that read nor a release that ran before the assignment existed.
    Whichever of the two commits second is therefore followed by a check that
    sees the other: the save's second read, or the release from the fact (after
    a removal) or the reconciliation (after a role or access change). A manager
    the second read finds no longer eligible is released with reason
    `manager_became_ineligible`, the gap is recorded and announced with no actor
    left out, and the save answers `responsible_manager_ineligible`; the rest
    of the selection stays saved.
11. Responsible Manager history is owned by the Property aggregate. The manual rights request deletes it with the Property's tombstoning; normal product actions cannot erase it.
12. `verifyPurgeReadiness` fails closed while any Property is still `active` or
    `disconnecting`.
13. Portal and Guest rows RESTRICT Property deletion until their own purge receipts
    exist. It is never converted into a cascade that erases another owner's rows without that owner's receipt.
14. A Property update writes only the columns the request changes, and answers
    and records `property.updated` from the row as committed. The country is no
    exception, although the Profile form sends it with every save: a country
    that repeats the stored one is left out, so a save that changes nothing
    writes nothing and records no fact, and the source the country was recorded
    under stays as it is. A country or a timezone the manager does change is
    recorded with source `tenant_confirmed`, the one source Reporting's setup
    facts accept for either. The old and the modern name of one zone
    (`Asia/Calcutta`, `Asia/Kolkata`) are the same timezone: saving one over the
    other changes nothing. The request reads the Property without a lock and
    its fence covers the Google binding (`sourceEpoch`) and the name and
    timezone (`profileVersion`) only, so a slug, reply language or country
    repeated from that read would undo another admin's save of it. A save that
    read the Property before a rename or timezone change committed is refused
    (`stale_property`); two saves of the same other column are last-write-wins.
15. The Google primary category (`googlePrimaryCategory`, with the instant it was
    read) is the display name Google reports for the location, kept in the form
    `normalizeGooglePrimaryCategory` gives it. It is a vocabulary hint for review
    analysis and never a venue type: no manager surface shows it, nothing filters or
    gates on it, and it is not exported. Create stores what discovery read; a
    relink stores the one it read and keeps the held one when it read none, so a
    missing answer never erases a hint. Disconnect clears the category and its read
    time in the binding transaction, so a reconnect starts with Google's new answer.
    AI result erasure clears both in its transaction too; an epoch-only reanalysis
    keeps them. Account-level disconnect clears hints for Properties bound to that
    connection too, through `shared/db/google-primary-category-purge.ts`; a lapsed
    connection keeps them. Both public disconnect commands repeat local cleanup on
    retries without another lifecycle fact. For a new write, create and relink
    lock and verify the importing admin's membership, the active connection
    at the approved lifecycle and access versions, then the permission version
    before locking or inserting the Property. Relink uses NOWAIT for the Property
    lock so a role change can finish while the import retries. A reconnect
    cannot authorize an old import.
    Like the review destination it has no
    periodic background refresh. Account reconnect requests a recoverable outbox
    refresh of the locations still bound to that account; its callback succeeds
    independently. Property restores their categories only while the connection
    lifecycle/access and the binding/profile versions still match, and no erasure
    cleared or superseded the original refresh request. Reconnect records its
    event identity with each bound Property in the connection transaction;
    erasure clears it. The same request identity fences every redelivery. A missing
    category leaves the hint empty after disconnect. It moves no `profileVersion`,
    `sourceEpoch` or AI epoch.

## Verification

Unit tests stay beside domain rules, use cases, server contracts, public APIs, and
responsibility/lifecycle behavior. PostgreSQL integration tests cover command
atomicity, source-epoch fences, archive/restore/disconnect, denied deletion,
closure readiness, restrictive purge order, export, and replay.
`lifecycle/archive-restore-google-destination.integration.test.ts` runs Archive,
Disconnect, Restore and relink as the product does and asserts what Portal
publication and the guest page are then told about the Google destination.
`profile/update-overlap.integration.test.ts` overlaps two Property saves and
asserts that neither undoes the other.
`lifecycle/restore-manager-fence.integration.test.ts` releases the last
Responsible Manager between Restore's check and its commit, and after it.
`profile/google-category-disconnect.integration.test.ts` exercises both public
disconnect retries and overlaps create/relink publication with account disconnect
in both transaction orders, including receipt replay after cleanup.
