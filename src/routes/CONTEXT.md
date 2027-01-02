# Routes — Context

**Audience:** Developers and agents working in `src/routes/`.

## Responsibility

TanStack Router file routes own navigation, loader orchestration, search parsing,
route-level availability affordances, and HTTP entry adapters. They do not own
business rules or persistence.

- `__root.tsx` supplies the root layout and providers.
- `_authenticated.tsx` resolves session, Organization, role, and the app shell.
- `_authenticated/` contains manager dashboard, inbox, Property, import, settings,
  notification, and progress routes.
- `p/$token.tsx` is the public Portal route.
- `operator.tsx` is the platform operator console. It sits outside the authenticated
  layout because the operator holds no role in the Organizations it lists. A
  non-operator gets Not Found, and every server function re-checks the operator
  (ADR 0065).
- `api/` contains auth, health, notification unsubscribe, public click, and
  authenticated provider-webhook edges.

`__root.tsx`'s loader also hands the page the release that served it
(`getBrowserObservabilityConfigFn`), written to the head as `repkey-release`: a
tab keeps it to notice that a deploy has replaced the server under it
(`src/shared/CONTEXT.md`, "Stale tabs"). `router.tsx` makes an armed tab load the
next view afresh, a new path or new search alike (the Inbox selects through its
search; a hash alone does not count), and notes every such navigation so that a
read refused within three seconds of it reloads the current address at once.

## Authenticated layout

`_authenticated.tsx` calls the server `getSession()` in `beforeLoad`; a browser
`authClient` call cannot forward SSR cookies. Missing sessions redirect to login.
Missing Organization access or role resolves to the appropriate unavailable state.
Never synthesize a fallback role or run tenant loaders before both bindings exist.

Its `beforeLoad` runs on every navigation (a search-only change and a hover preload
too) and the router awaits it before any loader, so it is one stage: the session,
the active Organization and the property-scoped capability set start together and
are settled, then decided in order (no session, then an Organization failure, then
a capability redirect; a failed capability read is the empty set). Do not add an
`await` before them, or a chain returns in front of every page.

The browser remembers those answers for 30 seconds (ADR 0072,
`shared/shell-context/shell-context-checks.ts`), and a controlled route's
`gateControlledRoute` (`shared/shell-context/remembered-route-gate.ts`) remembers its
decision the same way (pass it the route's `context`). The server render always asks
and writes nothing, because its QueryClient is the request's. Remembered: a positive session, an Organization answer that admits
the person to the shell, and the capability set, all but the
session under the signed-in user id. Never remembered: a missing session, a refused
workspace, any failure. A navigation with a fresh session asks the server nothing; a
stale one asks all three at once, blocking, as before. The decisions above see the
same settled answers in the same order whichever way they came.

The route context is therefore up to 30 seconds old in the browser and stays an
affordance: the server functions behind every page assert the session, role and
capability on each call, and their refusal is what the person sees. A change that
alters what the shell shows or decides from calls `invalidateShellContext(queryClient)`
(`shared/queries/shell-context-cache.ts`): the tenant cache transitions on sign-in and
sign-out, the profile save, an Organization update, a member's role, removal or
access save, leaving, a password change, and a 401 or 403 at a route error boundary.
The router also forgets the entries when the tab is shown again or another tab
announces a change; a sign-in or sign-out in another tab also clears every page's
Query data here and reloads the page on screen. A new mutation of that kind joins
`shell-context-invalidation-sites.test.ts`.

The shell draws its frame from the page ON SCREEN: the deepest of the router's
presented matches (`useRenderedPathname` in `components/layout/rendered-location.ts`),
never `location` (the address the router is heading for, which changes at the click
while the old page stays) and never `resolvedLocation` (set only after the commit).
The shell is one tree on every route, a full-bleed surface only toggles classes, and
the sidebar's open state is the person's: the `sidebar_state` cookie, read here with
the request next to the viewport hint and applied from the first paint.

Managers keep the same sidebar through personal and property Settings. The
shell remembers the selected property and the return address separately for
the current user and organization. Opening Settings or Restore from Properties
keeps the list's tab, filters and sort for Back to app. "Back to app" is drawn
from `md`; on a phone one leaves Settings by the bottom bar or the menu. With one accessible
property, account pages keep its navigation links even on a direct load. An
explicit All properties choice or a property named in the URL takes precedence.
With exactly one property and none removed, `/inbox` is no such choice: the shell names
that property there. A removed property's reviews stay in the Inbox, so beside one of
those `/inbox` is about all properties.
`/settings` lists the settings pages for a manager and redirects other roles to
Profile. It names the remembered property, also an archived one; with several
properties and nothing remembered it shows the two account groups only.
The directory at `/settings/members` always shows the whole organization.
Server functions and route guards continue to take their scope from the URL.

Its loader also returns the request's viewport hint (`-viewport-hint.ts`) and the
layout provides it to the breakpoint hooks, so the server renders the layout the
browser will show. The hint is read in the loader because loader data is what
hydration reuses. One cookie serves every window of a browser, so after a narrow
window a wide one can paint compact first and switch once hydrated.

`<main>` in `_authenticated.tsx` is the only element that pads a page (`PAGE_GUTTER`
in `components/layout/page-shell.tsx`); a route, a layout route such as the
Property layout, or a page adds no gutter of its own. A full-bleed surface (Inbox,
a Property's Reviews, the portal workspace) owns its scroll and `<main>` pads
nothing there; `isFullBleedRoute` (`components/layout/full-bleed-route.ts`) is the
one place that names those routes, and a padded body inside one wears
`FullBleedFrame`. Width comes from `PageShell` tiers, not ad hoc `max-w` boxes.

Every page route that draws a page header names itself in `staticData.page`
(`title`, `tier`, `under`; `components/layout/page-identity.ts`). `_authenticated`
turns that into the tab title, and the router's default pending, error and
not-found states draw it, so a page does not lose its title, breadcrumbs or width
while it loads or fails. A route inside a page that already has a header
(a Property settings section) names nothing: the layout's header names the section
that is open, so the title and the end of the breadcrumb are the section.
`title` and `under` also give the phone top bar its name and its back arrow; a
Property settings section takes its name from its path.

A page the signed-in person cannot use is answered in the shell, not by a
redirect: throw `roleUnavailable(title, back)` for a role (`back` names a place:
`'properties'`, `'profile'`, `'propertySettings'`, `'portal'`; the shell's boundary,
which reads the address, writes the link) (or let
`gateControlledRoute` throw the feature-off refusal), and a missing Property
throws `routeNotice(PROPERTY_NOT_FOUND)` (`shared/auth/route-notice`). The notice
is a router `notFound()` aimed at `_authenticated`, so the document is a 404, the
shell stays, and the page says what is wrong, why, and where to go.
`/unavailable` remains only for an account with no workspace.

Route `beforeLoad` checks improve navigation and availability copy; they are not
the mutation authority. Server functions and owning contexts re-resolve current
tenant, permission, capability, and Property scope for every protected operation.

## Data loading

SSR-critical loaders call `context.queryClient.ensureQueryData(options)`. Components
read the same `queryOptions` with `useSuspenseQuery`, so hydration reuses the primed
cache. Parent Property queries live in `-queries/route-queries.ts`; derived values
needed by `head()` may also be returned by the loader. A query's options are
written once: a leaf route defines its own data inline, and a read that a second
route makes is defined in one shared module (`-queries/route-queries.ts`, or a
`-*-queries.ts` that already sits beside the routes) which both import. One key
holds one result shape, so a read that answers differently takes a key of its
own. `route-query-definitions.test.ts` fails on a key defined in two places. It
lists two goal reads that stay per route because sharing them costs first-paint
bytes (the measurement is beside the list), and holds their copies to the same
read.

The shared member list, invitations, grants, properties, property detail and
review alert recipients use `retainedAccess`. A temporary read failure, including
a failed property lookup (`policy_unavailable`), preserves the open editor.
A refused or removed record skips the automatic retry and loses its
cached data, so a failed manual retry cannot restore it. A new success makes
the record available again without reopening the closed editor.

The Portal workspace loader first resolves the Portal in the URL Property's
authorized collection, then primes its detail (including token status). A missing
lookup starts no Portal detail or ancillary read. Header status and each tab own
their remaining reads, with local skeletons and retry; a failed Page read does
not block Share, History or Results. Organization settings primes only the active
Organization; response policy and each performance summary load independently.

A loader may also start a side read the page can draw without (the figures beside
a list, a setup strip) and hold the page for it at most a grace. It does that
through `primeWithinGrace` (`-queries/prime-within-grace.ts`), never its own
`Promise.race`: on the server a side read still pending when the grace ends is
dropped from the request's QueryClient, or the SSR integration hands the browser
its answer along with HTML that drew a placeholder, and hydration fails (React
error 418). The loader names the keys of its own reads, because the module that
starts them loads on demand. `properties/-side-read-loaders.test.ts` runs the
loaders that do this and fails on a read one of them did not name; a loader that
starts to use the helper joins it.

Interactive or action-triggered reads may use `useQuery`; cursor lists use
`useInfiniteQuery`. Query keys come from `src/shared/queries/query-keys.ts`.
Invalidate the narrow parent key whose descendants changed—never the whole router.

## Search params

Anyone can type an address, and a bookmark outlives the vocabulary it was made
with. So every search key is optional and tolerant: a value the page cannot
read is dropped (`.optional().catch(undefined)`, or `.catch(<default>)` for a
key that always has one) and the rest of the address is kept. A schema that
throws replaces the page with the generic error, reports it, and offers a "Try
again" that reads the same address again. The router reads a value made only of
digits as a number, so a string key needs the `.catch` too. A key that names an
entity is checked for the shape of its id: `z.uuid()` for a Property, an Inbox
item or anything else the database keys by UUID. A plain string is right only
where the id is not a UUID (an invitation's, a goal subject's `kind:id`; both
carry a length bound) or where the page does nothing with the value but look it
up in a list it already loaded (the goal result a notice links to). Either way
the entity is still checked against what the reader may see before anything is
done with it.

## Server-function bundles and mutations

Routes are the sanctioned delivery layer for importing context server functions.
When several contexts power one component, collect server-function references in a
route-local `-*-fns.ts` module and pass them as a prop. Import the functions directly;
the built-artifact bundle check guards against static chunk cycles.

Create mutations with `useActionMutation`, provide targeted `invalidateKeys`, and
pass the resulting `Action` to forms/components. Omit toast options for silent
actions. Components may use type-only server imports to spell bundle/action
props; runtime imports follow the component exception policy.

What the route context holds is not a Query, so no key reaches it. The signed-in
`user` (name, avatar) is written only by `_authenticated`'s `beforeLoad`, and the
shell's account menu and the Profile form read it from there. A mutation that
changes it (Profile's name and avatar saves) therefore has the router load again,
in its `onSuccess`:
`router.invalidate({ filter: (match) => match.routeId === '/_authenticated' })`.
Any load runs every `beforeLoad` on the open page, and that is what reads the
session again. The filter decides what goes stale, and keeps this from being the
whole router: only `_authenticated` is marked (its own loader reads from the Query
cache), so every other page, open or cached, keeps the data it loaded. A form's
save awaits it, so the saved value is the form's baseline when the save resolves; an
image setting's saves do not, because the setting draws its own outcome, and after
a removal hands the focus on when the save resolves: a page that had already handed
back "no picture" by then has taken the Remove button away first. The same name is
also in two Query caches, the member list and the invitations ("Sent … by …"), so the
name save lists `identityKeys.members()` and
`identityKeys.organizationInvitations()` in its `invalidateKeys` too. The
Organization name in the context needs no such read: the page that saves it draws
it from a Query, and every page that draws it from the context is a navigation
away, which runs `beforeLoad` again.

## Boundaries

Routes may import context `server/` functions, components, route-local helpers, and
shared browser/server-safe contracts. They must not import context infrastructure,
repositories, business-rule modules, database runtime, worker containers, or
ambient configuration. API routes resolve only the narrow runtime operation they
serve.

Route import, database, deployable-container, and runtime-config boundaries are enforced by `oxlint.config.ts` and `scripts/check-architecture-boundary-controls.mjs`.

## Public and webhook edges

Login, join, invitation acceptance, password reset, the token Portal, and signed
notification unsubscribe are outside the authenticated layout. Each public edge
owns its exact bearer/origin/session and cache/referrer policy.

Webhook routes verify signatures or tokens, parse bounded identifiers, resolve one
narrow container operation, and return protocol-appropriate responses. They may
use shared authentication helpers and the application container, but must not
construct repositories, context use cases, or Queue instances.

A route that catches its own failure and answers it never throws, so the Nitro
error hook and Sentry's request middleware never see it. Such a route answers a
failure of ours with a 5xx, never with the status of a refusal (a 400 for a
payload it could read, a 404 for a link whose lookup failed), and reports it
where the status is chosen (`captureObservabilityException`). The public link
redirect reports a marker made in the route and not the error it caught, which
may carry the Portal token. The Google push webhook tells a token it refused
(401) from Google's signing keys it could not read (500, reported) by the token
library's error code, because the library reports both in one error class.
`api/-answered-failure-capture.test.ts` and the routes' own tests hold this.
The Google OAuth callback (`api/auth/google/callback.ts`) is not held to it
yet: it sends the person's browser back with a failure code and logs, and
reports nothing.

`api/auth/$.ts` hands a request to Better Auth only when its method and exact
path are on the allow list in `api/auth/-provider-routes.ts`; every other request
under `/api/auth/*` is a 404. The provider's own routes authorize with the
library's checks, not the execution policy, so a route is allowed there only with
a written reason, and the colocated test fails on a provider endpoint that is on
neither list (ADR 0033, amended 2026-10-12). Allowed POSTs are limited per IP;
the password reset request, which mails an address the caller names, is also
counted per address.

## Invitation links

`/join` and `/accept-invitation` read the link's anonymous preview in `beforeLoad`
(`-invitation-entry.ts`: one `getInvitationPreview` plus the session), so a link
never renders a page that cannot work. `/accept-invitation` never accepts on load.
Signed-out visitors go to `/join` (a new address) or `/login` (an address that
already has an account, with the way back to the link kept). Signed-in visitors
confirm explicitly: the page shows what is offered and the signed-in address, with
a mismatch card and Sign out when the address differs. `/join` shows the
Organization, inviter, role and Properties and locks the invited email. An expired,
cancelled, used or unknown link renders a state card with a next step instead of a
form. `/accept-invitation` without an id stays as the signed-in list of pending
invitations, which `/unavailable` links to; its query is primed in the same
`beforeLoad` (`-pending-invitations-query.ts`), so the route file carries no
`loader`. After registration signs the member in, `join.tsx` makes the
Organization active and navigates; a failure there shows a retry, because the
session already exists.

Two limits shape the entry. An id is read only up to `INVITATION_ID_MAX_LENGTH`
(the preview's own bound); a longer one is no invitation, so it never reaches the
server to be refused there. And the preview is rate limited per IP: one link open
reads it twice (the emailed link, then the page it sends the visitor to), three
times when someone signed in as another address signs out, which is why the limit
is 60 per 10 minutes. Running out is an expected state, rendered as the "Too many
attempts" card (`rate_limited`); any other preview failure still reaches the error
page, where it is reported. The signed-in confirm step also watches the client
session (`useOnSessionEnd`): the header's user menu signs out without navigating,
so the page hands the link back to `/join` itself when the session it was shown
for ends.

The two `beforeLoad` hooks import `-invitation-entry` on demand because the
route files' non-component code is in the first-paint bundle, which is budgeted
to the byte (`pnpm check:bundles`). Keep route-level additions out of them: new
logic goes in the lazy module, and modules only it needs (like the
server-function error check, recognised by shape) are not imported into the route
files.

## Guest voice details

The Guest voice page keeps its range in the URL and replaces history when the shared
header RangeControl changes it. An Overview link keeps its exact local dates.
The loader and page recover a missing or automatic range from that span.
Unsupported spans, malformed dates and contradictory ranges offer a fresh
link to Customer voice without requesting the invalid evidence.
One optional `detail` token (kind, identifier and sense/reason) is bounded tolerantly in
`-guest-voice-search.ts`; the lazy `-guest-voice-details.ts` validates the complete
UUID/sense, concern/reason or taxonomy topic before requesting anything and normalizes
the address to that one complete target. Direct links have no
invented Back step. Linked navigation keeps only transient focus and scroll snapshots.
Large lists render in batches, one list at a time from the top. Back waits at
the top for the full list, then restores, unless focus or scroll changed in the
meantime. Another period starts a fresh serious-reports list, collapsed.

`-guest-voice-queries.ts` delegates the page read to
`contexts/ai/guest-voice/ui/guest-voice-reads.ts`. Overview and Guest voice share
the automatic range. Keys under `aiKeys.guestVoiceV2Property` include the
`coverage-v1` contract, reader scope, Organization and range. The loader imports
the query on demand. The read boundary validates the response before reuse.
`router.tsx` also filters Guest voice entries in the initial and streamed
batches before server serialization and browser hydration. For a failed
server read, show the same placeholder during hydration before the client
tries again. Header Google and goal queries remain independent.

Only pending work in the selected period keeps a visible online view polling.
Wait 10, 10, 20 and 30 seconds from successive completed reads, then a minute.
The missing Review head gets only the four early rechecks. Recheck on return,
reconnection, manual retry and Inbox correction. Cancel obsolete requests and
clear affected entries on a change of access or reader.

Each accepted page fetch advances the read number, even for equal data. An
open detail uses that number, the exact local bounds and the complete target.
Keep the sheet mounted and hide old evidence while rechecking. A moved source,
changed dates or a disagreement with the page gets one repair for this open
target. Further changes need a deliberate retry. When a page or detail
refuses Inbox access, drop item identifiers and search links across all
cached periods for that reader, Organization and Property. Only a permitted
page read started after that refusal can restore them. Losing Property access
withdraws both reads.

## Verification

Colocated route tests cover auth redirects, search normalization, server-function
bundle laziness, unavailable states, public failures, webhook authentication, and
HTTP contracts. Browser behavior that depends on SSR/hydration is verified against
the running app rather than inferred from loader code.

## Staff home (ADR 0076)

`/my` lives outside the manager shell and owns its main landmark. The root excludes it from the public header/footer through `shared/routing/public-chrome.ts`. Its lazy entry asks `getMyStaffHome`;
a missing session returns through login, and missing staff access goes to
`/unavailable`. The manager gate still refuses Members and redirects its
`beta_role_inactive` result to `/my`. `/my-code` shows the same lazy feature
inside the manager shell. The existing Organization read adds only a personal
Portal boolean, remembered for 30 seconds under ADR 0072.

The import-free `shared/routing/staff-home-search.ts` parses `p`, `tab` and `period`; the
feature checks `p` against the person's participations. New arrivals default to
Code and this month. Only `/my` links the standalone web app manifest. Staff
invitation acceptance and registration go to `/my`; sign-in detects the staff
role before choosing its destination. Manager server functions remain closed.

The `/my` manifest has scope `/`, so login and Privacy notice stay in the installed window. Its name and home-screen title are “My code”; manifest and Apple icon links use `/icons/`. `/my` alone asks for `viewport-fit=cover`, so the surface paints under the notch and the home indicator, with its own padding, the bottom tabs and the full-screen steps keeping clear of them; the status bar stays the default style, because `black-translucent` would put a white clock on a light phone's My results.
