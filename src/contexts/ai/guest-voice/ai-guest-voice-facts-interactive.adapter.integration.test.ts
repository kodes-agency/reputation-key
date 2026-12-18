// Guest voice's interactive facts through the real stores (PostgreSQL): one read under
// the Property's aggregate lock proves each comment the page counted, from the same
// facts Monday's summary reads. Every row is invented; no guest's words exist here,
// only ids, stars, topics and states.
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { and, eq, lte, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Client, type Pool } from 'pg'
import { getEnv } from '#/shared/config/env'
import * as schema from '#/shared/db/schema'
import {
  aiOperations,
  aiPropertyAggregateContributions,
  aiPropertyAggregateHeads,
  aiReviewAnalyses,
  merchantAiConsentEvidence,
  merchantAiEnablement,
  reviewAiAnalysisHeads,
  reviews,
} from '#/shared/db/schema'
import { getDb, type Database } from '#/shared/db'
import { holdTransaction } from '#/shared/db/testing/held-transaction'
import { waitForDatabaseCondition } from '#/shared/db/testing/lock-gate'
import { organizationId, propertyId } from '#/shared/domain/ids'
import { acquireTestLease, type TestLease } from '#/shared/testing/test-environment-lease'
import {
  MAX_GUEST_VOICE_FACTS_CANDIDATES,
  type GuestVoiceFactsCandidate,
  type GuestVoiceInteractiveFactsRead,
} from './ai-guest-voice-facts.port.server'
import { createAiGuestVoiceFactsAdapter } from './ai-guest-voice-facts.adapter.server'
import {
  createV3Seed,
  mentionOf,
  seededReviewId,
  type SeededReview,
} from '../analysis/ai-v3-seed.test-fixtures'

const NOON = (month: number, day: number, year = 2026) =>
  new Date(Date.UTC(year, month - 1, day, 16, 0, 0))

const INTERACTIVE_IDS = {
  organizationId: 'ai-gv-interactive-test-org',
  propertyId: '79100000-0000-4000-8000-000000000001',
  idPrefix: '79100000',
} as const

type ReadableFacts = Extract<GuestVoiceInteractiveFactsRead, { status: 'readable' }>
type CommentState = 'assessed' | 'pending' | 'unavailable' | 'unknown'

/**
 * What the published join makes of each comment from the facts alone, every comment
 * within the size the analysis reads: assessed by a ready result at exactly its identity,
 * unavailable by a dated final result or a final outcome, else the store's outcome.
 */
function breakdownOf(
  read: ReadableFacts,
  comments: readonly GuestVoiceFactsCandidate[],
): Readonly<Record<CommentState, number>> {
  const states = comments.map((comment): CommentState => {
    const exact = (
      row: Readonly<{
        reviewId: string
        sourceRevision: number
        analysisSequence: number
      }>,
    ) =>
      row.reviewId === comment.reviewId &&
      row.sourceRevision === comment.sourceRevision &&
      row.analysisSequence === comment.analysisSequence
    const outcome = read.outcomes.get(comment.reviewId)
    if (read.reviews.some(exact)) return 'assessed'
    if (read.unavailable.some(exact) || outcome === 'unavailable') return 'unavailable'
    return outcome === 'pending' ? 'pending' : 'unknown'
  })
  const count = (state: CommentState) => states.filter((found) => found === state).length
  return {
    assessed: count('assessed'),
    pending: count('pending'),
    unavailable: count('unavailable'),
    unknown: count('unknown'),
  }
}

/** The runtime profile each capability a test transition grants is recorded with. */
const RUNTIME_PROFILES: Readonly<Record<string, string>> = {
  review_analysis: 'review-analysis-runtime-v2',
  reply_drafting: 'reply-drafting-runtime-v1',
}

function runtimeProfilesOf(
  capabilities: readonly string[],
): Readonly<Record<string, string>> {
  return Object.fromEntries(
    capabilities.map((capability) => {
      const profile = RUNTIME_PROFILES[capability]
      if (profile === undefined) throw new Error(`no runtime profile for ${capability}`)
      return [capability, profile]
    }),
  )
}

/**
 * A merchant's change at the same epochs, recorded the way `apply_merchant_ai_transition_v1`
 * records one: the next evidence row, then the head that points at it.
 */
async function changeAuthorization(
  db: Database,
  change: Readonly<{ state?: 'enabled' | 'disabled'; capabilities?: readonly string[] }>,
): Promise<void> {
  const actor = 'ai-gv-interactive-test'
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('repkey.merchant_ai_transition', '1', true)`)
    const [head] = await tx
      .select()
      .from(merchantAiEnablement)
      .where(eq(merchantAiEnablement.propertyId, INTERACTIVE_IDS.propertyId))
      .for('update')
    if (!head) throw new Error('the seed has no authorization to change')
    const { updatedBy: _updatedBy, updatedAt: _updatedAt, ...current } = head
    const capabilities = [...(change.capabilities ?? head.capabilities)]
    const next = {
      ...current,
      state: change.state ?? head.state,
      capabilities,
      capabilityRuntimeProfileVersions: runtimeProfilesOf(capabilities),
      stateVersion: head.stateVersion + 1,
    }
    const occurredAt = new Date()
    await tx.insert(merchantAiConsentEvidence).values({
      ...next,
      transitionKind: 'change',
      actorUserId: actor,
      reasonCode: 'merchant_changed',
      idempotencyKey: `${actor}-${randomUUID()}`,
      requestHash: 'e'.repeat(64),
      occurredAt,
    })
    await tx
      .update(merchantAiEnablement)
      .set({ ...next, updatedBy: actor, updatedAt: occurredAt })
      .where(eq(merchantAiEnablement.propertyId, INTERACTIVE_IDS.propertyId))
  })
}

/** The backend a connection talks to, to know the sessions it holds up. */
async function backendPid(connection: Pick<Client, 'query'>): Promise<number> {
  const { rows } = await connection.query<{ pid: number }>(
    'SELECT pg_backend_pid() AS pid',
  )
  const pid = rows[0]?.pid
  if (pid === undefined) throw new Error('the connection has no backend')
  return pid
}

/**
 * Sessions waiting on a lock the backend `pid` holds. Matched by the holder, never by
 * statement text: `pg_stat_activity.query` keeps only the first
 * `track_activity_query_size` bytes, and the retry read names the backlog far past them.
 */
async function sessionsBlockedBy(pool: Pool, pid: number): Promise<number> {
  const waits = await pool.query<{ waiters: number }>(
    `SELECT COUNT(*)::int AS waiters FROM pg_stat_activity
      WHERE datname = current_database() AND $1::int = ANY(pg_blocking_pids(pid))`,
    [pid],
  )
  return waits.rows[0]?.waiters ?? 0
}

/** Another session's ACCESS EXCLUSIVE lock on `table`, held until `release()`. */
async function lockTable(pool: Pool, table: string) {
  const locker = await pool.connect()
  await locker.query('BEGIN')
  await locker.query(`LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`)
  const pid = await backendPid(locker)
  return {
    pid,
    async release() {
      try {
        await locker.query('ROLLBACK')
      } finally {
        locker.release()
      }
    },
  }
}

/**
 * A writer on a connection of its own that has done its work and holds its locks,
 * uncommitted, until `commit()`.
 */
async function holdWriter(write: (db: Database) => Promise<void>) {
  const client = new Client({ connectionString: getEnv().DATABASE_URL })
  await client.connect()
  const pid = await backendPid(client)
  const written = Promise.withResolvers<void>()
  const released = Promise.withResolvers<void>()
  const committed = drizzle(client, { schema })
    .transaction(async (tx) => {
      await write(tx as unknown as Database)
      written.resolve()
      await released.promise
    })
    .finally(() => client.end())
  committed.catch(written.reject)
  await written.promise
  return {
    pid,
    async commit() {
      released.resolve()
      await committed
    },
  }
}

describe.sequential(
  'Guest voice interactive facts under the aggregate lock (PostgreSQL)',
  () => {
    const db: Database = getDb()
    const seed = createV3Seed(db, INTERACTIVE_IDS)
    const facts = createAiGuestVoiceFactsAdapter(db)
    const scope = seed.scope
    const period = { startLocalDate: '2026-10-01', endLocalDate: '2026-10-31' }
    /** Eleven comments the analysis read, one a day from 2 October. */
    const analysed: readonly SeededReview[] = Array.from({ length: 11 }, (_, offset) => ({
      index: offset + 1,
      rating: 4,
      reviewedAt: NOON(10, 2 + offset),
      sentiment: 'positive',
      mentions: [mentionOf({ topic: 'staff_service', polarity: 'positive' })],
    }))
    /** The twelfth, settled without a result: a language the analysis cannot read. */
    const excluded: SeededReview = { index: 12, rating: 3, reviewedAt: NOON(10, 20) }
    let lease: TestLease

    const idOf = (index: number) => seededReviewId(INTERACTIVE_IDS, index)
    const candidate = (
      index: number,
      identity: Partial<
        Pick<GuestVoiceFactsCandidate, 'sourceRevision' | 'analysisSequence'>
      > = {},
    ): GuestVoiceFactsCandidate => ({
      reviewId: idOf(index),
      sourceRevision: 1,
      analysisSequence: index,
      ...identity,
    })
    const everyComment = () =>
      [...analysed, excluded].map((review) => candidate(review.index))
    const sequences = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, offset) => from + offset)

    async function readable(
      read: Promise<GuestVoiceInteractiveFactsRead>,
    ): Promise<ReadableFacts> {
      const result = await read
      if (result.status !== 'readable') {
        throw new Error(`expected readable facts: ${result.status}`)
      }
      return result
    }

    async function setReviewSequence(index: number, analysisSequence: number) {
      await db
        .update(reviews)
        .set({ analysisSequence })
        .where(
          and(
            eq(reviews.organizationId, INTERACTIVE_IDS.organizationId),
            eq(reviews.id, idOf(index)),
          ),
        )
    }

    /** A rebuild under another profile moves the contributions it has reached. */
    async function moveContributions(
      propertyProfileVersion: number,
      throughSequence: number,
    ) {
      await db
        .update(aiPropertyAggregateContributions)
        .set({ propertyProfileVersion })
        .where(
          and(
            eq(
              aiPropertyAggregateContributions.organizationId,
              INTERACTIVE_IDS.organizationId,
            ),
            eq(aiPropertyAggregateContributions.propertyId, INTERACTIVE_IDS.propertyId),
            lte(aiPropertyAggregateContributions.analysisSequence, throughSequence),
          ),
        )
    }

    const headOfProfile = (propertyProfileVersion: number) =>
      and(
        eq(aiPropertyAggregateHeads.organizationId, INTERACTIVE_IDS.organizationId),
        eq(aiPropertyAggregateHeads.propertyId, INTERACTIVE_IDS.propertyId),
        eq(aiPropertyAggregateHeads.propertyProfileVersion, propertyProfileVersion),
      )

    beforeAll(async () => {
      lease = await acquireTestLease(getEnv().DATABASE_URL)
      await seed.setUp()
      for (const review of analysed) await seed.addReview(review)
      await seed.addExcludedReview(excluded)
      await seed.seal()
    })

    afterAll(async () => {
      await seed.tearDown()
      await lease?.release()
    })

    it('proves every comment from one locked read: eleven assessed, the excluded one final', async () => {
      const read = await readable(
        facts.readInteractiveFacts(scope, period, everyComment()),
      )

      expect(read.coverage).toEqual({
        settledAnalysisCount: 12,
        expectedAnalysisCount: 12,
        awaitingAnalysisCount: 0,
      })
      expect(read.reviews.map((review) => review.analysisSequence)).toEqual(
        sequences(1, 11),
      )
      expect(read.unavailable).toEqual([])
      expect(Object.fromEntries(read.outcomes)).toEqual({
        ...Object.fromEntries(sequences(1, 11).map((index) => [idOf(index), 'recorded'])),
        [idOf(12)]: 'unavailable',
      })
      expect(read.retryRead).toBe('checked')
      expect(breakdownOf(read, everyComment())).toEqual({
        assessed: 11,
        pending: 0,
        unavailable: 1,
        unknown: 0,
      })
    })

    it('reads the weekly facts unchanged beside it, its undated exclusion included', async () => {
      const weekly = await facts.readFacts(scope, period)
      const interactive = await readable(
        facts.readInteractiveFacts(scope, period, everyComment()),
      )

      expect(weekly?.unavailable).toEqual([
        {
          reviewId: idOf(12),
          analysisSequence: 12,
          sourceRevision: null,
          localDate: null,
        },
      ])
      expect(interactive.coverage).toEqual(weekly?.coverage)
      expect(interactive.reviews).toEqual(weekly?.reviews)
      expect(interactive.groups).toEqual(weekly?.groups)
      expect(interactive.unavailable).toEqual(
        weekly?.unavailable.filter((review) => review.sourceRevision !== null),
      )
    })

    it('refuses invalid or conflicting comments before reading, and reads one identity once', async () => {
      const invalid = [
        [candidate(1), candidate(1, { analysisSequence: 2 })],
        [{ ...candidate(1), reviewId: 'not-a-review' }],
        [candidate(1, { sourceRevision: 0 })],
        [candidate(1, { analysisSequence: -1 })],
        Array.from({ length: MAX_GUEST_VOICE_FACTS_CANDIDATES + 1 }, (_, offset) => ({
          reviewId: `79100000-0000-4000-8000-${String(100 + offset).padStart(12, '0')}`,
          sourceRevision: 1,
          analysisSequence: 100 + offset,
        })),
      ]
      for (const comments of invalid) {
        await expect(facts.readInteractiveFacts(scope, period, comments)).rejects.toThrow(
          TypeError,
        )
      }

      const twice = await readable(
        facts.readInteractiveFacts(scope, period, [candidate(1), candidate(1)]),
      )
      expect([...twice.outcomes]).toEqual([[idOf(1), 'recorded']])
      const none = await readable(facts.readInteractiveFacts(scope, period, []))
      expect(none.outcomes.size).toBe(0)
      expect(none.retryRead).toBe('not_needed')
      expect(none.reviews).toHaveLength(11)
    })

    it('tells each wrong sequence apart: never seen, moved on, or not yet settled', async () => {
      // Identities the store never had: proved neither way.
      const unseen = await readable(
        facts.readInteractiveFacts(scope, period, [
          candidate(5, { sourceRevision: 2 }),
          candidate(7, { analysisSequence: 99 }),
        ]),
      )
      expect(Object.fromEntries(unseen.outcomes)).toEqual({
        [idOf(5)]: 'unknown',
        [idOf(7)]: 'unknown',
      })

      // A reopen gives the excluded review a newer sequence after Review counted it.
      await setReviewSequence(12, 13)
      await seed.seal(13)
      try {
        const behind = await readable(
          facts.readInteractiveFacts(scope, period, [candidate(12)]),
        )
        expect(behind.outcomes.get(idOf(12))).toBe('pending')
        const current = await readable(
          facts.readInteractiveFacts(scope, period, [
            candidate(12, { analysisSequence: 13 }),
          ]),
        )
        expect(current.outcomes.get(idOf(12))).toBe('pending')
        expect(current.coverage).toEqual({
          settledAnalysisCount: 12,
          expectedAnalysisCount: 13,
          awaitingAnalysisCount: 1,
        })
      } finally {
        await setReviewSequence(12, 12)
        await seed.seal(12)
      }
    })

    it('reads a review never numbered (sequence 0) as an identity at or below the start', async () => {
      // A row kept from before sequences were written is no malformed request: the
      // records and the retry decision tell what it is.
      const read = await readable(
        facts.readInteractiveFacts(scope, period, [
          candidate(7, { analysisSequence: 0 }),
          candidate(50, { analysisSequence: 0 }),
        ]),
      )
      // Review 7's own result is newer than 0 and does not settle it; a review the
      // store never had is proved neither way.
      expect(Object.fromEntries(read.outcomes)).toEqual({
        [idOf(7)]: 'pending',
        [idOf(50)]: 'unknown',
      })
    })

    it('leaves a current fact the read filters out unknown, in both reads, until it recovers', async () => {
      const operationOfFour = and(
        eq(aiOperations.organizationId, INTERACTIVE_IDS.organizationId),
        eq(aiOperations.reviewId, idOf(4)),
      )
      const [operation] = await db
        .select({ state: aiOperations.state })
        .from(aiOperations)
        .where(operationOfFour)
      if (!operation) throw new Error('the seed has no operation for review 4')
      await db.update(aiOperations).set({ state: 'cancelled' }).where(operationOfFour)
      try {
        const filtered = await readable(
          facts.readInteractiveFacts(scope, period, everyComment()),
        )
        expect(filtered.outcomes.get(idOf(4))).toBe('unknown')
        expect(filtered.reviews.map((review) => review.reviewId)).not.toContain(idOf(4))
        expect(breakdownOf(filtered, everyComment())).toEqual({
          assessed: 10,
          pending: 0,
          unavailable: 1,
          unknown: 1,
        })
        const weekly = await facts.readFacts(scope, period)
        expect(weekly?.reviews).toEqual(filtered.reviews)
      } finally {
        await db
          .update(aiOperations)
          .set({ state: operation.state })
          .where(operationOfFour)
      }

      const recovered = await readable(
        facts.readInteractiveFacts(scope, period, everyComment()),
      )
      expect(recovered.outcomes.get(idOf(4))).toBe('recorded')
    })

    // The contribution's foreign key names the analysis's identity, not its epoch, so a
    // current contribution can stand on an analysis of another Review Analysis epoch.
    it('admits no analysis of another Review Analysis epoch, and leaves Monday’s read as it was', async () => {
      const weekly = await facts.readFacts(scope, period)
      const held = await holdTransaction()
      try {
        // Only the analysis's epoch moves; its contribution, operation and settlement stay.
        await held.db
          .update(aiReviewAnalyses)
          .set({ reviewAnalysisEpoch: scope.reviewAnalysisEpoch + 1 })
          .where(
            and(
              eq(aiReviewAnalyses.organizationId, INTERACTIVE_IDS.organizationId),
              eq(aiReviewAnalyses.reviewId, idOf(6)),
            ),
          )
        const staged = createAiGuestVoiceFactsAdapter(held.db)

        const read = await readable(
          staged.readInteractiveFacts(scope, period, everyComment()),
        )

        expect(read.outcomes.get(idOf(6))).toBe('unknown')
        expect(read.reviews.map((review) => review.reviewId)).not.toContain(idOf(6))
        expect(read.unavailable).toEqual([])
        expect(breakdownOf(read, everyComment())).toEqual({
          assessed: 10,
          pending: 0,
          unavailable: 1,
          unknown: 1,
        })
        await expect(staged.readFacts(scope, period)).resolves.toEqual(weekly)
      } finally {
        await held.rollBack()
      }
    })

    it('refuses the read once Review Analysis is off at the same epochs, before any head', async () => {
      await changeAuthorization(db, { capabilities: ['reply_drafting'] })
      try {
        await expect(
          facts.readInteractiveFacts(scope, period, everyComment()),
        ).resolves.toEqual({ status: 'denied' })
        // With no comment to judge, and with no aggregate for the profile: still refused.
        await expect(facts.readInteractiveFacts(scope, period, [])).resolves.toEqual({
          status: 'denied',
        })
        await expect(
          facts.readInteractiveFacts({ ...scope, propertyProfileVersion: 2 }, period, []),
        ).resolves.toEqual({ status: 'denied' })
      } finally {
        await changeAuthorization(db, { capabilities: ['review_analysis'] })
      }

      // A disabled authorization holds no capability.
      await changeAuthorization(db, { state: 'disabled', capabilities: [] })
      try {
        await expect(
          facts.readInteractiveFacts(scope, period, everyComment()),
        ).resolves.toEqual({ status: 'denied' })
      } finally {
        await changeAuthorization(db, {
          state: 'enabled',
          capabilities: ['review_analysis'],
        })
      }

      const restored = await readable(
        facts.readInteractiveFacts(scope, period, everyComment()),
      )
      expect(restored.reviews).toHaveLength(11)
    })

    it('refuses a read under other epochs or for another tenant', async () => {
      for (const other of [
        { ...scope, sourceEpoch: 1 },
        { ...scope, reviewAnalysisEpoch: 2 },
        { ...scope, organizationId: organizationId('another-organization') },
        { ...scope, propertyId: propertyId('79100000-0000-4000-8000-000000000002') },
      ]) {
        await expect(
          facts.readInteractiveFacts(other, period, everyComment()),
        ).resolves.toEqual({ status: 'denied' })
      }
    })

    it('tells a missing Review head apart, after the authority', async () => {
      // The authorization's foreign key keeps a Review head beside it, so its absence is
      // staged with referential triggers off, in a transaction that is rolled back.
      const held = await holdTransaction()
      try {
        await held.db.execute(sql`SET LOCAL session_replication_role = replica`)
        await held.db
          .delete(reviewAiAnalysisHeads)
          .where(
            and(
              eq(reviewAiAnalysisHeads.organizationId, INTERACTIVE_IDS.organizationId),
              eq(reviewAiAnalysisHeads.propertyId, INTERACTIVE_IDS.propertyId),
            ),
          )
        const inside = createAiGuestVoiceFactsAdapter(held.db)
        await expect(
          inside.readInteractiveFacts(scope, period, everyComment()),
        ).resolves.toEqual({ status: 'missing_review_head' })
        await held.db
          .update(merchantAiEnablement)
          .set({
            capabilities: ['reply_drafting'],
            capabilityRuntimeProfileVersions: runtimeProfilesOf(['reply_drafting']),
          })
          .where(eq(merchantAiEnablement.propertyId, INTERACTIVE_IDS.propertyId))
        await expect(
          inside.readInteractiveFacts(scope, period, everyComment()),
        ).resolves.toEqual({ status: 'denied' })
      } finally {
        await held.rollBack()
      }

      await expect(
        readable(facts.readInteractiveFacts(scope, period, everyComment())),
      ).resolves.toMatchObject({ retryRead: 'checked' })
    })

    it('tells a profile without an aggregate apart, then reads its rebuild without a false exclusion', async () => {
      const rebuilt = { ...scope, propertyProfileVersion: 2 }
      await expect(
        facts.readInteractiveFacts(rebuilt, period, everyComment()),
      ).resolves.toEqual({ status: 'missing_aggregate' })

      // The profile changes (checks/profile-coverage.json): its head is copied, and the
      // rebuild has moved the first ten contributions; the eleventh is still on its way.
      const [head] = await db
        .select()
        .from(aiPropertyAggregateHeads)
        .where(headOfProfile(1))
      if (!head) throw new Error('the seed has no aggregate head')
      await db
        .insert(aiPropertyAggregateHeads)
        .values({ ...head, propertyProfileVersion: 2, settledAnalysisCount: 11 })
      await moveContributions(2, 10)
      try {
        const during = await readable(
          facts.readInteractiveFacts(rebuilt, period, everyComment()),
        )
        expect(during.reviews.map((review) => review.analysisSequence)).toEqual(
          sequences(1, 10),
        )
        expect(during.outcomes.get(idOf(11))).toBe('pending')
        expect(during.outcomes.get(idOf(12))).toBe('unavailable')
        expect(breakdownOf(during, everyComment())).toEqual({
          assessed: 10,
          pending: 1,
          unavailable: 1,
          unknown: 0,
        })
        // Monday's read is left as it was: it still reads the moving comment as excluded.
        const weekly = await facts.readFacts(rebuilt, period)
        expect(
          weekly?.unavailable.map((review) => review.analysisSequence).sort(),
        ).toEqual([11, 12])

        await moveContributions(2, 11)
        await db
          .update(aiPropertyAggregateHeads)
          .set({ settledAnalysisCount: 12 })
          .where(headOfProfile(2))
        const after = await readable(
          facts.readInteractiveFacts(rebuilt, period, everyComment()),
        )
        expect(after.outcomes.get(idOf(11))).toBe('recorded')
        expect(breakdownOf(after, everyComment())).toEqual({
          assessed: 11,
          pending: 0,
          unavailable: 1,
          unknown: 0,
        })
      } finally {
        await moveContributions(1, 12)
        await db.delete(aiPropertyAggregateHeads).where(headOfProfile(2))
      }
    })

    it('keeps the facts and leaves the undecided comment unknown when the retry read runs out of time', async () => {
      // Only the retry read reads the backlog: the locked facts read is not held up.
      const lock = await lockTable(lease.pool, 'ai_review_analysis_backlog')
      let read: ReadableFacts
      try {
        read = await readable(facts.readInteractiveFacts(scope, period, everyComment()))
      } finally {
        await lock.release()
      }

      expect(read.retryRead).toBe('failed')
      expect(read.outcomes.get(idOf(12))).toBe('unknown')
      expect(read.outcomes.get(idOf(1))).toBe('recorded')
      expect(read.reviews).toHaveLength(11)
    }, 20_000)

    it('refuses the read when Review Analysis is switched off before the retry read', async () => {
      const lock = await lockTable(lease.pool, 'ai_review_analysis_backlog')
      let reading: Promise<GuestVoiceInteractiveFactsRead> | undefined
      try {
        reading = facts.readInteractiveFacts(scope, period, everyComment())
        // Only the retry read reads the backlog, so the one session the lock holds up
        // is that read, after the facts lock was released.
        await waitForDatabaseCondition(
          'the retry read to queue behind the lock',
          async () => (await sessionsBlockedBy(lease.pool, lock.pid)) > 0,
        )
        await changeAuthorization(db, { capabilities: ['reply_drafting'] })
      } finally {
        await lock.release()
      }
      try {
        await expect(reading).resolves.toEqual({ status: 'denied' })
      } finally {
        await changeAuthorization(db, { capabilities: ['review_analysis'] })
      }
    })

    it('waits for a writer holding the aggregate, then reads its result whole', async () => {
      const late: SeededReview = {
        index: 13,
        rating: 5,
        reviewedAt: NOON(10, 21),
        sentiment: 'positive',
        mentions: [mentionOf({ topic: 'staff_service', polarity: 'positive' })],
      }
      await seed.addPendingReview(late)
      await seed.seal(13)
      const comments = [...everyComment(), candidate(13)]
      const before = await readable(facts.readInteractiveFacts(scope, period, comments))
      // Its operation is still at work.
      expect(before.outcomes.get(idOf(13))).toBe('pending')

      const writer = await holdWriter((tx) =>
        createV3Seed(tx, INTERACTIVE_IDS).settle(late),
      )
      let reading: Promise<GuestVoiceInteractiveFactsRead> | undefined
      try {
        reading = facts.readInteractiveFacts(scope, period, comments)
        await waitForDatabaseCondition(
          'the read to queue behind the writer',
          async () => (await sessionsBlockedBy(lease.pool, writer.pid)) > 0,
        )
      } finally {
        await writer.commit()
      }

      const after = await readable(reading)
      expect(after.outcomes.get(idOf(13))).toBe('recorded')
      expect(after.reviews.map((review) => review.analysisSequence)).toContain(13)
      expect(after.coverage).toEqual({
        settledAnalysisCount: 13,
        expectedAnalysisCount: 13,
        awaitingAnalysisCount: 0,
      })
    })
  },
)
