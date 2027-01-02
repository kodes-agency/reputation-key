# shared/db — Context

**Audience:** Developers and agents working in `src/shared/db/`.

## Responsibility

Journaled SQL is the deployed-schema authority; Drizzle `pgTable` declarations
provide its application types, and `structure.sql` records the reviewed database
structure. Shared DB also owns connection/pool mechanics, the migration journal, non-DSL PostgreSQL constructs, control-plane seed rows, the canonical PostgreSQL structure, and test isolation.
Bounded contexts retain the business meaning and lifecycle of their records.

Each process has one pool (`pool.ts`). Web keeps `POOL_MAX_CONNECTIONS` (10);
the worker sizes its pool from every queue's concurrency at boot
(`src/worker/pool-budget.ts`, ADR 0060). A unit of work that holds a lock
while it opens a second transaction reserves both clients first
(`pool-client-reservation.ts`): a lock holder never waits on the pool. Review
exact-current applies need no reservation: their consumer runs on the lent
Review transaction.

Job dispatch supplies an abort signal and deadline through
`execution-deadline.server.ts`. Databases built by `createDatabase` (including
`getDb` and AI admission) set a transaction-local PostgreSQL statement timeout
from the remaining deadline and refuse commit after abort. Transactions outside
job dispatch keep their existing behaviour.

Every pooled session is set to UTC beside its lock timeouts (`pool.ts`). Six
CHECK constraints compare a deadline with `timestamptz + interval 'N days'`, a
sum PostgreSQL makes in the session's zone, and the application counts those
deadlines in fixed milliseconds, so the two agree only where a day is always 24
hours. Do not rely on the server default: `pool-session-time-zone.integration.test.ts`
connects with a daylight-saving default and writes across a change. A session
opened outside the pool (a script's own `pg.Client`) keeps the server default.

A column that holds an IANA timezone is a `timezoneColumn` (`columns.ts`). Node
and Chrome list 18 zones under an old name (`Asia/Calcutta`) that a Debian
PostgreSQL does not know, and `AT TIME ZONE` on one fails the whole query. The
column writes and reads the modern name (`modernTimezone`), so no writer stores
an old one and a row that still holds one is no change. Raw SQL sees the stored
text: a raw read that hands the zone back to PostgreSQL converts it first. The
two goal tables keep a plain column, because a month repeats the text of its
version. `timezone-names.integration.test.ts` checks that the server knows every
name the app offers.

## Database scope (row-security observe mode)

Every unit of work carries a database scope: a tenant (`tenant-scope.server.ts`)
or named system work (`system-scope.server.ts`). Auth enters the session's
Organization in `resolveTenantContext` and `resolveStaff`, and reads the
membership that proves it under that Organization; an allowed
`decidePublicExecution` enters a public request's Organization; the delayed
execution gate runs Organization- and Property-scoped jobs and outbox consumers
under their Organization and tenant-cross or unscoped work as system work. A
process that serves requests declares itself in `getContainer`, after which
system scope throws; the lint rule `source-policy/system-scope` keeps the
module out of request code.

Every statement runs under the scope of the unit of work that sent it
(`statement-scope.server.ts`). Outside a transaction a pooled client's session
holds `app.scope` and `app.organization_id`; before a statement whose scope
differs from what the session holds, the client sets them, and the statement
waits for that setting and is refused if it failed. A client therefore never
runs one request's or job's statement under another's tenant, and an unscoped
statement clears what the previous user left. Transactions opened through
`createDatabase` also set both values with `set_config(..., true)`.
`tenant-scope.integration.test.ts` interleaves two tenants, an unscoped request
and system work on one client.

The request context, the scope store, the pool and the observer's state are
process-wide (`Symbol.for`): the production build inlines these modules into
both the Nitro chunk and the SSR chunk, and a statement must see the request
that sent it whichever copy created the pool. Server functions name their entry
point through `tracedHandler`; server routes through `runServerRoute`.

Some entry points have no tenant when they start, and look one up first:
the Google push webhook (the notification's location names a connected
Property), the Resend events webhook (the event's message id names a queued
email; suppression events name an address), the unsubscribe link (its signed
token names an email or digest row), public Portal pages and their link clicks
(the token or print code names a Portal), print downloads and stored media (the
asset names its owner), Better Auth's own routes (sign-in and the
Organization list are keyed by user) and the removed-access notice on
`/unavailable` (keyed by user, with no active Organization). Each needs a
resolver that reads only the key it was given before it enters the Organization
it found.

Nothing is refused yet and the application still connects with its existing
credential. `scope-observation.server.ts` watches every pooled client: a
statement on a table with an `organization_id` column and no scope, or with an
`organization_id = $n` parameter for another Organization, is counted and
logged each minute as `database scope observe: row security would refuse` by
reason, entry point and table, never by identifier. Each server function's
`request complete` line also carries its statement, autocommit, transaction and
scope-setting time (`db*` fields); the scope-setting time includes the session
settings above, which prices scoping every statement before policies are
enabled.

## Independent erasure evidence

`lifecycle/erasure-journal.server.ts` and its bucket adapter provide inactive
write-before-delete evidence for nonrepeating erasures. The operator exports the
existing bucket to a private local file; restore replay takes those entries
explicitly, never the restored ledger. Existing database receipt writers remain.
See [the journal procedure](../../../docs/operations/erasure-journal.md) for
45-day expiry, export, idempotent replay and activation prerequisites. The restore
verifier's local-file wiring and command-level proof remain required before any
journal-dependent erasure is activated.

## Schema history

`drizzle/meta/_journal.json` and its SQL files are the application schema history.
Applied entries retain their position, timestamps and SQL. `0133` creates Better
Auth's tables as the pinned runtime does, only on a database without them; its
entry is a `prerequisite`, so an empty database runs it before `0000`, whose
foreign keys reference them; once any file is applied it runs in journal order. `schema/auth.ts` mirrors those tables. Concurrent
indexes are one nontransactional journal file each (`0134` to `0149` adopted the
indexes an earlier deploy step built) and are declared in their table's model.

`migrate-journal.server.ts` serializes the journal with a session advisory lock.
Ordinary files and their journal rows commit together, one file at a time, with
a five-second lock-wait bound. Failed files roll back; completed files survive.
`migrate-journal.integration.test.ts` exercises actual PostgreSQL lock waits,
journal INSERT failures, cancellation, lock release and reruns.

Schema, journal, barrel, auth-mirror, DB-only construct, and deploy-runner parity are enforced by `src/shared/db/migration-verification.test.ts`, `src/shared/db/schema/schema-migration-parity.test.ts`, `src/shared/db/schema/migratable.test.ts`, and `src/shared/db/deploy-migration-runtime.test.ts`.

`test-fixtures/populated-upgrade/` pins a synthetic two-tenant PostgreSQL dump
and its byte digests. `populated-upgrade.integration.test.ts` restores it into
leased databases, runs pending deploy migrations, interrupts a file before and
after commit, and compares recovery and reapplication with an uninterrupted
upgrade. A planted row-dependent migration must fail. The same restored fixture
tests local-file erasure replay without a restored ledger, refuses an omitted
replayer and preserves the other tenant. This is an automated component proof;
the verifier's command-level replay wiring remains required before activation.
CI's `populated-upgrade` gate also boots the
released and candidate web/worker images on an internal network. Expands keep the
released image ready; contractions must make its migration probe refuse readiness.
Customer rows must survive every migration, reapplication and image boot, even
when the migration journal is unchanged.

## Change loop

```bash
$EDITOR src/shared/db/schema/<context>.schema.ts   # the model
$EDITOR drizzle/NNNN_<name>.sql                    # the migration, written by hand
$EDITOR drizzle/meta/_journal.json                 # its entry, appended last
DEPLOY_MIGRATE=1 pnpm db:migrate-deploy            # apply it to the local database
pnpm check:schema-drift
pnpm check:migration-journal
```

A schema change is a migration appended to the journal. The journal is history:
the beta database started empty on 2026-09-05, has applied every entry since and
keeps its data between deploys, so the journal is never regenerated and an
applied entry keeps its position, `idx` and `when`. Write the SQL by hand beside
the model change and append the journal entry under the rules of "Deploy and
recovery" below (the next `idx`, a `when` stepped from the entry before it, last
in the file). `pnpm check:schema-drift` compares the migrated database with
`structure.sql` and verifies every applied journal hash. The integration gate
also migrates a new empty database and requires the same canonical dump.

One command that looks like this loop is not it. `pnpm db:generate` diffs the model against drizzle-kit's newest snapshot, and
the snapshots in `drizzle/meta/` stop at `0013`, so it would restate every
change the hand-written migrations have made since.

Edit `db-constructs.sql` directly for functions, triggers, EXCLUDE constraints,
and DDL on Better Auth tables; its parser derives the register, and the
migration that changes one restates it (below). Put every construct expressible
by Drizzle in the model instead. If a function or trigger depends on a table or
column created after `0001`, state it only in its migration. The canonical dump
covers these constructs, including the Response Target exclusions (`0069`) and
the reply input rotation rule (`0180`).

An index on a continuously written table uses `CREATE INDEX CONCURRENTLY` in a
file headed `-- migrate:nontransactional` containing that one build, and is
declared in the table's model (`journal-concurrent-index-models.test.ts`). The
runner reuses a valid matching index, repairs an interrupted invalid one and
records a row only after a valid build. If recording fails, a rerun reuses the
completed index.

The retention sweep orders every batch by its rule's timestamp, so each rule
needs an index that leads with that column. For a delete a plain one is enough:
matched rows leave the range. A redaction keeps its rows, so everything it has
already cleared stays below the cutoff and a plain index makes each batch pass
all of it; a redaction rule needs a partial index whose predicate is the rule's
own `extraWhere`, which holds only the rows not yet cleared. A partial index
with any other predicate serves no rule: PostgreSQL uses one only when the
statement states its predicate. `retention/retention-rule-indexes.test.ts` fails
on a rule with no index its batch can use.

## Deploy and recovery

`pnpm db:migrate-deploy` runs the committed journal under the deploy identity
guard and advisory lock, refuses if the pinned Better Auth expects a table or
column the journal lacks, initializes provider-subject keys, then applies the
declared capability posture. `pnpm db:migrate` applies the journal;
`pnpm auth:migrate` runs pinned Better Auth directly (CI runs it first to prove
the journal adopts its tables).

New existing-table CHECK additions require `NOT VALID`; put `VALIDATE CONSTRAINT`
in a separate file so the validation scan cannot extend the DDL transaction.
The original tags, timestamps and SQL hashes of pre-existing history are retained
as compatibility exceptions in `legacy-migration-hashes.json`; edited SQL or a
different journal identity gets no exception. The runner also refuses a file
whose hash differs from its applied journal row.

Deploy readiness compatibility with the existing journal before appending any
migrations: an outgoing image that requires exact counts becomes unready as soon
as an expand is recorded. `readiness-migration-journal.test.ts` executes the pinned
previous revision's probe and journal; `readiness-rollout.integration.test.ts`
checks that transition against PostgreSQL, including the old journal table shape.
Only after both services run the compatibility release may auth/index adoption
append migrations and replace their existing provisioning paths.

Only explicitly supported expand forms bypass contraction preflight: new tables,
nullable column additions or additions with constant defaults, nonunique concurrent
indexes (whole-table, or partial on `column = constant` or `column IS [NOT] NULL`),
named `NOT VALID` constraints, separate constraint validation, and a `DO` block,
alone between breakpoints, that only creates new tables and their indexes when a
`to_regclass` test finds them missing. Every
other form requires reader-removal evidence, including unrecognised statements
and `ALTER COLUMN ... DROP DEFAULT`, which can break inserts from older images.

Thereafter expands preserve readiness for the previous image. An incomplete
journal keeps the new image unready. A contract file declares
`-- migrate:contract <reader-removal commit>`; deployment preflight reads the
target revision's SQL and checks the database journal for pending contractions.
Only pending contractions require verification of both healthy running web and
worker digests against their release's CI images and removal-commit ancestry
before any deploy mutation. A later applied contract makes an older journal
unready. The migration command itself still refuses an authority older than the
database.

Never delete an applied migration to revert application code. Recover forward,
rerun the journal and leave completed files intact. Keep long backfills outside
schema transactions. Each file holds acquired locks until its commit; the wait
bound limits waiting, not transaction duration.

`structure.sql` is the reviewed, schema-only PostgreSQL dump of a freshly migrated
reference database. `structure.server.ts` invokes `pg_dump` read-only, with no
owners, ACLs, comments, security labels, tablespaces or row data. The test lease
table is excluded. Only the dump envelope (client/server versions and random
restriction keys) and the client's transaction-timeout setting are normalized;
object SQL and function bodies remain verbatim. The checker requires PostgreSQL
16 `pg_dump`, matching the CI database major, for reproducible SQL rendering.
The same client major must generate and check the snapshot.

The read-only check selects its expected layout from the complete migration
history. A fresh history requires the canonical file unchanged. Only the original
beta history with the recorded 0001 hash, its matching pinned SQL file and all
other hashes and timestamps exact requires the original layout. That layout
adds the public pg_stat_statements extension after btree_gist and puts
propertyIds before staffParticipationId at the end of public.invitation.
Compare every byte of the normalized dump. A missing or ambiguous anchor, a
crossed history or any other difference fails. Writing the reference still
requires a fresh history.

After a schema migration, build a new disposable database through the supported
migration path, then record its structure:

```bash
pnpm check:schema-drift --write <disposable-database-url>
pnpm check:schema-drift <disposable-database-url>
```

Review the SQL diff with the migration. Never regenerate the reference from a
database being investigated for drift. The write command requires an explicit
disposable target and a complete journal with matching hashes. The operator
command and `migration-verification.test.ts` compare that snapshot against the
actual migrated database. `structure.integration.test.ts` proves empty-to-latest
equality and plants changes to tables, defaults, checks, indexes, foreign keys,
enums, function attributes and applied hashes. Construct integration tests retain
the changed-body, obsolete-overload and changed-trigger-event denials.

The journal is appended by hand. `migration-journal-order.ts` checks that each
entry's `idx` is its position, `when` rises, tags are unique, and every SQL file
has exactly one entry. Applied rows are matched by timestamp and verified by
file hash, including after a prerequisite commits before historical files.
The last `when` is dated ahead of the calendar: step a new entry from the
previous one (100,000,000 ms) instead of stamping real time.
`migration-journal-order.test.ts` runs the file check with no database.

The merge-base gate also compares the SQL files named by that base journal.
An edit, deletion or rename fails even when the journal entry itself is
unchanged; staged and unstaged changes are included. New migrations appended
after the base remain editable until they merge. A failed Git comparison fails
the gate rather than treating the SQL as unchanged. The unit tests use local
Git trees and need no database.

The journal is append-only: an entry already on `main` keeps its position, `idx`
and `when`, and a new entry goes after them, last. The file alone cannot show a
breach, because it cannot tell a new entry from one a deployed database has
applied. `pnpm check:migration-journal` (`scripts/check-migration-journal.ts`,
run by `lint:ci`) reads the journal at the merge base with `main` and fails when
one of its entries moved, changed or is gone. The case it exists for is a rebase
that keeps the branch's entry before the one `main` gained and raises that
entry's `when` so the file still rises: the deployed database would run `main`'s
migration a second time and skip the new one, and its row count would equal the
journal's, so the deploy runner's count check passes. After a journal conflict,
take `main`'s entries as they are and re-step only your own.

Functions and triggers are included in the canonical dump by full definition,
including signature, attributes, body and trigger events. SQL source parity tests
still hold `db-constructs.sql` against its historical baseline and later
restatements until those source files retire. Their SQL readers are test-only;
there is no second production construct comparator or name register in the drift
path.

A change to an attribute alone (volatility, strictness, parallel safety) can be
made with `ALTER FUNCTION` instead of restating the body, as `0075` did for the
two Property local-date functions; the file and its copy then carry the new
attribute and the comparator checks the migrated catalogue against them. A
function may be labelled `PARALLEL SAFE` or `PARALLEL RESTRICTED` only if its
body starts no subtransaction (a PL/pgSQL `EXCEPTION` clause does), writes
nothing and touches no sequence or setting; `db-constructs-parallel-safety.test.ts`
reads the file for that, and `local-date-functions-parallel.integration.test.ts`
runs the real functions in a forced parallel plan. PostgreSQL prints no clause for
`PARALLEL UNSAFE`, so a function stated with none is unsafe.

ADR 0074 names a forward-only exception to the baseline byte-copy rule:
`apply_merchant_ai_transition_v1` (migration 0084's definition) and
`merchant_ai_notice_material_changes_v1` (restated by 0100 with the 2026-11-06 notice) are
stated in `db-constructs.sql`, while 0001
and 0016 remain immutable historical SQL. The transition has only its live
27-argument signature, including the ceremony id; never recreate the retired
26-argument overload. `0120` also reconciles `start_google_execution_permit`,
removing the dormant credential-table branch while retaining live Disconnect
receipt authorization. The three retired tables must be empty under exclusive
locks before contraction; their enum types remain. Construct parity checks cover
these forward-only exceptions explicitly.

`0190` restates `fence_google_connector_departure_v1` so losing a legacy
comma-separated owner token fences Google connections in the same commit.
`0191` copies inherited public reply details to existing properties and retires
their account override markers. It preserves local overrides, including explicit
blanks, and leaves shared style and wording intact. Before 0190–0193,
deployment preflight requires 0189 in the database and verifies both running
images include the main commit that shipped 0189 with the v4 readers
([runbook §31](../../../docs/operations/runbooks.md#31-per-portal-looks)). Drain reply edits
and imports from the old writer during cutover. New shared public details
require an explicit account confirmation in the pilot.

`0192` matches Identity’s full JavaScript trim character set on both the
old and new owner tokens, including nonbreaking spaces under the C locale.
`0193` records the fenced connection lifecycle version on the same fact, so
delayed cleanup can target the departed grant even after reauthorization.

`0160` drops `inbox_handling_cycle_heads`, the retired mirror of the Inbox row's Handling Cycle facts; its reader-removal release is #2401 (`be64e5724`). The table held rows when it went, since nothing reads them.

`0161` drops `notification_category_defaults`, the retired copy of each person's category defaults; the Property-less rows of `notification_preferences` carry them. Its reader-removal release is #2569 (`561626a57`), after #2416 stopped the reads and #2435 stopped the writes. The table held no rows on the beta when it went.

`0129` drops the retired account tables, their guard functions and the grant enums.
`db-constructs.sql` stays a byte-for-byte copy of `0001`, so it still states the
triggers and functions that went with them; `structure.sql` is the authority for
what a migrated database holds. `organization_lifecycle_events` stays, unused. `auth-cli.ts` stops asking Better Auth for
`organizationRole` once the auth tables exist without it, so `auth:migrate` does not
recreate the table; `scripts/verify-auth-schema.mjs` fails if it reappears.

Never run `pnpm db:push` against a shared database; it bypasses the journal. <!-- doc-ref-ignore: a command the text forbids, not a script to run -->

## Seed and auth mirror

`db-seed.sql` contains control-plane rows read but not written by the application:
AI operation/routing catalogues, Metric definitions, and cell topology. Rebuild it
from an approved fully migrated database when a catalogue changes; a DDL-only
baseline leaves those paths fail-closed.

The seed also leaves every Google content capability denied and every AI
capability killed. The deploy runner lifts only the ones the environment declares
(`GOOGLE_CONTENT_CAPABILITIES_ALLOWED`, `AI_CAPABILITIES_ENABLED`) and only while
they are still that seed default — ADR 0032, amended 2026-09-29.

`schema/auth.ts` must match the committed auth SQL (`0133` and later auth
migrations) and pinned Better Auth configuration, including names, types,
nullability, and defaults. DB-only DDL on those tables lives in
`db-constructs.sql` and is parity-tested.

## Boundaries

`pnpm ops db-roles --owner <migration-role>` reports the runtime-role posture
using `DATABASE_URL`. An explicit `--apply` creates `repkey_app` without RLS
bypass and `repkey_system` with bypass, and grants DML/sequence access to existing
and future public tables owned by the migration role. The connection must be a
database administrator for apply. The command refuses unsafe existing roles,
runtime ownership or memberships, PUBLIC object-creation grants, and unsafe default
privileges from any creator (including global defaults) rather than changing them.
It verifies grants before committing. It does not set passwords,
change service connections or enable RLS. Credentials remain operator-managed;
only the worker may receive the system role's credentials. Request/worker scope
wiring and restricted-role PostgreSQL proofs must precede runtime cutover.
`db-roles.integration.test.ts` exercises the command against PostgreSQL in required
CI, including current/future grants, role safety, idempotency and transactional rollback.

Contexts import schema tables only inside their own infrastructure. Routes,
components, domain, application, and server adapters never access the DB runtime
directly. Tests use `db/testing/` leases and cleanup helpers; production modules
must not import them.

Database and test-support import boundaries are enforced by `oxlint.config.ts` and `scripts/check-architecture-boundary-controls.mjs`.
A table with one owner is written only from the owner's files: `eslint-rules/schema-writers.mjs` lists the owners (Reply tables, audit events, notifications) and fails a second writer outside tests and `testing/` helpers.

## Editable reply data

`schema/reply-delivery-columns.ts` and `schema/reply-local-selections.schema.ts`
describe the draft origin, approval and local selection records. Migrations
0169–0174 allow the served writer to keep working during expansion.

0175 widens the checks on both ordered repair lists for staged written
drafts. It replaces two checks in one transaction. The journal treats the
constraint drops as a contraction, so the usual web and worker compatibility
preflight applies. 0176 validates both checks separately. Keep the SQL lists
in the order of `REPLY_REPAIR_FAULTS` when adding new repair reasons.

0177–0179 build the three unique stage indexes concurrently. They enforce one
operation per stage and actor request, one first operation per request, and one
repair per writer operation. 0180 installs the source version default, rotation
trigger and `NOT VALID` null check together. Existing null versions stay eligible
for the bounded backfill until they are next updated. Record the successful
backfill report before validating the null check. Both the unique indexes and
source rotation require the verified compatibility deployment on web and worker.

0181 builds the composite source key concurrently. 0182 attaches it, binds
each selection to the current source, and installs the triggers that remove
selections on rotation or lapse and shorten their expiry with the source.
0183 validates the foreign key. 0184 adds complete v5 provenance and tracks
changes to reviewed inputs, adoption and local details in the Reply revision
and adoption triggers. Existing template writes and v2 provenance remain
available for legacy replies. 0186 adds v3 measurements with a fixed unrecorded
rating band and null case. 0185 and 0187 validate their respective checks.

`ai/draft-measurement-authority.ts` scopes a generation to its admitted
writer and any valid repair. `ai/draft-measurement-assignment.ts` follows a
saved generation across reply revisions. `ai/draft-measurement-report.ts`
also counts charged stages that produced no visible draft. Local-only
actions create no operation or provider measurement.

## Verification

The worker's daily retention entry point is active. An owner-approved release set
`retention/scheduled-retention-activation.ts` to active after a read-only per-rule
trial, a check that all backups, including Manual, meet the 30-day ceiling, and a
check that no reply in an uncertain publication state would lose its permit. Its
deletions are age-based, so they need no replay after a restore: the next run
deletes again what the restore brought back. Only another owner-approved release
may switch it off. Queue data and operator enqueue confirmation cannot override
this switch. The isolated restore command retains direct apply.

Worker, trial and restore use the composed retention registry. Each static rule is
bounded to 100 batches of 500 rows by default and resumes from remaining eligible
rows. Capped evidence has outcome `failed`, code `retention_capped`, so the
existing retention failure alert remains raised until a later pass drains it.
Cleanup cannot start without evidence; one failed subject does not block others.
Oldest-overdue and missed/interrupted sweep monitoring must be completed with the
observability owner before activation; the capped-run alert alone does not cover it.

Run the change loop for schema work. Use real PostgreSQL tests for migrations, constraints, transactions, locks, tenant isolation, and drift. Unit tests are appropriate only for pure parsing/comparison helpers.
