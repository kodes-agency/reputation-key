# Identity Context

## Scope

Identity owns authentication, sessions, Organizations, memberships, invitations,
Property access grants, lifecycle/export authority, and the People model. People
covers Staff Participants, effective-dated Property participation, optional login
links, and Portal performance attribution. Better Auth remains an adapter
(`members/auth-identity.adapter.server.ts`); no other context reads its tables
directly.

## Vocabulary

- **Member** — a Better Auth login belonging to one Organization. Built-in roles
  map as `owner → AccountAdmin`, `admin → PropertyManager`, and `member → Member`.
- **Staff Participant** — a manager-maintained person or business profile. The product creates it with a login invitation; retained historical rows may lack a login. It is not the `Member` role.
- **Staff Participation** — an effective-dated Participant-to-Property relation.
- **Portal Responsibility** — effective-dated performance attribution from a
  Staff Participation to a Portal; `primary` is the single metric-credit relation.
- **Property Access Grant** — the only explicit Property-scope authority.
- **Invitation** — a pending Organization membership request with a built-in role.

## Feature folders

Each feature's server code lives beside its tests, and its screens in a `ui/`
folder beside it; routes import the screens from there:

- `consent/` — merchant AI authorization, notices, deferral and renewal; the
  standing renewal job and `merchant-ai-notice.contracts.ts`; the organization AI
  settings screens are in `consent/ui/`.
- `updates/` — product updates and their purge; the What's new modal, history
  and preferences are in `updates/ui/`.
- `feedback/` — beta feedback submission and delivery; the launcher and form are
  in `feedback/ui/`.
- `operator/` — the platform console use cases, `platform-console.contracts.ts`
  and its Organization creation and first-AccountAdmin invitation screens
  (`operator/ui/`).
- `staff/` — staff accounts, invitations and address checks; Staff
  Participations and their read repository, the staff self reader, the assigned-Portal
  lookup, the invitation budget and `people-public-api`; the Team page in `staff/ui/people/` pairs the manager directory with the staff roster in
  `staff/ui/accounts/` and the personal staff home in `staff/ui/home/`.
- `members/` — member invitations, role changes, removal and Property access
  grants; the Better Auth adapter and port, the Identity command store, the
  Property access grant store and lookup, member Property authority, manager
  memberships, invitation email delivery, the role-change consumer, and the
  invited-registration recovery job and its contracts; the member directory
  screens (members, invitations, role change, removal, Property access),
  sign-in, registration, reset password, profile and security settings are in
  `members/ui/`.
- `organization/` — Organization settings: `update-organization`, its Better
  Auth patch and `update-org-settings.contracts.ts`. The screens stay in
  `members/ui/organization/`.
- `images/` — avatar and Organization logo uploads. It holds
  `identity-assets.contracts.ts` (key shapes, public path), the upload policy,
  request and finalize, retiring a replaced picture, and the reclaim pass and
  its job.
- `policy/` — the `policy.admin` operations behind `server/policy-admin.ts`
  (explain a decision, the operator grant and revoke) with their command store,
  and the Google content capability controls and execution permits.
- `rights/` — Identity's rights executors and replayers (Organization closure,
  Identity's Property Erase rows, the Staff directory purge, participant
  erasure) and the Organization Export bundle builder.

Server code is `*.server.ts`, and what the browser imports is
`<name>.contracts.ts`. Server functions stay under `server/`. Only these stay in
the layer folders:

- `application/ports/organization-export-contributor.port.ts` (foreign export
  contributors implement it).
- The files operator scripts import: `beta-feedback-issue`,
  `beta-feedback-pseudonym`, `beta-feedback-triage-invocation`,
  `beta-feedback-reporter`, `beta-feedback-triage.repository`,
  `better-auth-schemas`, `policy-store-init` and `capability-refusal.repository`.

Screens take other contexts' server-function signatures as types only.

## Invariants

- The role hierarchy is `AccountAdmin > PropertyManager > Member`. Only the first
  two roles are interactive during the closed beta. These are the only roles:
  there are no custom roles, and a role token that is not built in is refused by
  tenant resolution.
- Better Auth membership is Organization authority. An interactive login belongs
  to exactly one Organization, and the final AccountAdmin cannot leave or be removed.
  Repairing a legacy multi-role sign-in compares its original role string under lock.
  The Google trigger uses the same token boundaries and JavaScript whitespace as
  Identity. Owner loss fences the connection immediately. The role-change fact
  records the lost AccountAdmin authority for pending import cancellation.
- Invitation-bound registration is the only beta account-creation path. Invitation
  acceptance locks and rechecks membership, then creates it and grants the
  invitation's Properties in one transaction: the three acceptance paths (signed
  in, registration, registration recovery) do nothing to Property access after
  the commit, so a member is never accepted without the invited access.
  Consuming the emailed invitation verifies the address: acceptance sets the
  user's email verified in the same transaction that creates the membership, and
  the new member is signed in (ADR 0062). An invitation reads as expired once its
  expiry passes; Resend renews the same invitation for another 7 days, and
  inviting that address to another Organization marks the stale row expired.
- Consuming an invitation asks the capability gate (`identity.invite`, ADR 0032)
  for the Organization the invitation names, because the joiner has no tenant
  context yet. While that Organization is suspended, the kill switch is on or
  restore mode is isolated, the signed-in acceptance and invited registration
  refuse with one fixed message before anything is written: no account, no
  recovery record, no membership. Registration recovery runs under the same
  capability: its schedule is tenant-cross, so it asks before each acceptance,
  leaves a refused registration for a later pass and counts it as `denied`; it
  still compensates a half-created account whose invitation is gone. The
  invitation itself stays pending through a suspension, and nobody can cancel it
  in the app meanwhile, because Cancel is gated like every other AccountAdmin
  action. An operator who must stop one from being accepted when the suspension
  lifts cancels it by statement first (`docs/operations/runbooks.md` §1;
  `invitation-capability-gate.integration.test.ts` runs that statement).
- Platform operators create Organizations from `/operator` without joining them,
  and invite the first AccountAdmin. They act on an Organization only while it
  has no AccountAdmin (ADR 0065).
- Property authorization derives only from current Identity-owned grants. Staff
  Participation, login links, Portal Responsibility, Team history, and responsible
  manager assignments never grant membership or Property access, and never gate
  Property work. A successful manager batch decision carries the earliest
  expiry of all required assigned grants, read under the same row locks.
  An organisation-wide decision needs no property grant. Callers doing
  time-limited work must keep that bound across the transaction commit.
- Staff Participants may exist without users. Login links and participation are
  effective-dated and ambiguity-denying; they drive attribution and, behind `staff.accounts`, own personal-Portal reads. They are never
  read for manager command authority or manager eligibility.
- Participation and responsibility intervals are half-open. Replacing a responsibility
  set preserves unchanged rows and closes removed relationships.
- At most one active primary Portal attribution exists. Supporting attribution does
  not multiply metrics or select notification recipients.
- Member, role, grant, policy, and lifecycle mutations advance their governing
  revision in the same transaction; stale command authority denies.
- Exports are deterministic, encrypted, time-bounded, and assembled from exactly one
  contribution per stable data-owner slot; raw retrieval tokens are never stored.
  No CSV cell may start a spreadsheet formula: contributors write cells with
  `csvCell`, and the bundle builder refuses a CSV that does not pass
  `isFormulaSafeCsv`.
- Merchant AI consent follows its acknowledged notice version/digest, selected
  capabilities and source scope (ADR 0074). Recorded runtime/deployment fields
  are historical evidence; served execution must be explicitly compatible with
  an in-force notice. Technical refreshes write no consent and move no epoch.
  Re-consent advances only capabilities whose membership/source changed or whose
  notice data use materially changed; source/routing/redaction policy changes
  still advance every previously or newly enabled capability epoch. A
  drafting-only notice preserves Review Analysis and trends epochs. Reads and
  delivery of existing outputs retain their previous rules. Lineage, state, source and control fences remain exact.
- Every Merchant AI write (a single-Property command, each Property of a consent
  ceremony, a standing renewal) runs `transitionMerchantAi` in
  `consent/merchant-ai-transition.server.ts`: one lock order (provider source,
  Property, membership, head), one set of fences, and the commit in
  `consent/merchant-ai-transition-commit.server.ts`. A restore reset has no actor
  and starts a new lineage, so it shares only that commit.
- A Merchant AI decision deferral ("not now") is a per-Property marker, not consent:
  it records no evidence, notice or epoch, is refused while AI is enabled, keeps the
  first deferral on a repeat, and is deleted in the same transaction as an enable. An
  AccountAdmin gives it in the setup questions or in the Property's AI settings.

## Runtime seams

`buildIdentityContext` constructs the People surface first, then the remaining
Identity repositories and request APIs. The composition root publishes the
Identity context; its `people` surface supplies `StaffPublicApi` facts,
and primary attribution resolution. Cross-context code
imports only `#/contexts/identity/public-api`, which exports just
what other contexts use.

Server functions for Organizations, settings, invitations, registration, policy,
feedback, and Staff Participation live in `server/`. Use cases, ports, stores
and the Better Auth adapter (`members/auth-identity.adapter.server.ts`) live in
the feature folders. Beta-feedback requests reach the triage store only through
the build's `betaFeedback` capability (`submit`, `listMine`); the operator
triage workflow stays with `scripts/ops`.

The Identity adapter reads members through Organization-scoped member/user SQL.
Unpaged callers receive the full roster; the manager directory excludes staff-only
logins in SQL before pagination. Member-by-id reads and the exact owner count use
the caller's Organization, independently of the session's active Organization.

`updateOrganization` is composed once, in `build.ts`, with the
logo cleanup it needs (the object delete is late-bound: the object store is built
with Portal, after Identity); its server function calls `requests.updateOrganization`
and composes nothing. Residual gap: the logo and avatar upload requests
(`server/organizations.upload.ts`) and the avatar replacement in
`server/auth-settings.ts` are still composed in `server/`, because they need the
whole object store rather than one late-bound call.

Three `server/policy-admin.ts` functions have no UI caller on purpose:

- `explainPolicyDecisionFn` is the live, read-only policy and capability-refusal
  diagnostic for whoever holds `policy.admin`, which is every AccountAdmin, so it
  is a tenant surface. It reads the member's stored role token and maps it as
  tenant resolution does (`owner`, `admin`; any other token resolves no tenant and
  reads `beta_role_inactive`), and its Google permit record counts the asking
  Organization's permits only. `scripts/ops/report-capability-refusal.ts` is its
  local-stack twin (#403/#408) and the only reader of the permit tally across
  Organizations.
- `grantPropertyAccessFn` and `revokePropertyAccessFn` remain the operator surface for
  changing a PropertyManager's Property scope; they have no UI caller, and the grant
  is the only command that can give a grant an expiry. A grant that has lapsed is
  retired and granted again; asking for another expiry (or none) on an active grant
  replaces it; the same grant asked again changes nothing. Each change commits with
  the `identity.member.property_access_changed` fact the Members edit records, so the
  member hears about it; a command that changes nothing records none. A refusal is a
  tagged `IdentityError` (`validation_error`, or `member_not_found` for a user outside
  the Organization), mapped once in the server function; any other failure is answered
  as a sanitized internal error.
  Follow-ups: a grant requires `reason` and `ticketRef` but persists neither (a revoke
  keeps its `reason` as `revoke_reason`). The grant accepts any member of the
  Organization as its target, where the Members edit requires a PropertyManager and
  refuses the caller: a grant to an AccountAdmin changes nothing they can do and still
  sends them the access-changed notice.

AccountAdmins change a PropertyManager's Property scope from Settings → Members
through `setMemberPropertyAccess` (`server/organizations.member-access.ts`; the
current grants come from `listMemberPropertyAccess`). Its grants and revokes commit
atomically with one `identity.member.property_access_changed` fact (identifiers
only), and a change that alters nothing records none. A grant from a person uses
`source='operator'` with `createdBy` = that person, and takes the same per-Property
lock and the same grant write as the operator's grant
(`members/property-grant-write.server.ts`; the rule is `decidePropertyGrant` in
`domain/property-access-grant.ts`): a lapsed grant still holds the one-active-grant
slot, so it is retired as `superseded` before the new one is written. The Members edit
names no expiry and leaves a grant that already gives access alone. An invitation's
grants take that lock too, inside the acceptance transaction, and record the inviter
as `createdBy`. An invited Property that is deleted, belongs to another Organization
or names no Property is not granted and never holds the acceptance back; it is logged
by count, never silent. An AccountAdmin may change another AccountAdmin's role; nobody
changes their own role or removes themselves. Self-service leave is unavailable;
another AccountAdmin removes the member. Removal deletes the member's sessions,
Property access grants and membership in one commit with `identity.member.removed`;
Property, Portal and Inbox release their responsibilities and Integration their
Google authority from that fact. A role change commits the role, its permission
version and `identity.member.role_changed` together, then reconciles Responsible
Manager eligibility; the `identity.on-member-role-changed` consumer finishes that
reconcile if the request did not, and the same request sent again resumes it.
Both commands re-check, under the Organization lock, that the requesting
AccountAdmin still is one, and the last-AccountAdmin guard holds under that lock. Only an AccountAdmin
invites, cancels or resends invitations, creates members, edits a PropertyManager's
Property scope and edits Organization settings; a PropertyManager holds `member.list`
(Inbox assignment and Responsible managers read it) and nothing else about members,
invitations or the Organization (ADR 0033). The member hears
about a change to their own Property access, and an inviter who is an
AccountAdmin hears that their invitation was accepted; Feed's notices name the
Organization, never the other person.

Identity produces identifier-minimal invitation, member, merchant-AI, and Organization
lifecycle facts through the durable outbox. It subscribes to no foreign events.
`identity.organization.created` is legacy: nothing has emitted it since `/register` was
deleted, and Recent Activity keeps projecting and replaying the facts recorded before.

## Organization closure

The manual rights path (`pnpm ops rights-request organization --apply`, see
`docs/operations/rights-requests.md`) runs `deleteIdentityOrganizationRows`
(`rights/identity-organization-erasure.server.ts`) behind its journal
entry, in one transaction. The order is fixed:

1. Delete the Organization's AI decide-later records, Property access grants,
   AI notice receipts, product update receipts and settings, and invitations.
2. Tombstone the Organization row: the id stays; the name, slug, contact email
   and logo are replaced or cleared, and `metadata` holds the closed date and
   `closed on request`. A repeat changes nothing.
3. Delete the members, last. The trigger that refuses to delete an
   Organization's last owner is disabled for that one statement under a
   five-second lock timeout and enabled again straight after; the member lock
   keeps every other write to `member` waiting until the commit, and a failure
   rolls the guard back with the deletes.

Login identities (`user`, `session`, `account`) stay: a person may belong to
another Organization.

## Lifecycle compatibility

People rows are Identity-owned, but durable lifecycle receipt context `staff`
remains a stable persisted identifier. The moved `staff-organization-lifecycle`
adapter therefore retains that key while living in `rights/staff-organization-erasure.server.ts`. Purge order is `staff_onboardings`, `staff_property_settings`,
Portal Responsibilities, Portal Group memberships, Staff Participations, Staff user
links, then Staff Participants; it never deletes users, memberships, sessions, or
Property access grants.

## Staff accounts (ADR 0076)

`staff-accounts.ts` exposes Property-scoped batch checking, Add, Remove, Rename, Resend, list and colleague settings through execution policy under `staff.accounts` (controlled beta). The session-only self door requires current membership, an active link and active personal participation. It never accepts a person id. Members keep only their own password/profile actions and `staff.self`; no manager function admits them.

Add reserves one operation and stable identifiers under the address lease before creating anything. Add, Remove, Resend and Change email hold a row in `staff_address_leases` for each address while they run, keyed by a hash of the address across Organizations, so a second command on the address waits without holding a database connection. The holder renews the row; a stopped holder's row expires after a minute and the next command takes it over. Each write checks the lease is still held, and every invitation write takes the transaction-scoped invitation email lock that manager invitations take, then rereads the address. One process-wide limit admits four staff commands at a time and queues forty. Each step commits independently and a failed step resumes; completion or cancellation clears email and name in the checkpoint statement. Staff invitation acceptance creates membership and login link in the same transaction on signed-in, registration and recovery paths, with no Property grant. Existing Organization members link directly. Remove first cancels acceptance and ends participation access, then converges on Portal archival and, at the last Property, link closure and Member-only login removal. A manager login survives.

Every access attempt, including a retry after publication, asks Portal to lock
the reserved personal page in the grant transaction. A paused or missing page
blocks the invitation or staff link until a manager publishes it again.

`staff_onboardings` and `staff_property_settings` belong to Identity's retained `staff` export and purge contribution. The former holds contact data only while unfinished. The latter defaults the colleague list off. `staff_address_leases` holds no contact data and no rows once its commands finish. The notice version and acknowledgement time live on the effective-dated login link.

### Personal code and results

Staff without manager access land on `/my`. A manager with a personal code
can open the same screen inside the workspace at `/my-code`. Both require the
same staff self read. An unassigned manager gets a link back to Properties
and retains manager access. A valid return link takes precedence over either default.

A property switch hides the pass until the new selection is ready and fetches
a fresh code. Returning to the same property can keep the code through a network
error or rate limit. The regular home refresh includes the active sealed code's
version. A stop or replacement discards the old image even if the portal
remains published. Only the Code tab requests a replacement. Turning off the
colleague list hides that list and refreshes the setting without interrupting
personal results or the pass. A loss of staff access clears all personal
results and codes and unmounts the reader while the route rechecks access.

### Roster, delivery failures and email correction

Team at `/properties/$propertyId/people` lists the property's eligible managers
separately from staff. Review alert assignments do not grant access. Only
administrators read manager invitations and property grants. The review alert
editor keeps unsaved changes during a failed roster refresh. The list and
editing controls wait for a successful read. A refusal of access closes the
editor. The member directory supplies names even when a selection loses
eligibility. The staff section
requires staff read access and the staff capability. The two lists match joined
managers by the authorized user id, never by email or name. Staff invitations
are managed through their own roster to keep their personal codes in sync.
Multi-property account admins see the same property rosters and alert assignments
in the Team directory at `/settings/members`. A manager's direct link to that
route still provides the read-only member list.

Manager invitations and role changes need a live property selection. Editing
grants cannot leave a manager without a live grant. Switching to staff only
requires a current linked participation with a personal code. Role changes retire
previous grants in the same commit, preserving staff links and codes.

An administrator can replace an open invitation for its original recipient.
The invite command takes the address lock, verifies the inviting admin again,
and records the cancellation and new invitation together. Replacing a pending
staff invitation also requires staff removal permission for its property.
The transaction locks the invitation and exact unjoined participation under
the property goal fence and asks Portal to archive the referenced personal code
in that transaction. A refused write preserves the original link and code.
As for an ordinary invitation, delivery follows commit and Resend repairs an
unsent email.

Staff is one account roster; there are no standalone profile server functions or forms. The older participation commands (create, list, archive, replace responsibilities) and their `people` readers were removed as unused; the participation read repository now serves only the assigned-Portal lookup.
The roster exposes joinedAt, current Group and a delivery failure code while
email remains gated by staff.invite. Completed onboarding can retain
invitation_delivery_failed without retaining its contact fields; Resend clears
that marker only after delivery succeeds, and the roster stops reporting it once
the person has joined anyway. Joined means this Property: the later of the login's
link and this participation's start, so someone already working at another Property
doesn't read as long-joined on their first day here.

changeStaffInvitationEmail authorizes staff.invite at the participation's Property,
locks old and new normalized addresses in stable order, applies the same address
facts/refusal and budget, and replaces the pending invitation transactionally.
The participation fence serializes acceptance/removal; an accepted invitation or
active link refuses correction. A fresh identity.member.invited fact audits the
new invitation. Existing participation, Portal and public code are never replaced.
