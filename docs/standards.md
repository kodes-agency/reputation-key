# Codebase Standards

**Status:** Accepted
**Date:** 2026-06-02
**Scope:** Entire `reputation-key/oslo` codebase

This document codifies naming, structural, and documentation standards for every
bounded context. It is subordinate to external obligations, the approved product
contract, and accepted superseding ADRs. A retained historical implementation is
never product authority merely because it predates this document.

## Standards tiers and enforcement

| Tier                | Meaning                                                                                                                               | Enforcement                                                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **Invariant**       | Product correctness, authorization, tenant/data boundaries, durable state, recovery, capability posture, and client/server isolation. | Mechanically blocks every changed path and, where stated by a gate, the whole repository. No grandfathering.                      |
| **Maintainability** | Consistent interfaces, event/use-case/repository shapes, file names, factory forms, and documentation structure.                      | Required for new or materially modified code; existing variance migrates context-by-context and does not justify unrelated churn. |
| **Guidance**        | Readability and presentation preferences that do not change behavior or architectural boundaries.                                     | Review or formatter guidance; never a release claim by itself.                                                                    |

**No double casts in production** (`x as unknown as T`, `<T><unknown>x`): the cast erases the type check, so a wrong shape fails at runtime instead of in the build. Production code under `src/` fixes the types instead: a guard or schema, a wider parameter, `db.execute<Row>(...)` for raw rows, or one typed helper such as `transactionAsDatabase`. Tests, stories, test fixtures and test-support folders (`testing/`, `__fixtures__/`, `*-fixtures.ts`, `*.stories.*`) are exempt. A cast a trust boundary truly needs (a branded constructor, an SDK typings gap) carries `// eslint-disable-next-line local/no-restricted-syntax -- <reason>`; the seven files that already had one are listed with their reasons in `DOUBLE_CAST_BOUNDARIES` in `oxlint.config.ts`. The selector is `eslint-rules/double-cast-selector.mjs`, tested by `scripts/ci/double-cast-selector.test.ts`, and `oxlint.config.ts` lists it in every block that sets `local/no-restricted-syntax`, so the ban is enforced by lint.

**Async Button actions pass `pending`** (`pnpm check:async-button-actions`, run by `lint:ci` and the typecheck job): an element whose props take `pending` (`Button`, `IconButton`, `LoadMoreButton`) must be given `pending` when its `onClick` returns a promise, so the button is disabled, shows its spinner and cannot start the action twice (`src/components/ui/button.tsx`, the Button row of `src/components/CONTEXT.md`). Pass `isPending` from `useAction` or the mutation, and a `pendingLabel` when the label should change. The check type-checks the repository once (about 2 s) and matches the element against the `pending` prop in its own type, which `@typescript-eslint/no-misused-promises` cannot: that rule needs type-aware lint of the whole tree (about 90 s) and also flags `navigate()` on a menu item and `onNavigate` props, which need no pending state. A handler that starts the work and returns nothing (`() => void run()`) passes, and so do `asChild` and spread elements.

**Test-only modules** (`pnpm check:test-only-modules`, run by `lint:static` beside `check:layout`): a module under `src/` that only tests, stories, `*.test-fixtures.ts`, `e2e/` or `.storybook/` import is test support in a production folder. Move it next to the story or test that uses it, into `.storybook/`, or rename it `*.test-fixtures.ts`. Routes, the entry points in `.fallowrc.json` and `tsup.config.ts`, and modules already named as test support (a `fixture`, `harness`, `stories` or `story` word in the file name, `__fixtures__/`, `testing/`, `src/shared/architecture/`, `src/shared/governance/`) are exempt. A module that is built and tested but not wired into production yet is listed with its reason in `UNWIRED_MODULES` in `scripts/ci/check-test-only-modules.ts`; the check fails on an entry that is no longer test-only, so the list shrinks as features are wired in.

---

## 1. Event Standards (Invariant for meaning/envelope; Maintainability for shape)

### 1.1 Naming: `context.entity.verb`

Every event `_tag` follows `context.entity.verb`:

| Segment   | Rule                                                                                                                                        | Example     |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `context` | Bounded context name (ai, feed, guest, identity, inbox, integration, portal, property, reporting, review); see grandfathered prefixes below | `review`    |
| `entity`  | Domain entity name (can contain underscores for multi-word: `portal_link`, `google_account`)                                                | `reply`     |
| `verb`    | Past-tense action (can contain underscores: `status_changed`, `visibility_changed`)                                                         | `published` |

**Shorthand:** When `context === entity`, omit the entity segment: `review.created` (not `review.review.created`).

**Hyphens forbidden.** Use underscores: `review_link` not `review-link`. `role_changed` not `role-changed`.

| Before (non-standard)       | After (standard)                        | Rule applied                      |
| --------------------------- | --------------------------------------- | --------------------------------- |
| `reply.published`           | `review.reply.published`                | Add context prefix                |
| `feedback.submitted`        | `guest.feedback.submitted`              | Add context prefix                |
| `scan.recorded`             | `guest.scan.recorded`                   | Add context prefix                |
| `member.invited`            | `identity.member.invited`               | Add context prefix                |
| `organization.created`      | `identity.organization.created`         | Add context prefix                |
| `review-link.clicked`       | `guest.review_link.clicked`             | Hyphen→underscore, context prefix |
| `member.role-changed`       | `identity.member.role_changed`          | Hyphen→underscore                 |
| `inbox.status.changed`      | `inbox.inbox_item.status_changed`       | Add entity segment                |
| `google_account.connected`  | `integration.google_account.connected`  | Add context prefix                |
| `property_import.completed` | `integration.property_import.completed` | Add context prefix                |

**Grandfathered prefixes.** Some persisted tags predate the current context names
and keep them: `goal.*` and `metric.*` (Reporting; context names before WP3.4) and
`portal_group.*`, `portal_link.*` and `portal_link_category.*` (Portal; the
standard form would be `portal.portal_link.*`). They are stored in
`outbox.event_type` and keyed in `src/shared/events/registry.server.ts`, so
renaming one is a data migration, not a find-and-replace. Do not model new events
on them. Retired context names are not valid prefixes: `activity` and
`notification` (now `feed`), `dashboard` (now `reporting`), `staff` (now
`identity`), and `team`, `badge` and `leaderboard` (deleted 2026-09-06).

### 1.2 Type naming

TypeScript type name = `PascalCase(tag)` with all dots removed and context-entity deduplication:

| Tag                        | Type name                                           |
| -------------------------- | --------------------------------------------------- |
| `review.reply.published`   | `ReviewReplyPublished`                              |
| `guest.feedback.submitted` | `GuestFeedbackSubmitted`                            |
| `identity.member.invited`  | `IdentityMemberInvited`                             |
| `inbox.inbox_item.created` | `InboxItemCreated`                                  |
| `review.created`           | `ReviewCreated` (shorthand: context=entity, no dup) |

### 1.3 Constructor naming

`camelCase(TypeName)`: `ReviewReplyPublished` → `reviewReplyPublished`.

### 1.4 Constructor validation

All event constructors SHALL include minimal assertions for impossible states:

```ts
export const inboxItemStatusChanged = (
  args: Omit<InboxItemStatusChanged, '_tag' | 'eventId'>,
): InboxItemStatusChanged => {
  assert(
    args.oldStatus !== args.newStatus,
    'Status change must transition to different status',
  )
  assert(args.organizationId !== '', 'organizationId required')
  return {
    _tag: 'inbox.inbox_item.status_changed',
    eventId: crypto.randomUUID(),
    ...args,
  }
}
```

Assertions throw in development. They do NOT change the return type (no `Result<T,E>`).

### 1.5 Event envelope

Every event type SHALL include these envelope fields:

```ts
type BaseEvent = Readonly<{
  eventId: string // UUID, generated at emit time by the constructor
  occurredAt: Date // Caller-provided (use case injects deps.clock())
  correlationId: string | null // Groups related events (bulk ops, workflows)
}>
```

- `eventId` is auto-generated inside the constructor. Callers do not pass it.
- `occurredAt` is caller-provided for test determinism. Add assertion: `assert(args.occurredAt instanceof Date)`.
- `correlationId` is optional — pass the same value when emitting multiple related events from one use case.

### 1.6 Flat payload

Event data stays flat at the root (no `data: { ... }` wrapper). Envelope fields (`eventId`, `occurredAt`, `correlationId`, `organizationId`) are siblings of domain-specific fields.

### 1.7 Union naming

One union per context: `{ContextName}Event`. Merge sub-entity unions:

```ts
// Before
type ReviewEvent = ReviewCreated | ReviewUpdated | ReviewExpired
type ReplyEvent = ReplyPublished | ...

// After
type ReviewEvent = ReviewCreated | ReviewUpdated | ReviewExpired
  | ReviewReplyPublished | ReviewReplySubmitted | ReviewReplyApproved | ReviewReplyRejected
```

### 1.8 File organization

One event module per event family in the area's `domain/`: `events.ts`, or `<family>-events.ts` where an area holds more than one (Reporting's `goal-events.ts` and `metric-events.ts`, Reputation's `review-events.ts` and `inbox-events.ts`). `src/shared/events` may import only these modules.

### 1.9 Field naming standards

| Concept        | Standard field name                                                 | Notes                                                            |
| -------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Timestamp      | `occurredAt`                                                        | Not `recordedAt`, not `createdAt` (that's for DB rows)           |
| Actor          | `userId`                                                            | Not `authorUserId`, `inviterId`, `changedBy`                     |
| Action target  | Descriptive: `assignedTo`, `removedBy`                              | These identify the SUBJECT of the action, not the actor          |
| Organization   | `organizationId`                                                    | Already consistent                                               |
| Property       | `propertyId`                                                        | Must be present on every event emitted by a use case that has it |
| Source origin  | `source: 'web' \| 'import'`                                         | Set at emit time                                                 |
| Ordered fields | `id, organizationId, propertyId, userId, ...payload..., occurredAt` | Required IDs first, data in the middle, timestamp last           |

---

## 2. Use Case Standards (Invariant for authorization/errors; Guidance for type shape)

### 2.1 Type naming (Guidance — not gated)

This naming shape is guidance, not a gated requirement. New or materially modified use cases should export three types:

```ts
type {UseCaseName}Input = Readonly<{ ... }>    // What the caller passes
type {UseCaseName}Deps = Readonly<{ ... }>     // Dependencies injected at build time
type {UseCaseName} = ReturnType<typeof useCaseFn>  // Return type for consumers
```

Example:

```ts
export type AddInboxNoteInput = Readonly<{ ... }>
export type AddInboxNoteDeps = Readonly<{ ... }>
export type AddInboxNote = ReturnType<typeof addInboxNote>
```

**Shared deps:** Multiple use cases in the same file MAY share a single deps type if all dependencies are identical. Example: `ReplyDeps` for 6 reply operations.

**Error contracts (Invariant):** Pure domain validation and constructors return the local synchronous `Result<T, TaggedError>` from `#/shared/domain/result`. Application use cases throw real, enumerable tagged errors for business failures; do not propagate `Result` through async orchestration only for ceremony. Ordinary alternatives use explicit outcome unions. Infrastructure failures are translated only when the domain can handle them meaningfully. The delivery boundary maps tagged errors once to safe server errors and sanitizes unexpected programmer, configuration, or corrupt-state failures. See `src/contexts/CONTEXT.md` for the authoritative layer table.

### 2.2 Steps in order

```
1. Authorize     — can(role, 'resource.action')
2. Load entities — repo.findById()
3. Check rules   — domain rules, invariants
4. Build domain  — smart constructor, returns Result
5. Persist       — repo.insert() / repo.update()
6. Emit events   — await deps.events.emit(constructor({ ... }))
7. Return        — domain object or DTO
```

Skip steps that don't apply. Query: (1) + (5) + (7). Mutation: all 7.

---

## 3. Build Function Standards (Invariant for boundaries; Maintainability for shape)

### 3.1 Return shape

Every context build function SHALL return `publicApi` plus NAMED capability groups.
A capability group states what a class of consumer may do; it never publishes a
repository, a command store, or a bag of use cases. The one set of use cases a
build publishes is its request surface, which sits on `publicApi` under the rules
below.

```ts
type ContextApi<T> = Readonly<{
  publicApi: T            // Cross-context boundary. Only this is imported by other contexts.
  worker?: { ... }        // Job/consumer registration and worker-owned operations.
  maintenance?: { ... }   // Bounded, reviewed operator repair capabilities.
  lifecycle?: { ... }     // Cross-context workflow authority (no request surface).
  webhook?: { ... }       // Authenticated provider ingress handlers.
  // Additional context-named groups where the context genuinely owns one,
  // e.g. `responsibility`, `assignments`, `delivery`, `uploads`, `lookups`.
}>
```

- `publicApi` — the ONLY cross-context boundary. Types, query functions, ports.
- `publicApi` is also what a context's own server adapters (its `server/`
  functions and its API routes) call through the container, so it carries the
  context's **request surface**: the application functions those adapters
  invoke, under a named member where a context has many (`management` in
  Property and Portal, `requests` in Identity and Guest, `reply` in Review,
  `connections`, `oauth`, `imports` and `performance` in Integration). Three
  rules keep that from being a leak. Each has exceptions in the code today, and
  an exception stands only where the owning `CONTEXT.md` names it:
  - a request-surface member holds application functions: not a repository, a
    command store, a worker control or an irreversible lifecycle phase. The
    named exceptions: Portal's scope lookups (repository reads published as
    they are) and its destination revalidation (the worker's control),
    Integration's `imports.findInitiator` (a store read) and OAuth callback
    controls, Guest's session and abuse controls;
  - a function on it that acts for a signed-in member is held to §2.2 and
    authorizes that member itself, so calling it without its server function
    gains nothing. The named exception: Integration's
    `oauth.getAuthorizationUrl` leaves authorization to its server function. A
    function with no member to authorize (a guest's request, an invited
    registration) is admitted by its adapter instead, which
    `src/shared/architecture/server-function-policy-exemptions.ts` lists with
    what admits it;
  - the request surface is not a cross-context API. Another context's
    application code is typed against a narrow `…PublicApi` type from
    the area's `public-api.ts`, or against a port the composition root fills,
    and neither names it. A server adapter reads the whole container, so only
    this rule keeps one from calling another context's surface. The named
    exceptions: Reporting's Portal results adapter calls two reads on Portal's
    `management`, and the composition root fills one of Feed's ports from
    Integration's `imports.findInitiator`.
- Every other group is named for the CAPABILITY it grants, not for the layer it
  came from. `portal.responsibility.releaseForUser` is a capability;
  `portal.internal.repos.portalResponsibleManagerRepo` is a leaked repository.

**The composition root consumes capability groups only.** It does not read a
context's private wiring, and there is no production `.internal` reach-through.

`internal` MAY be retained by a context as its own private wiring seam — for
example so the context's `build.test.ts` can assert construction — but it is
never an input to composition, and no other context may import it. A build that
publishes `internal.repos` for the composition root to consume does not meet
this standard.

See `docs/architecture/composition-and-process-boundaries.md` for the process
boundaries these capability groups are projected onto.

---

## 5. Repository Standards (Invariant for tenant scope; Maintainability for shape)

### 5.1 Port naming

- Interface: `{EntityName}Repository` (e.g., `InboxRepository`)
- Factory: `create{EntityName}Repository(db)` returning the interface
- File: `src/contexts/<name>/application/ports/<entity>.repository.ts`

### 5.2 Port signatures

- `insert(entry: DomainType): Promise<void>` — accepts the full domain type, no `Omit`
- `findById(id, orgId): Promise<DomainType | null>` — tenant-scoped
- `update(entry: DomainType): Promise<DomainType>` — full replacement
- Domain-generated IDs — no `defaultRandom()` on schema columns. Constructor receives ID from use case.

---

## 6. Dependency Rules (Invariant)

Re-affirming from `src/contexts/CONTEXT.md`:

| Layer             | Imports from                                        | Forbidden                        |
| ----------------- | --------------------------------------------------- | -------------------------------- |
| `domain/`         | itself, `shared/domain/`                            | async, I/O, framework imports    |
| `application/`    | `domain/`, `shared/domain/`, `shared/events/`       | DB queries, HTTP, React          |
| `infrastructure/` | `domain/`, `application/`, `shared/`, external libs | Business rules, HTTP routing     |
| `server/`         | `application/`, `shared/`, TanStack Start           | Business logic, direct DB access |

Cross-context: import ONLY from the area's `public-api.ts` at its root. Never from `domain/`, `infrastructure/`, `server/`.

---

## 7. Migration Path

Existing maintainability variance is migrated deliberately. It does not exempt
an existing path from an Invariant. When materially refactoring a context:

1. Standardize `_tag` values and type names (Section 1)
2. Add event envelope fields and constructor assertions (Sections 1.4–1.5)
3. Standardize field names (Section 1.9)
4. Standardize build function return shape (Section 3)
5. Standardize use case type exports (Section 2)
6. Update all subscribers and emitters

New contexts MUST follow all Invariant and Maintainability standards from
inception.

## 8. File Naming and Factory Standards

### 8.1 File name conventions by layer (Guidance — not gated)

| Layer                         | Convention                                        | Example                                                             |
| ----------------------------- | ------------------------------------------------- | ------------------------------------------------------------------- |
| Domain                        | camelCase, single file per concept                | `constructors.ts`, `events.ts`, `types.ts`, `rules.ts`, `errors.ts` |
| Application ports             | kebab + `.port.ts` suffix                         | `review.repository.ts`, `attention-signals.port.ts`                 |
| Application use-cases         | kebab-case (mirrors use case name)                | `get-dashboard-data.ts`, `submit-reply.ts`                          |
| Area public API               | always `public-api.ts`, at the area root          | `public-api.ts`                                                     |
| Infrastructure repos          | kebab + `.repository.ts`                          | `review.repository.ts`                                              |
| Infrastructure adapters       | kebab + `.adapter.ts`                             | `attention-signals.adapter.ts`, `db-user-lookup.adapter.ts`         |
| Infrastructure mappers        | kebab + `.mapper.ts`                              | `goal.mapper.ts`                                                    |
| Infrastructure jobs           | kebab + `.job.ts`                                 | `purge-expired-reviews.job.ts`                                      |
| Infrastructure event handlers | kebab + directory name                            | `on-review-created.ts`                                              |
| Server functions              | kebab-case                                        | `attention-signals.ts`, `auth-settings.ts`                          |
| Build function                | always `build.ts`                                 | `build.ts`                                                          |
| Schema                        | kebab + `.schema.ts` (single word: dot-separated) | `property.schema.ts`, `google-connection.schema.ts`                 |

### 8.2 Test file naming (Guidance — not gated)

Test files should mirror the source file name with `.test.ts` / `.test.tsx` appended:

| Source                  | Test                         |
| ----------------------- | ---------------------------- |
| `constructors.ts`       | `constructors.test.ts`       |
| `get-dashboard-data.ts` | `get-dashboard-data.test.ts` |
| `review.repository.ts`  | `review.repository.test.ts`  |

The name selects the Vitest project (`vitest.config.ts`). Tests that need
PostgreSQL are named `<source>.integration.test.ts`, beside the source, and run
in the serial `integration` project; `unit` excludes them. A load test is named
`<source>.load.test.ts` and runs only in the `load` project (section 8.5); neither
`unit` nor `integration` nor CI picks it up. The folder a test sits
in selects nothing, so a test keeps its project when it moves. A unit test for a `repositories/` source sits one level up
(`infrastructure/<source>.test.ts`) so it stays in `unit`.

### 8.3 Running only the affected tests (Guidance — not gated)

`pnpm test:affected` runs the unit tests whose imports reach a file changed
since the merge base with `origin/main`, committed or not, plus every test that
reads the repository as text (`scripts/ci/text-reads.baseline.json`), which no
import connects to what it reads. `--project=integration` does the same for the
integration tests against the test database; `--since=<ref>` compares with
another ref. It is a quicker loop before pushing, not a replacement: CI runs
every test, and a change to `package.json`, the lockfile or a Vitest config
selects every test.

### 8.4 Monthly mutation sample (rule 31)

Once a month, run `pnpm mutation:sample` (unit tests) and
`pnpm mutation:sample --project=integration` (against the test database). It
plants a few small faults in each module listed in
`scripts/review/mutation-targets.json`, the modules that decide tenant policy,
attempt fences and period clocks, and runs the tests that import that module
against each fault. The seed is the month, so every month samples other sites.
A fault no test catches is reported with the fault that module must not let
through. Add the missing assertion, or note in the report why the change cannot
be observed. When such a module moves or a new one takes over the decision,
update the list; a unit test checks that every listed path exists.

### 8.5 Load test for Review Analysis capacity (Guidance — not gated)

`src/contexts/ai/replay/capacity.load.test.ts` measures what the import
capacity design (ADR 0058) promises, in real time, against the real code: the
backlog hand-out, the drain pump, the enrollment feed, the Redis lane admission
and the analysis use case, with only the provider replaced by a fake that
answers after a log-normal delay (median 2.8 s, sigma 0.68, seeded) with a
payload that passes production acceptance. It is not run by CI, because a run
takes from minutes to hours and needs a database of its own.

```
export TEST_DATABASE_URL=postgresql://test:test@localhost:5432/<scratch database>
export REDIS_URL=redis://localhost:6379/<scratch redis database>
LOAD_SCALE=0.05 pnpm test:load            # smoke: every scenario at 5% of its size
pnpm test:load -t "hand-out cost"         # one scenario, full size
```

- The database and Redis must be local and dedicated: the test owns
  `ai_review_analysis_backlog` (it truncates it) and every organization named
  `ai-load-*`, and clears Redis's `ai-admission:*` keys. It refuses a remote host
  or the configured application database.
- `LOAD_SCALE` (default 1, above 0 and at most 10) scales every size. A run that
  finishes before its ramp is over reports its rate without judging it.
- The scenarios are (a) one Property of 10,000 reviews fed by its enrollment,
  (b) 100 Properties of 750 reviews in one Organization with another
  Organization's live reviews meanwhile, (c) the hand-out's cost with 500,000
  entries queued, and (d) an Organization whose policy refuses it beside others.
  At full size (a) takes 30 to 50 minutes, (b) about an hour (it stops when the
  newest stage is done and projects the rest), (d) up to two hours (it runs the
  others twice), and (c) under a minute.
- Each scenario prints a table (target, measured, PASS or FAIL) and writes the
  same rows to `test-results/load/*.json`. Settled analyses per minute are read
  back from `ai_property_aggregate_settlements`; lock timeouts (55P03),
  statement timeouts and deadlocks are counted from what the code logs.
- The fake provider stands in for the provider's network time and nothing else.
  The relay that hands pinned events to their consumer, and the drain and sweep
  schedules, run from timers in the test process instead of BullMQ.

## 9. Code Quality Tooling (Invariant gates plus Maintainability migration)

Fallow (dead-code, complexity, duplication) is a devDependency. Config: `.fallowrc.json` (audit.gate: new-only). No count of the issues main already carries is kept: its `regression.baseline` block is all zeroes.

Self-check a changeset before committing:

```bash
pnpm exec fallow dead-code --changed-since origin/main --format json
```

Clean → proceed. A newly-orphaned export/file → remove it, but **confirm reachability first** with `pnpm exec fallow dead-code --trace <file>:<export> --format json`. Never delete to silence a finding.

**CI gate:** `.github/workflows/fallow.yml` runs `fallow audit --gate new-only` on every PR — the shared source of truth. It fails only on issues a PR introduces; the issues main already carries never block.

**WIP caution:** the issues main already carries may include unused exports/files in active work. Do not delete flagged WIP symbols without a `trace` confirming they are truly dead. Prefer `@expected-unused` or leave them for the feature to complete.

**File-length ratchet** (Oxlint's native `max-lines`, configured in `eslint-rules/file-length.mjs` and run by `pnpm lint`; a hashbang line counts): a production module under `src/components`, `src/contexts`, `src/shared`, `src/routes`, `scripts` or `server` may hold at most 800 counted lines (blank and comment-only lines are free). The modules already past it are grandfathered in `scripts/ci/file-length.baseline.json`, each with its own ceiling, and may not grow. After shrinking a module, run `pnpm file-length:tighten`: it lowers every entry to the file's current count, drops those back under the limit, and never raises one. `pnpm lint` also fails on any inline `eslint-disable` of `max-lines`, `test-quality/*` or `source-policy/component-server` (`scripts/check-lint-suppressions.mjs`).

**Lint warning cap** (`oxlint --max-warnings <n>`, the first step of `pnpm lint`; the number is written once, in the `lint` script of `package.json`): the cap is the baseline of the `ui-pattern/*` rules that guard the pattern index in `src/components/CONTEXT.md` and are set to `warn`. The number is how many sites those rules still have, so a new site fails lint with "too many warnings". Oxlint counts every warning it prints, so two other things fail the same way: an `eslint-disable` or `oxlint-disable` comment that no longer suppresses anything (`options.reportUnusedDisableDirectives` is `warn`), and a site of `@tanstack/query/no-rest-destructuring`, the one other rule at `warn` (it arrives at that severity with the TanStack Query recommended set, and has no site). The cap counts all rules together, so it does not stop one site being traded for another. Remove a site and lower the number in `package.json` in the same change; never raise it to get a change through. A rule with no site left becomes `error` in `oxlint.config.ts`, which only the owner edits.

**Lint engine** (`oxlint.config.ts`, Oxlint 1.98.0): Oxlint replaced ESLint to cut the lint step to about a third (ESLint 61–87 s, Oxlint 27–29 s wall time on a 10-core laptop) and to drop the TypeScript 6 dependency that typescript-eslint needed. There is one lint config, `oxlint.config.ts`, and only the owner edits it. Native rules cover the core and `typescript/` sets. The repo's own rules and the third-party plugins (boundaries, security, TanStack Query, react-hooks) run as JS plugins from `eslint-rules/`, a folder name kept to limit churn. `eslint-plugin-react-hooks` is loaded under the alias `react-hooks-js`, so its rule ids and its directives are spelled `react-hooks-js/<rule>`. `tooling/typescript-eslint-utils-lite` is a small stand-in for `@typescript-eslint/utils`, which those plugins import and which would otherwise pull ESLint back in. `pnpm lint` passes `--disable-nested-config`, and a gate in it (`scripts/check-lint-suppressions.mjs`) fails on a nested Oxlint config (`.oxlintrc.json`, `.oxlintrc.jsonc` or `oxlint.config.*` below the root), a `.eslintignore`, and any source file, tracked or not ignored, that is missing from the files `oxlint --debug=files` lists, other than the generated files `oxlint.config.ts` ignores. That covers a file `.gitignore` hides and a name Oxlint never lints (`.min.`, `-min.` or `_min.` before the extension, as in `range-min.tsx`). The plugins' recommended rule sets are read from the plugins, as the ESLint config did, so a plugin release that adds a rule turns it on, and `scripts/ci/oxlint-rule-coverage.test.ts` then fails until the rule has a probe. Accepted differences from ESLint that do not weaken a rule: `max-lines` reports at the last line of the file, not at the line after the limit; `no-unused-vars` reports a variable that is assigned and never read at its declaration, not at its last write; `no-class-assign`, `no-const-assign`, `no-redeclare` and `prefer-const` (a variable declared and then assigned once) also report at the declaration, so a disable comment for them sits there; `no-fallthrough` accepts only a comment of the form `// falls through` (ESLint accepted any comment matching `/falls?\s?through/i`, such as `// deliberately falls through`); `max-lines` counts a hashbang line, which ESLint treated as a comment (+1 on the hashbang scripts); columns differ for `no-useless-catch`, `use-isnan`, `no-prototype-builtins` and `no-this-before-super`; `/* global x */` and `/* eslint rule: "off" */` comments are ignored; a line comment `// eslint-disable <rule>` disables to the end of the file, where ESLint ignores that form; `Temporal` is not a built-in global for `no-undef`; `oxlint --fix` does not remove unused disable directives and does not fix `no-extra-boolean-cast`; `no-unused-vars` also reports a member of an exported `declare namespace`; `no-unsafe-optional-chaining` sees through `as` and `!` (`(a?.b as T).c`); and sloppy-mode `.js` and `.cjs` code (an octal literal, `with`) that typescript-eslint refused to parse is linted, so `local/no-octal` and `local/no-dupe-args` report there. Accepted differences that weaken a rule, each kept as a probe in `KNOWN_GAPS` (`scripts/ci/oxlint-rule-fixtures.ts`) that fails once Oxlint reports it: `no-unused-vars` does not run on declaration files (`.d.ts`, `.d.mts`, `.d.cts`), for imports and every other declaration; today those are `src/vite-env.d.ts`, `eslint-rules/double-cast-selector.d.mts`, `eslint-rules/file-length.d.mts`, `scripts/check-lint-suppressions.d.mts` and `scripts/oxlint-fixtures.d.mts`, and `tsc` does not report an unused declaration there either; `typescript/no-duplicate-enum-values` misses duplicates written with a sign (`X = -1, Y = -1`, or `+1` beside `1`; the repository has no enums); `typescript/no-unnecessary-type-constraint` misses a parenthesised constraint (`T extends (unknown)`), which Prettier rewrites without the parentheses; and `no-array-constructor` misses an optional call (`Array?.(1, 2)`). Oxlint can treat a TypeScript semantic error as fatal where typescript-eslint parsed it, so lint can fail on a file that `tsc` accepts; fix the file.

**TypeScript 7** (`package.json`): `typescript` is TypeScript 7.1 (exact pin), so `tsc` and `pnpm typecheck` run the native compiler (both projects in about 5 s). The checks under `scripts/` and `src/shared/architecture/` that parse or type-check source use `typescript/ast` (syntax) and `typescript/sync` (programs, the checker, config files); the root `typescript` export is only `{ version }`. Parse a file with `parseSource` from `src/shared/architecture/parse-source.ts`: the API talks to one compiler process per Node process, which it starts on first use. Anything that needs the old JavaScript compiler API (`ts.createProgram`) does not work on this package; Storybook's `react-docgen-typescript` engine and tsup's `dts` options are in that group, so leave them off.

**Formatting** (`oxfmt.config.ts`, oxfmt 0.83.0, exact pin): oxfmt is the only formatter, for TypeScript, JavaScript, JSON, Markdown, YAML, CSS and TOML; `pnpm format` writes, lint-staged formats the staged files at commit, and `pnpm format:check` (CI) checks. The options and the ignore list are in `oxfmt.config.ts`; do not add a Prettier config, which would make editors and agents reformat files that `format:check` then rejects. oxfmt is pre-1.0 and its output can change between versions, so upgrade it only in a commit that also runs `pnpm format`. A commit that only reformats goes in `.git-blame-ignore-revs` (GitHub's blame skips it; locally run `git config blame.ignoreRevsFile .git-blame-ignore-revs` once). Generated files go through `formatSource` in `scripts/format-source.ts`. The `prettier` package stays installed only as a library for the three byte-attested AI generators (`scripts/generate-ai-language-script-table.ts`, `generate-ai-review-language-regions.ts`, `generate-ai-zh-orthography-table.ts`), which `oxfmt.config.ts` ignores. With `.prettierrc` gone they format with Prettier defaults and their `--check` reports the outputs stale; nothing in CI runs them. Switch them to `formatSource` at their next re-attestation (the outputs are already oxfmt-clean).

**Unchecked-index ratchet** (`pnpm check:unchecked-indexed-access`, run by `lint:ci`): `tsconfig.json` does not set `noUncheckedIndexedAccess` yet, so this gate runs TypeScript 7 with it over each invoked project (about 5 s) and fails when a file gains an index-access diagnostic beyond `scripts/ci/unchecked-indexed-access.baseline.json`. Guard new reads (`?.`, `??`, an explicit check) instead of raising an entry, and lower the baseline with `pnpm check:unchecked-indexed-access --write-baseline` as files are fixed. When the baseline is empty, set the flag in `tsconfig.json` and delete the gate.

**Expiry markers** (`pnpm check:expiry-markers`, run by `lint:static`): code that is temporary or kept only for compatibility (a redirect for old links, a column that mirrors a new one for a release) carries a comment `remove-by: YYYY-MM-DD`, optionally followed by `— reason`. The date is the last day the code may stay. The gate fails on the day after, printing the file, line and reason, and fails on a date that is not a real calendar date. Delete the code, or move the date in the same review and say why. Do not put a marker on code that is not temporary, and do not invent a date for temporary code whose end nobody has decided; say what ends it in words instead.

---

## Documentation map

Co-located context files in the source tree:

- Root: `CONTEXT.md` — glossary, architecture overview, pointers to layer docs
- Components: `src/components/CONTEXT.md` — folder structure, naming, forms, hooks
- Contexts: `src/contexts/CONTEXT.md` — layers, use cases, server functions, dependency rules
- Shared: `src/shared/CONTEXT.md` — auth, cache, observability, testing
- Routes: `src/routes/CONTEXT.md` — loaders, mutations, auth guards, staleTime
- Archive: [docs-archive-2026-11-05](https://github.com/kodes-agency/reputation-key/tree/docs-archive-2026-11-05/docs) — retired plans, AI governance documents and release evidence (historical only)
- ADRs: `docs/adr/`
- ADR navigation and supersession authority: `docs/adr/README.md`
- Beta capability fate authority: `src/shared/governance/capability-fate.ts`
- Auth migrations: `docs/auth-migrations.md`

---

## Related

- ADR 0056: Operational Action History integrity claims (§ Merged from ADR 0010 — outbox-backed Recent Activity delivery)
- Events master union: `src/shared/events/events.ts`
- Outbox commit + delivery: `src/shared/outbox/commit.ts`, `src/shared/outbox/relay.ts`, `src/shared/outbox/dispatcher.ts`
- Layer guide: `src/contexts/CONTEXT.md`
- Root glossary: `CONTEXT.md`
