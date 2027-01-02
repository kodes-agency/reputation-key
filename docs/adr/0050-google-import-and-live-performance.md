---
status: accepted
date: 2026-08-10
---

# 0050 — Google property import and live Performance reporting

Accepted 2026-08-10 and amended 2026-08-12 under the former `railway_closed_beta_exception_accepted` release state; the machine-bound approval state was later removed, while the external Google contracts below remain.

**Amended 2026-09-15.** §3 "Import discovery" now describes the model the code has run since commit `5007e70b` (2026-08-28): a durable 24-hour pre-confirmation checkpoint gated by a 30-second authorization lease, replacing the 15-minute Redis-only envelope. That commit moved discovery to server-side checkpoints because "Select all eligible locations" must page through an arbitrarily large fleet before confirmation, which a fixed 2,000-record, 15-minute envelope could not hold, while authorization stays exact on every page, renewal and claim. The amendment also records that hiding the import tab keeps the selection. Live Performance keeps its 15-minute limit.

**Amended 2026-09-15 (connection label).** §5 now also requests the basic `email` scope. Connections read "Organization Google account" everywhere because `sub` was all RepKey knew, and merchants could not tell which Google account they had connected. The verified `email` claim of the same signed ID token is stored on the connection as a display label only; `sub` stays the sole identity, and the address is redacted wherever `sub` is.

**Amended 2026-12-01 (owner decisions 2026-11-30).** §3 keeps the last result on screen while the next period loads. §7 swaps `BUSINESS_CONVERSATIONS` for `MESSAGING_CLICKS` (shown as "Taps on Message") and moves the catalogue version to `2026-12-01`; the swap is live. §10 adds months and comparisons and always shows the change. The contract becomes `PropertyGooglePerformanceResultV2`.

**Amended 2026-12-01 (comparison is optional).** §10: comparison is optional; default off (owner decision 2026-12-01). The period control carries a Compare switch; with it off the page reads and shows the current window alone, and a comparison is requested only when the switch is on. An old `?compare=previous|month_before|last_year` link opens with comparing on. The contract stays `PropertyGooglePerformanceResultV2`; with the switch off `period.compare` is `off`, `period.comparison` is null and `comparison.kind` and `comparison.status` are `off`.

**Amended 2026-12-01 (search keywords).** Live Performance also reads the searches that showed a Property, one month at a time, through the typed route `performance.keywords` (§7). The keywords and their counts are Performance values: they live under the same lease and 15-minute limit, and their text appears only in the open page (§3). The route catalogue version moves to `2026-12-01`. The Privacy Notice (3.10) and the Google Business Profile Access Disclosure (2.8) describe the read when it ships; the 14-day wait is waived for that notice and no note goes to Google first (`docs/obligations.md` §2, 2026-11-30).

**Amended 2026-12-02 (compare with any month).** §10: `compare` may also be a calendar month `YYYY-MM` other than the period itself, inside the look-back. For a month period it is any other whole month, earlier or later; presets keep `previous` and `last_year`. Google and the first-party pages (Ratings, Portal Results) read it the same way. One request when the two windows together span 360 days or less, otherwise two, sent together under the same deadline, quota and failure rule as `last_year`. The contract stays `PropertyGooglePerformanceResultV2`: `comparison.kind` gains `month` and `period.compareMonth` names the month. Search words follow the page's two whole months when it compares two whole months (`compareMonth` on the search-words request).

## Context

This decision preserves the external Google content, OAuth, provider-route, and
live-only reporting boundaries for the independently controlled
`property.import_gbp_v2` and `property.read_gbp_performance` capabilities.
Google requires temporary secure content storage, manual end-user sign-in,
exact registered OAuth redirects, and `business.manage` for the Account
Management and Business Information endpoints.

## Decision

### 3. Google Content treatment

#### Import discovery

_Amended 2026-09-15; see the note at the top._

Discovery Content is fetched from Google one bounded page at a time. It may exist only in request/browser memory and in a durable pre-confirmation checkpoint: each page is committed as normalized rows in the credential-home PostgreSQL database behind opaque handles, with an absolute content deadline of at most 24 hours. Expired rows are swept, and a confirmed import consumes the rows it claimed. Rows grow linearly with the fleet and have no aggregate record cap.

Every published page issues a 30-second authorization lease in the dedicated provider-ephemeral Redis service. The lease is bound to the Organization, the initiating user, the connection principal and the authorization fence, and never outlives the content deadline. The import page renews it every 10 seconds while the page is open, including while its tab is hidden. Renewal revalidates membership, permissions and connection generations and never calls Google. Current authorization is revalidated on every page, every lease renewal and every confirmation claim. An expired lease cannot be renewed, and there is no path that re-issues a lease for an existing checkpoint without fetching from Google again.

The browser keeps the selection while the page is open, including in a hidden tab. It clears provider content when the manager leaves the page, the tenant or Google connection changes, authorization is revoked, the content deadline passes, or the lease lapses. A renewal the server refuses clears at once; a renewal that fails in transit clears at the lease's own expiry unless a later renewal succeeds. Browsers throttle timers in background tabs, so a tab hidden for long enough can still return to cleared content.

The provider-ephemeral Redis service has no volume, AOF, RDB snapshot, persistence-capable replication/backlog, backup, export, restore, or new outbound network path. It is not the general BullMQ/quota Redis.

Browser DTOs carry 256-bit random opaque account, candidate, cursor, and lease handles. Checkpoint rows are keyed by the handle itself, bound to the organization, user and connection and re-checked on every redemption; lease keys use audience-separated, versioned HMACs. Browser code never receives account IDs, location IDs, provider page tokens, OAuth tokens, resource paths, or self-contained provider claims.

A durable import stores the manager's explicitly confirmed RepKey profile. Provider display fields may prefill review UI, but are not durable mutation/routing authority and are cleared with the discovery epoch.

#### Live Performance

_Amended 2026-12-01; see the note at the top._

Performance values and derivatives are live-only. RepKey must not persist, prefetch, synchronize, backfill, cache server-side, index, queue, export, log, trace, screenshot, hash, or ingest them into Metric. Allowed residence is limited to:

1. bounded request buffers in the egress gateway and web process;
2. normalized/derived request memory; and
3. the currently observed, non-persisted browser query state, and the one earlier result the open page keeps on screen while a newly chosen period loads.

While a newly chosen period loads, the page may keep the last successful result on screen, dimmed and inert. It is labelled with its own dates ("Still showing Nov 2 – 29 while October loads", dates written as everywhere else on the page), and a visible loading indication shows. It lives only in the open page's component state, never in a query cache, storage or persister. It is cleared when the new result arrives, at its own absolute deadline, when its lease is refused or lapses, and on every clear event. Nothing extends its deadline.

Every successful result has an absolute deadline of at most 15 minutes. HTTP responses are `private, no-store, max-age=0`; SSR never prefetches or dehydrates the report; browser queries have no persister, `gcTime: 0`, `retry: false`, and no focus/reconnect/background refetch.

The controlled runtime uses read-only roots, tmpfs-only writable/temp locations, core dumps and diagnostic snapshots disabled, and body-free observability. This does not prove that an unmanaged browser/OS cannot swap, hibernate, crash-recover, extend, or forensically capture client memory. Any non-sandbox Performance approval must explicitly accept that residual. A denial keeps only the Performance capability killed.

Request-lifetime period sums and chart composition are reporting transformations, not durable manipulation.

Search keywords and their counts are Performance values under the same lease and 15-minute deadline; their text appears only in the open page. Matching them against the Property's name is chart composition in the browser, and so is grouping them (your name, your area, something specific, kind of place, other) from word lists chosen by the Property's broad business family and from the town, region and postal code of its address, with the month before's rows already read; none of it is sent, stored or logged.

### 5. OAuth/OIDC integrity

OAuth state v2 is a random 256-bit opaque handle. Provider Redis holds the authoritative record for at most ten minutes under an audience-separated HMAC. The record fixes organization, initiating user, server-selected purpose, connection mode/target or global absence, return-route key, independent OIDC nonce, PKCE S256 verifier/challenge, issue/expiry, and the initiating Better Auth session binding.

The initiating-session binding is a versioned, audience-separated HMAC of the stable server-side session ID. The raw session ID/cookie is never persisted. Callback handling re-resolves the same-site authenticated session and active organization, then atomically compares session digest, user, and organization before consuming state. Sessionless or mismatched callbacks:

- do not consume another browser's state;
- do not call token, JWKS, or another provider route;
- do not mutate or disclose tenant state; and
- use one fixed generic redirect.

V2 requests exactly `openid`, `email` and `https://www.googleapis.com/auth/business.manage`; the normalized granted set must match exactly (Google reports `email` as `https://www.googleapis.com/auth/userinfo.email`). The earlier `openid` + `business.manage` grant stays accepted for a ceremony that started before the amendment. Signed OIDC `sub` is the sole Google connection identity. The ID token's `email` claim, only when `email_verified` is true, is kept in `google_connections.google_account_email` as the label people see; it never selects, matches or authorizes a connection, it is excluded from the Organization export like `sub`, and every disconnect, departure and purge nulls it with `sub` (a CHECK refuses an address without a subject). Connections made before the amendment show their connection date until an AccountAdmin authorizes them again with the same Google account. `googleSubject` replaces the misleading `googleAccountId`; it is distinct from a Business Profile account suffix. V1 state/event support exists only for the measured compatibility window and is drained before contract removal. There is no dual emit or downgrade.

Initial exchange never calls `/revoke`: before the subject is authoritative, the returned credential cannot be proven safe to revoke without risking another valid authority. Credential lifecycle and cleanup instead use the serialized source/guard/child contract below.

#### Why the OAuth state record key is keyed

The handle is the OAuth `state` value. It is sent to Google in a redirect URL
and comes back in another, so it survives in browser history, `Referer`
headers, proxy and CDN access logs, and any analytics that captures query
strings. Under the unkeyed digest, anyone who obtained one of those copies
could compute the exact `provider-ephemeral:{oauth-state}:<key>` location
holding that ceremony's PKCE code verifier and OIDC nonce — no secret required.
Keying the derivation means a leaked `state` is no longer sufficient on its
own; the keyring secret is also needed.

### 7. Provider routes and catalogue

All server-side Google traffic uses a separately authenticated egress gateway plus content-free execution-admission service. App/worker code has no direct provider socket path. The gateway has no generic `CONNECT`, accepts only typed route schemas, rejects redirects, and constructs provider URLs from validated suffixes.

| Route                       | Contract                                                                                                                                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Account Management          | `GET https://mybusinessaccountmanagement.googleapis.com/v1/accounts`; `pageSize=20`; optional provider-held `pageToken`; parse `accounts`, `name`, `accountName`, and `role`                           |
| Business Information        | `GET https://mybusinessbusinessinformation.googleapis.com/v1/accounts/{accountId}/locations`; `pageSize=100`; read mask `name,title,storefrontAddress,categories`; preserve account identity           |
| Performance                 | `GET https://businessprofileperformance.googleapis.com/v1/locations/{locationId}:fetchMultiDailyMetricsTimeSeries`; exact frozen metrics/date query; `prettyPrint=false`                               |
| Performance search keywords | `GET https://businessprofileperformance.googleapis.com/v1/locations/{locationId}/searchkeywords/impressions/monthly`; a one-month `monthlyRange`; `pageSize=100`; at most 2 pages; `prettyPrint=false` |
| OAuth token                 | fixed `https://oauth2.googleapis.com/token`                                                                                                                                                            |
| OAuth revoke                | fixed Google revoke endpoint; cleanup permits only                                                                                                                                                     |
| OIDC JWKS                   | fixed Google JWKS endpoint; redirects denied                                                                                                                                                           |
| Reviews                     | existing v4 behavior retained through typed routes                                                                                                                                                     |

No request, caller, database row, environment override, or Property may provide an origin/path/query fragment. A sandbox profile accepts only exact TLS local-stack origins, rejects a Railway deployment identity, and uses a run-scoped local CA without disabling TLS verification.

The active Performance catalogue is (_amended 2026-12-01; see the note at the top_):

1. `BUSINESS_IMPRESSIONS_DESKTOP_MAPS`
2. `BUSINESS_IMPRESSIONS_DESKTOP_SEARCH`
3. `BUSINESS_IMPRESSIONS_MOBILE_MAPS`
4. `BUSINESS_IMPRESSIONS_MOBILE_SEARCH`
5. `MESSAGING_CLICKS`
6. `BUSINESS_DIRECTION_REQUESTS`
7. `CALL_CLICKS`
8. `WEBSITE_CLICKS`
9. `BUSINESS_BOOKINGS`
10. `BUSINESS_FOOD_MENU_CLICKS`

`BUSINESS_CONVERSATIONS` is deprecated by Google and no longer requested; item 5 is `MESSAGING_CLICKS`, labelled "Taps on Message". The Performance and route catalogue versions are `2026-12-01`. The route builder refuses a window longer than 360 days.

`DAILY_METRIC_UNKNOWN` and deprecated `BUSINESS_FOOD_ORDERS` fail closed. Decoded Performance responses are capped at 5 MiB. Present values must be canonical non-negative int64 strings and no larger than `6_152_458_507_336` before conversion to `number`; omitted values are certified zero (_but see the 2027-01-02 amendment in §10_). Unknown/unrequested metrics, duplicates, malformed/partial/out-of-range dates, JSON numbers, negative/fractional/oversize values, and any sub-entity fail the whole report.

Each search keyword row holds a lowercased keyword and either a canonical integer `value` or a `threshold`. Anything else fails the read. A keyword is non-empty, at most 256 characters, free of control characters and unique within the month; a page holds at most 100 rows and a decoded page is capped at 1 MiB. The read follows a page token once; a token left after the second page is not followed and the report says `truncated`; a cut comparison month reads as `partial`. A read costs 2 months × 2 pages = 4 permit requests, or 6 when last month is still empty and the month before is read with its own comparison (the permit quota counts every page). The route uses the Performance quota policy `google-performance-read-v1` and the same execution permit capability, `property.read_gbp_performance`.

### 10. Live Performance reporting contract

_Amended 2026-12-01; see the note at the top._

The Performance period is independent from Dashboard `timeRange`. It is either a preset of `7d|28d|91d|175d` Property-local dates ending at confirmed local yesterday, or a calendar month `YYYY-MM`. A month that contains confirmed local yesterday runs through that day ("so far"). Invalid input falls back to `28d`. No window starts before the look-back Google serves.

The comparison is one of:

- `previous`: for presets, and their default. It is the preceding equal range.
- `month_before`: for months, and their default. It is the previous month; for a month so far, the same day numbers, clipped.
- `last_year`: for presets, 364 days earlier; for months, the same month, with the same day numbers when so far.
- `YYYY-MM` (_amended 2026-12-02_): for months only, any other whole month inside the look-back, earlier or later than the period. The month in progress can be the period itself, in which case it is cut to its elapsed days and the compared month supplies the same day numbers (clipped to a shorter month); a month in progress cannot be the compared month until it ends, so the figure shown never changes with the Compare choice. The month before the period is written `month_before`. An unreadable, unavailable (itself, still running, not started, before the look-back) or mismatched `?compare=` month opens that period's default comparison, still on.

Comparing is a switch, off by default (amended 2026-12-01: comparison is optional; default off, owner decision 2026-12-01). With it off, `?compare=` is absent or `off`, Google is asked for the current window only (one shorter request), and the report carries no comparison window, comparison totals, change or seasonal hint; the page asks neutral questions and gives plain answers. With it on, everything below applies: a comparison the period does not offer falls back to the period's default, and an old `?compare=` link opens with the switch on. `previous` and `month_before` use one request; `last_year` adds a second under the same deadline and quota. A picked month uses one request when the two windows together span 360 days or less, else two, sent together like `last_year` (never more than two). If it fails, the current period still shows, the page says so, and nothing is estimated. A comparison that would start before the look-back is not requested. One request covers at most 360 days.

Omitted provider values are zero. Missing dates are unavailable, not zero.

_Amended 2027-01-02._ Two kinds of zero are nevertheless unavailable, each applied to every window in request memory:

- A leading run of days on which every metric Google sent is zero is a gap: Google answers dates older than its history, and before a profile's first day, with every value zero.
- A trailing run of days within 5 days of confirmed local yesterday on which all four view counters are zero or omitted is not in yet: Google sends a day it has not finished without numbers. An action value other than zero on such a day is kept in the daily values and the total, but a change leaves the date out for every metric: it compares only finished dates. A real day without views therefore reads as not in yet for up to 5 days.

The change rule is RepKey's own rule, not a Google promise:

- Every metric shows its change as a count and as a percent whenever both windows have figures, at any size.
- When both windows are complete, the totals are compared. If their lengths differ, both lengths are printed ("31 days against 30").
- When either window misses days, only day positions both have are compared, and the page says so ("on the same 26 days").
- A zero comparison total gives no percent ("+5, none before").
- A change smaller than 2·√(a+b) keeps its number but is shown in neutral ink and never leads a headline.
- There is no change only when Google returned no figures for the comparison window, or the comparison was not requested because it starts before the look-back. The page then names those dates.

Request-memory-only derived values are:

- total profile impressions = four device/surface counters;
- Search impressions = desktop Search + mobile Search;
- Maps impressions = desktop Maps + mobile Maps;
- phone impressions = mobile Search + mobile Maps;
- computer impressions = desktop Search + desktop Maps.

A derived day needs every constituent that day. These are not unique-person totals. The UI shows no conversion rate and never describes call clicks as completed calls. Source, period, retrieval time, coverage, and missing-data limitations are explicit.

The frozen presentation result is `PropertyGooglePerformanceResultV2`. Base Dashboard data renders independently from provider latency or failure. The live dependency boundary accepts only policy, authorization lease, Property read, Google source, clock, and code-only authorization-audit dependencies. Write repositories, queues/jobs, server caches, and Metric dependencies are denied.

## Consequences

- Import discovery remains content-minimized and bounded to a 24-hour,
  lease-gated checkpoint; live Performance values never become durable
  application data.
- Unknown routes, metrics, scopes, state bindings, or report coverage fail only
  the affected Google operation and do not invent provider truth.
