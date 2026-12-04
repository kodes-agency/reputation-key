---
status: accepted
date: 2026-09-29
---

# 0060 — Property source fence and the worker pool budget

## Context

On closed-beta-v2 (2026-09-29) a Google import inserted 244 reviews into one
Property in 30 seconds. Many consumers then failed at the 10 s lock timeout
(`select "source_epoch" from "properties" ... for update`,
`metric.commandStore.recordMetrics failed after ~10000ms`, 21 failed
`review.created` jobs), and `sync-property-reviews` was quarantined. PR #634
traced three causes.

1. **The fence blocked foreign-key checks.** Every review import, Inbox
   projection and AI sequence allocation locks the Property row to fence
   `source_epoch`, through `lockReviewSourceMutationScope` or
   `lock_review_ai_analysis_head_v1`. They only read the row, but they took it
   `FOR UPDATE`. That mode also conflicts with the `FOR KEY SHARE` lock a
   foreign-key check takes, so inserts into `metric_readings`,
   `ai_property_aggregate_settlements` and `notifications` for the Property
   queued behind the import.
2. **The pool starved.** The Inbox projection held the fence while its consumer
   asked the pool for a second client. The worker's pool had 10 clients, but
   only the default queue was budgeted against it. The background drain
   (8 analyses since #613) and domain-event dispatch (10 consumers since #615)
   used the same 10. Once the pool was empty, the fence holder waited up to
   15 s for its client while every other client sat in a transaction queued on
   the fence, and those failed at 10 s.
3. **The enrollment replay inverted the lock order.** It locked its enrollment
   row and candidate reviews, then reached the Property through the sequence
   function. Review writers take Property before Review, and an authorization
   change takes Property before its enrollments, so an import during AI
   enablement could deadlock.

## Decision

1. **The source fence is `FOR NO KEY UPDATE`.** `lockReviewSourceMutationScope`,
   `lock_review_ai_analysis_head_v1` (migration 0040), the bulk lifecycle fence
   and the AI fence helper (`lockReviewAnalysisPropertyFence`) all take this
   mode. It still conflicts with itself, with `FOR UPDATE` and with
   `UPDATE properties`, so fence holders and epoch writers exclude each other as
   before. Only foreign-key checks stop waiting. `FOR SHARE` is not used: a
   caller that later needed exclusivity would upgrade across the Reply-truth
   lock and could deadlock. No path takes the fence and then escalates on the
   Property row.
2. **A lock holder never waits for a pool client.** A unit of work that holds a
   lock while it opens a second transaction checks out every client it needs
   before it takes the lock (`withReservedPoolClients`). The Review
   exact-current authorities need only one: their consumer runs on the lent
   Review transaction, so they reserve nothing. Clients the unit
   releases return to its reservation until it settles, so a plain read before
   the consumer's transaction cannot give that transaction's client away.
   Reservations are taken one at a time per pool. A reserved client whose
   connection drops while it waits is evicted, never lent, and the session
   guards every new connection runs are bounded by the connection timeout, so a
   connection that never answers cannot hold the reservation queue.
3. **The worker's pool is sized from every queue.** `src/worker/pool-budget.ts`
   adds each queue's concurrency times its peak clients per job, the AI drain,
   the second client of each admitted exact-current apply, and the relay and
   recovery timers. With the concurrency #613 and #615 set, that is 49. The
   worker sets it at boot (`configurePoolMaxConnections`). Web keeps 10: its
   request concurrency is unbounded, so it relies on rule 2. The budget test
   checks that both services' pools, doubled for Railway's deploy overlap, plus
   20 for operators, fit under the database's `max_connections` (500 on
   closed-beta-v2, read 2026-09-29).
4. **The Property is locked first.** The enrollment replay locks the Property
   before its enrollment row and reviews, and the reopen pass before its
   reviews. An authorization change locks the Property in its own first
   statement, before the enablement and enrollments: one statement locking
   both took the enablement first and could deadlock against a merchant AI
   transition, which takes the Property first. It keeps `FOR UPDATE`.

## Consequences

- A 40-review burst on one Property over a pool of 10 (the regression test in
  `src/shared/architecture/property-lock-burst.integration.test.ts`) went from
  37 lock-timeout failures and 16 s to none and under half a second.
- The worker can open up to 57 connections (49 when this was decided; see the
  amendment of 2026-10-30). Changing a queue's concurrency moves the pool with
  it; the budget test fails if the total no longer fits the database.
- Parallel reads that fan out per recipient or per cycle are not budgeted.
  They hold no lock while they wait, so past the budget they only queue.
- The Google import item job still holds its item row while it waits for a
  second client. That row is not the Property fence, and the budget covers it.
- The fence is held while an exact-current consumer writes on the lent Review
  transaction. That consumer must not lock the same Property row (`FOR SHARE`
  or stronger, or `UPDATE`): it would wait on its own caller until
  `lock_timeout`. None does; only its foreign-key checks touch the row, and
  they no longer wait.

## Amendment 2026-10-30 — the drain runs sixteen at a time

ADR 0058 (amendment of 2026-10-30) raised the Review Analysis drain from eight
analyses at a time to sixteen. Rule 3 stands: the pool is still the sum of every
budget, so the background queue's budget grows from 20 clients to 28 and the
worker's pool from 49 to 57. With both services doubled for the deploy overlap
and 20 kept for operators, that is 154 of the 497 connections the database
leaves available.

## Amendment — exact-current applies take one client

The Inbox consumers of the Review exact-current authorities write on the
Review transaction they are lent (their transactions are savepoints inside it),
so an apply holds one client, not two. The process-wide admission limit and the
second-client reservation are gone, and the worker budget no longer carries a
line for exact-current applies (four clients). The burst suite runs the Inbox
projection on a pool of one client and on a pool smaller than the dispatch
concurrency.

## Amendment 2026-12-04 — the drain pump, the pool at 85, and a feed that does not rescan

ADR 0058 (amendment of 2026-12-04) turns the Review Analysis drain into a pump
and derives its concurrency from the background rate. Rule 3 stands: the pool
is still the sum of every budget.

1. **The pump.** `AI_BACKLOG_DRAIN_CONCURRENCY` equals the global background
   in-flight cap (`ceil(AI_BACKGROUND_ANALYSES_PER_MINUTE / 10)`, so 35 at the
   first step of 350 a minute and 70 at the 700 target). One pump runs per
   worker process. It claims for a window of 120 seconds
   (`AI_BACKLOG_CLAIM_WINDOW_MILLIS`), then lets the analyses in flight finish,
   each by its 70-second provider deadline, so the drain job's timeout is 240
   seconds. It stops claiming when the job's abort signal fires and when the
   container lifecycle turns to draining; only the analyses already in flight
   run into the shutdown budget. An analysis still holds a client only for one
   short transaction at a time, never across its provider call.
2. **The budget.** The background queue's budget is
   `AI_BACKLOG_DRAIN_PEAK_CLIENTS` (the concurrency plus 2, for the refill claim
   and the enrollment top-up, which run beside the analyses) plus 2 other slots
   of 6 clients each: 37 + 12 = 49 at the first step, up from 28. With the
   default queue 12, domain events 20 and the runtime timers 4, the worker's
   pool is 85 (57 before). Both services doubled for the deploy overlap, plus 20
   for operators: 2 x (10 + 85) + 20 = 210 of the 497 connections the database
   leaves available. At the 700 target the drain peak is 72, the background
   budget 84, the pool 120 and the sum 280, which still fits. A rate step
   re-runs the budget test as part of its deploy.
3. **The enrollment feed reads outside the fence.** Before, every enrollment
   advance took the Property fence and rescanned the Property. Now an advance
   starts with two plain reads, the enrollment row and the Property's queue depth
   (queued and claimed entries, counted no further than 1,000), and takes no lock
   when it has nothing to do: the queue is at or above the low-water mark of
   1,000, or nothing is left to pin. A step that writes takes the Property fence
   first, then the enrollment row, then the candidate reviews, in the order of
   rule 4, and judges again from the locked row. It pins one page of 100 reviews,
   newest publication time first, per transaction, while the depth plus what the
   call has pinned is below 1,000, at most 5 pages per call. A pin step reads no
   snapshot recount and no outbox, except for an enrollment that needs assisted
   approval. The slow reads that prove the replay is complete run first outside
   the fence, and the fence confirms them once, and only when nothing is left to
   pin and the Property's queue is empty. A review a manager asks for is the
   exception to the low-water mark: when the enrollment would still pin it, it
   is pinned at once through the same step, as a page of one, and queued as
   interactive work (ADR 0058, stage 0). The request makes the feed's own
   checks first, from the same code: while the AI execution controls are
   stopped, or the enrollment's authorization has moved past its fence, it
   writes nothing.
4. **The settle path has no `count(*)` per result.** Settling an analysis locks
   the aggregate head (one `SELECT ... FOR UPDATE` on an existing head) and
   increments its counter. The ledger is counted only once per head
   generation, when the counter is still 0, so a long history no longer makes
   each result scan `ai_property_aggregate_settlements`.
5. **The sweep rotates.** The enrollment sweep no longer reads the oldest page
   every tick. `listActionable(limit, after?)` returns queued and running
   enrollments oldest first past an optional resume enrollment. The sweep keeps
   the resume point in the memory of its process, wraps to the oldest on a short
   or empty page, and so visits every actionable enrollment within
   `ceil(n / batch)` ticks. A restart restarts the rotation from the oldest, and
   several worker processes each rotate on their own, which is harmless because
   an advance is fenced and idempotent. Once the worker is closing (or the job's
   signal aborts), the sweep starts no further enrollment and the feed no
   further page, and the pump's enrollment top-up is handed the same stop, so it
   too starts no further page; the one in progress finishes and commits, and the
   rebuild and reopen
   passes wait for the next tick. Overlapping ticks in one process are
   serialised, each taking the next page, and the wait on a previous read is
   bounded at 30 seconds, so a read that hangs delays the sweep by at most 30
   seconds and not until a restart; a read that settles late cannot move the
   resume point. The hung read itself is not cancelled and holds its connection
   until the database drops it. A full page therefore means more pages follow in
   the next ticks, not that the same ones repeat.
6. **The pump stays within the Organization and Property caps.** It holds at most
   the background in-flight cap per Organization and per Property, so for one
   Organization it peaks below the 35 the budget above assumes, and the budget
   is unchanged. Enrollment top-ups start only from the pump, and the on-demand
   job advances only its own Property. Only the sweep and the pump's top-ups stop
   between pages on close: the advance the outbox consumer makes on a delivered
   event (it sees no closing state) and the on-demand job's advance carry no
   stop, and each is one bounded advance.
