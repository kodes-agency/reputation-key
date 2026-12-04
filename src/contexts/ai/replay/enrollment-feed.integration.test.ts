// The history replay feeds the drain without holding the Property fence while
// it only reads: a call decides from the enrollment row and the Property's
// queue depth, pins at most one page per transaction while the queue is
// below the low-water mark, and reads its replay evidence outside the fence.

import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { and, eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { getEnv } from '#/shared/config/env'
import { getDb } from '#/shared/db'
import { outboxEvents } from '#/shared/db/schema'
import { createReviewAnalysisEnrollmentAdapter } from './enrollment-store.server'
import {
  AI_REVIEW_ANALYSIS_ENROLLMENT_LOW_WATER,
  AI_REVIEW_ANALYSIS_REPLAY_PAGE_SIZE,
} from './contracts'
import {
  clear,
  FENCE,
  NOW,
  ORG,
  PROPERTY,
  REVIEWS,
  seedQueuedEnrollment,
  seedReviews,
} from './enrollment-replay.test-fixtures'

/** How an authorization change holds the Property. */
const PROPERTY_LOCK = `SELECT 1 FROM properties WHERE organization_id = $1 AND id = $2::uuid FOR UPDATE`

let replayPool: Pool
let writerPool: Pool
/** Gives up on any lock after a moment: a step that must not wait fails fast. */
let impatientPool: Pool
let enrollmentId: string

beforeAll(() => {
  const connectionString = getEnv().DATABASE_URL
  replayPool = new Pool({ connectionString, max: 2 })
  writerPool = new Pool({ connectionString, max: 2 })
  impatientPool = new Pool({ connectionString, max: 2, options: '-c lock_timeout=1000' })
})

afterAll(async () => {
  await replayPool.end()
  await writerPool.end()
  await impatientPool.end()
  await clear()
})

beforeEach(async () => {
  await clear()
  enrollmentId = await seedQueuedEnrollment()
})

const adapter = (pool: Pool) =>
  createReviewAnalysisEnrollmentAdapter(drizzle(pool), randomUUID)

describe('Review Analysis history replay feed', () => {
  const reconcileWith = (
    pool: Pool,
    options: Readonly<{ alreadyPinnedRevisionCount?: number }> = {},
  ) =>
    adapter(pool).reconcile({
      enrollmentId,
      organizationId: ORG,
      expectedFence: FENCE,
      correlationId: enrollmentId,
      occurredAt: NOW,
      ...options,
    })

  /** Analyses waiting for the drain, as the delivery consumer writes them. */
  async function fillQueue(count: number, state: 'queued' | 'claimed' = 'queued') {
    await getDb().execute(sql`
      INSERT INTO ai_review_analysis_backlog (
        event_envelope_id, organization_id, property_id, review_id, source_epoch,
        source_revision, analysis_sequence, origin, state, next_attempt_at, claimed_until
      )
      SELECT gen_random_uuid(), ${ORG}, ${PROPERTY}::uuid, ${REVIEWS[0]}::uuid, 0,
             1, position, 'backfill', ${state}, ${NOW},
             ${state === 'claimed' ? NOW : null}::timestamptz
      FROM generate_series(1, ${count}) AS position
    `)
  }

  /** Run `work` while a writer holds the Property the way an authorization change does. */
  async function whileWriterHoldsProperty<T>(work: () => Promise<T>): Promise<T> {
    const client = await writerPool.connect()
    try {
      await client.query('BEGIN')
      await client.query(PROPERTY_LOCK, [ORG, PROPERTY])
      return await work()
    } finally {
      try {
        await client.query('ROLLBACK')
      } finally {
        client.release()
      }
    }
  }

  async function backfillEvents() {
    return getDb()
      .select({ payload: outboxEvents.payload })
      .from(outboxEvents)
      .where(
        and(
          eq(outboxEvents.organizationId, ORG),
          eq(outboxEvents.eventType, 'ai.review_analysis.backfill_requested'),
        ),
      )
  }

  it('replays the newest reviews first', async () => {
    // A full page of reviews newer than the three the Property already holds.
    const newerIds = await seedReviews(
      AI_REVIEW_ANALYSIS_REPLAY_PAGE_SIZE,
      (index) => new Date(NOW.getTime() + (index + 1) * 60_000),
    )

    await expect(reconcileWith(replayPool)).resolves.toMatchObject({
      status: 'replay_started',
      pinnedRevisionCount: AI_REVIEW_ANALYSIS_REPLAY_PAGE_SIZE,
    })

    const firstPage = await backfillEvents()
    expect(
      new Set(
        firstPage.map(({ payload }) => (payload as { reviewId?: string }).reviewId),
      ),
    ).toEqual(new Set(newerIds))
  })

  it.each(['queued', 'claimed'] as const)(
    'takes no lock while %s analyses fill the Property queue to the low-water mark',
    async (state) => {
      await fillQueue(AI_REVIEW_ANALYSIS_ENROLLMENT_LOW_WATER, state)

      await expect(
        whileWriterHoldsProperty(() => reconcileWith(impatientPool)),
      ).resolves.toEqual({ status: 'waiting_for_replay' })

      expect(await backfillEvents()).toEqual([])
      expect(
        await adapter(replayPool).readCurrent({
          organizationId: ORG,
          propertyId: PROPERTY,
        }),
      ).toMatchObject({ state: 'queued', enrolledRevisionCount: 0 })
    },
  )

  it('counts the pages this advance already pinned towards the low-water mark', async () => {
    await fillQueue(
      AI_REVIEW_ANALYSIS_ENROLLMENT_LOW_WATER - AI_REVIEW_ANALYSIS_REPLAY_PAGE_SIZE,
    )

    await expect(
      reconcileWith(replayPool, {
        alreadyPinnedRevisionCount: AI_REVIEW_ANALYSIS_REPLAY_PAGE_SIZE,
      }),
    ).resolves.toEqual({ status: 'waiting_for_replay' })
    expect(await backfillEvents()).toEqual([])

    await expect(
      reconcileWith(replayPool, {
        alreadyPinnedRevisionCount: AI_REVIEW_ANALYSIS_REPLAY_PAGE_SIZE - 1,
      }),
    ).resolves.toMatchObject({ status: 'replay_started', pinnedRevisionCount: 3 })
  })

  it('pins a page without counting the population or reading the outbox', async () => {
    const statements: string[] = []
    const logged = createReviewAnalysisEnrollmentAdapter(
      drizzle(replayPool, { logger: { logQuery: (query) => statements.push(query) } }),
      randomUUID,
    )

    await expect(
      logged.reconcile({
        enrollmentId,
        organizationId: ORG,
        expectedFence: FENCE,
        correlationId: enrollmentId,
        occurredAt: NOW,
      }),
    ).resolves.toMatchObject({ status: 'replay_started', pinnedRevisionCount: 3 })

    // The capture sees the page's own writes inside its transaction.
    expect(
      statements.filter((statement) => /insert into "outbox_events"/i.test(statement)),
    ).toHaveLength(3)
    // No snapshot digest, and no outbox read: only the page's inserts touch it.
    expect(
      statements.filter((statement) => /sha256|string_agg/i.test(statement)),
    ).toEqual([])
    expect(
      statements.filter(
        (statement) =>
          /outbox_events/i.test(statement) &&
          !/^\s*insert into "outbox_events"/i.test(statement),
      ),
    ).toEqual([])
  })

  it('checks replay evidence outside the Property fence while analyses remain', async () => {
    await expect(reconcileWith(replayPool)).resolves.toMatchObject({
      status: 'replay_started',
      pinnedRevisionCount: 3,
    })

    // Nothing left to pin and an empty queue: the evidence shows three
    // replayed reviews still unsettled, read without waiting for the writer.
    await expect(
      whileWriterHoldsProperty(() => reconcileWith(impatientPool)),
    ).resolves.toEqual({ status: 'waiting_for_replay' })

    // With analyses still queued it does not even read the evidence.
    await fillQueue(1)
    await expect(
      whileWriterHoldsProperty(() => reconcileWith(impatientPool)),
    ).resolves.toEqual({ status: 'waiting_for_replay' })
    expect(
      await adapter(replayPool).readCurrent({
        organizationId: ORG,
        propertyId: PROPERTY,
      }),
    ).toMatchObject({ state: 'running', enrolledRevisionCount: 3 })
  })
})
