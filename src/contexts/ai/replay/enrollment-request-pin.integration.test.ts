// A manager can ask for a review the history replay has not reached yet. The
// enrollment pins that one review at once, under the Property fence and
// through the same page path as the feed, and queues it as interactive work;
// a feed page that pins the same review at the same moment never pins it
// twice, and the enrollment still catches up with the right counts.

import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { and, eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { getEnv } from '#/shared/config/env'
import { getDb } from '#/shared/db'
import {
  aiPropertyAggregateSettlements,
  aiReviewAnalysisBacklog,
  aiReviewAnalysisEnrollments,
  outboxEvents,
  reviewSourceContents,
} from '#/shared/db/schema'
import { reviewId } from '#/shared/domain/ids'
import { getAiRuntimeCapability } from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'
import { createAiAuthorizationAdapter } from '../consent/ai-authorization.adapter.server'
import type { AiControlHead, AiControlPort } from '../application/ports/ai-control.port'
import type { PropertyProcessingProfilePort } from '../analysis/property-processing-profile.port.server'
import { createAiReviewAnalysisBacklogAdapter } from './backlog-store.server'
import { createReviewAnalysisEnrollmentAdapter } from './enrollment-store.server'
import { createRequestReviewAnalysisNow } from './request-review-analysis-now.server'
import {
  clear,
  FENCE,
  NOW,
  ORG,
  PROPERTY,
  REVIEWS,
  seedQueuedEnrollment,
} from './enrollment-replay.test-fixtures'

// The feed's page size, lowered by one test so a feed page pins only part of
// the population.
const page = vi.hoisted(() => ({ size: 100 }))
vi.mock('./contracts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./contracts')>()
  return {
    ...original,
    get AI_REVIEW_ANALYSIS_REPLAY_PAGE_SIZE() {
      return page.size
    },
  }
})

/** How an authorization change holds the Property. */
const PROPERTY_LOCK = `SELECT 1 FROM properties WHERE organization_id = $1 AND id = $2::uuid FOR UPDATE`
const APPLICATION = 'ai-enrollment-request-pin'
const REQUESTED = REVIEWS[2]

let writerPool: Pool
let feedPool: Pool
let requestPool: Pool
let enrollmentId: string

beforeAll(() => {
  const connectionString = getEnv().DATABASE_URL
  writerPool = new Pool({ connectionString, max: 1 })
  feedPool = new Pool({ connectionString, max: 2, application_name: APPLICATION })
  requestPool = new Pool({ connectionString, max: 2, application_name: APPLICATION })
})

afterAll(async () => {
  await writerPool.end()
  await feedPool.end()
  await requestPool.end()
  await clear()
})

beforeEach(async () => {
  page.size = 100
  await clear()
  enrollmentId = await seedQueuedEnrollment()
})

const adapter = (pool: Pool) =>
  createReviewAnalysisEnrollmentAdapter(drizzle(pool), randomUUID)

const pinRequested = (pool: Pool, review: string = REQUESTED) =>
  adapter(pool).pinRequestedReview({
    organizationId: ORG,
    propertyId: PROPERTY,
    reviewId: reviewId(review),
    expectedFence: FENCE,
    occurredAt: NOW,
  })

const REQUEST_INPUT = {
  organizationId: ORG,
  propertyId: PROPERTY,
  reviewId: reviewId(REQUESTED),
}

/** The three execution controls the feed reads, all accepting unless `stopped`. */
function controlHeads(stopped: boolean): AiControlHead[] {
  const head = (scope: AiControlHead['scope']): AiControlHead => ({
    scope,
    controlId: randomUUID(),
    generation: 1,
    executionState: stopped ? 'killed' : 'enabled',
    admissionState: stopped ? 'draining' : 'accepting',
    updatedAtEpochMillis: NOW.getTime(),
  })
  return [
    head({ kind: 'global' }),
    head({
      kind: 'provider_deployment_profile',
      providerDeploymentProfileVersion:
        getAiRuntimeCapability('review_analysis').providerDeploymentProfileVersion,
    }),
    head({ kind: 'capability', capability: 'review_analysis' }),
  ]
}

/** The on-demand request over the real stores, with the controls as given. */
function requestUseCase(options: Readonly<{ controlsStopped?: boolean }> = {}) {
  const enqueueReviewAnalysisNow = vi.fn(async () => {})
  const db = drizzle(requestPool)
  const request = createRequestReviewAnalysisNow({
    authorization: createAiAuthorizationAdapter(db),
    processingProfiles: {
      readForAi: async () => ({ status: 'available', profile: {} }),
    } as unknown as PropertyProcessingProfilePort,
    control: {
      readHeads: async () => controlHeads(options.controlsStopped === true),
    } as unknown as AiControlPort,
    backlog: createAiReviewAnalysisBacklogAdapter(db),
    enrollments: adapter(requestPool),
    enqueueReviewAnalysisNow,
    nowEpochMillis: () => NOW.getTime(),
  })
  return { request, enqueueReviewAnalysisNow }
}

const feedPage = () =>
  adapter(feedPool).reconcile({
    enrollmentId,
    organizationId: ORG,
    expectedFence: FENCE,
    correlationId: enrollmentId,
    occurredAt: NOW,
  })

async function backfillEvents() {
  const rows = await getDb()
    .select({ id: outboxEvents.id, payload: outboxEvents.payload })
    .from(outboxEvents)
    .where(
      and(
        eq(outboxEvents.organizationId, ORG),
        eq(outboxEvents.eventType, 'ai.review_analysis.backfill_requested'),
      ),
    )
  return rows.map(({ id, payload }) => ({
    id,
    ...(payload as { reviewId: string; analysisSequence: number; correlationId: string }),
  }))
}

async function backlogRows() {
  return getDb()
    .select({
      eventEnvelopeId: aiReviewAnalysisBacklog.eventEnvelopeId,
      reviewId: aiReviewAnalysisBacklog.reviewId,
      priority: aiReviewAnalysisBacklog.priority,
      origin: aiReviewAnalysisBacklog.origin,
      state: aiReviewAnalysisBacklog.state,
      analysisSequence: aiReviewAnalysisBacklog.analysisSequence,
    })
    .from(aiReviewAnalysisBacklog)
    .where(eq(aiReviewAnalysisBacklog.organizationId, ORG))
}

async function enrollment() {
  return adapter(feedPool).readCurrent({ organizationId: ORG, propertyId: PROPERTY })
}

/** Connections of this suite waiting on a lock. */
async function lockWaiters(): Promise<number> {
  const result = await getDb().execute(sql`
    SELECT count(*)::int AS waiting
    FROM pg_stat_activity
    WHERE application_name = ${APPLICATION}
      AND wait_event_type = 'Lock'
  `)
  return Number((result.rows[0] as { waiting: number }).waiting)
}

/** Hold the Property as an authorization change does until `release` resolves. */
async function holdProperty() {
  const client = await writerPool.connect()
  await client.query('BEGIN')
  await client.query(PROPERTY_LOCK, [ORG, PROPERTY])
  return async () => {
    try {
      await client.query('ROLLBACK')
    } finally {
      client.release()
    }
  }
}

describe('a requested review the replay has not reached', () => {
  it('is pinned on its own and queued as interactive work', async () => {
    await expect(pinRequested(requestPool)).resolves.toEqual({ status: 'pinned' })

    const events = await backfillEvents()
    expect(events).toEqual([
      expect.objectContaining({ reviewId: REQUESTED, correlationId: enrollmentId }),
    ])
    expect(await backlogRows()).toEqual([
      {
        eventEnvelopeId: events[0]?.id,
        reviewId: REQUESTED,
        priority: 'interactive',
        origin: 'backfill',
        state: 'queued',
        analysisSequence: events[0]?.analysisSequence,
      },
    ])
    expect(await enrollment()).toMatchObject({
      state: 'running',
      enrolledRevisionCount: 1,
    })

    // The feed carries on with the rest and never offers the requested review again.
    await expect(feedPage()).resolves.toMatchObject({
      status: 'replay_started',
      pinnedRevisionCount: 2,
    })
    const all = await backfillEvents()
    expect(all.map((event) => event.reviewId).sort()).toEqual([...REVIEWS].sort())
    expect(await enrollment()).toMatchObject({ enrolledRevisionCount: 3 })
  })

  it('reaches the worker through the request, which answers queued', async () => {
    const { request, enqueueReviewAnalysisNow } = requestUseCase()
    const input = REQUEST_INPUT

    await expect(request(input)).resolves.toEqual({ status: 'queued' })
    expect(enqueueReviewAnalysisNow).toHaveBeenCalledWith(input)
    // Asked again, the review is already waiting: hurried, not pinned twice.
    await expect(request(input)).resolves.toEqual({ status: 'queued' })
    expect(await backfillEvents()).toHaveLength(1)
    expect(await backlogRows()).toHaveLength(1)
  })

  it('is left alone when the enrollment would not pin it', async () => {
    await getDb()
      .update(reviewSourceContents)
      .set({ contentExpiresAt: new Date(0) })
      .where(eq(reviewSourceContents.reviewId, REQUESTED))

    await expect(pinRequested(requestPool)).resolves.toEqual({ status: 'not_eligible' })
    // A review already pinned is not pinned again.
    await expect(pinRequested(requestPool, REVIEWS[0])).resolves.toEqual({
      status: 'pinned',
    })
    await expect(pinRequested(requestPool, REVIEWS[0])).resolves.toEqual({
      status: 'not_eligible',
    })

    expect((await backfillEvents()).map((event) => event.reviewId)).toEqual([REVIEWS[0]])
    expect(await enrollment()).toMatchObject({ enrolledRevisionCount: 1 })
  })

  it('is left alone once the enrollment has ended', async () => {
    await expect(
      adapter(requestPool).markSuperseded({
        enrollmentId,
        organizationId: ORG,
        expectedFence: FENCE,
        reason: 'authorization_changed',
        occurredAt: NOW,
      }),
    ).resolves.toBe(true)

    await expect(pinRequested(requestPool)).resolves.toEqual({ status: 'not_eligible' })
    expect(await backfillEvents()).toEqual([])
    expect(await backlogRows()).toEqual([])
  })

  it.each([
    ['a feed page', 'feed'],
    ['the request', 'request'],
  ] as const)(
    'is pinned once when %s takes the Property first, and the enrollment still catches up',
    async (_label, first) => {
      const release = await holdProperty()
      const pending: Array<Promise<unknown>> = []
      let requested: Promise<{ status: string }> | undefined
      try {
        const start = (who: 'feed' | 'request') => {
          if (who === 'feed') pending.push(feedPage())
          else {
            requested = pinRequested(requestPool)
            pending.push(requested)
          }
        }
        start(first)
        await vi.waitFor(async () => expect(await lockWaiters()).toBe(1))
        start(first === 'feed' ? 'request' : 'feed')
        await vi.waitFor(async () => expect(await lockWaiters()).toBe(2))
      } finally {
        await release()
      }
      await Promise.all(pending)

      // Whichever pinned the requested review, it was pinned exactly once.
      await expect(requested).resolves.toEqual({
        status: first === 'feed' ? 'not_eligible' : 'pinned',
      })
      const events = await backfillEvents()
      expect(events.map((event) => event.reviewId).sort()).toEqual([...REVIEWS].sort())
      expect(new Set(events.map((event) => event.analysisSequence)).size).toBe(3)
      const queued = await backlogRows()
      expect(queued).toHaveLength(first === 'feed' ? 0 : 1)
      expect(await enrollment()).toMatchObject({
        state: 'running',
        enrolledRevisionCount: 3,
      })

      // The drain analyses what was queued and every replayed review settles.
      await getDb()
        .delete(aiReviewAnalysisBacklog)
        .where(eq(aiReviewAnalysisBacklog.organizationId, ORG))
      await getDb()
        .insert(aiPropertyAggregateSettlements)
        .values(
          events.map((event) => ({
            organizationId: ORG,
            propertyId: PROPERTY,
            reviewId: event.reviewId,
            sourceEpoch: FENCE.sourceEpoch,
            reviewAnalysisEpoch: FENCE.reviewAnalysisEpoch,
            analysisSequence: event.analysisSequence,
            settledAt: NOW,
          })),
        )
      await expect(feedPage()).resolves.toMatchObject({
        status: 'caught_up',
        eligibleRevisionCount: REVIEWS.length,
        caughtUpAnalysisSequence: REVIEWS.length,
      })
    },
  )

  it('answers not_eligible and changes nothing when a feed page pinned it while the enrollment still had reviews left', async () => {
    // The feed pins one review per page, REVIEWS[0] first: the one requested.
    page.size = 1
    const before = await enrollment()
    const release = await holdProperty()
    let requested: Promise<{ status: string }> | undefined
    let feed: Promise<unknown> | undefined
    try {
      feed = feedPage()
      await vi.waitFor(async () => expect(await lockWaiters()).toBe(1))
      requested = pinRequested(requestPool, REVIEWS[0])
      await vi.waitFor(async () => expect(await lockWaiters()).toBe(2))
      // The population shrinks meanwhile: a recount by the request would show.
      await getDb()
        .update(reviewSourceContents)
        .set({ contentExpiresAt: new Date(0) })
        .where(eq(reviewSourceContents.reviewId, REVIEWS[2]))
    } finally {
      await release()
    }
    await feed
    await expect(feed).resolves.toMatchObject({
      status: 'replay_started',
      pinnedRevisionCount: 1,
    })
    await expect(requested).resolves.toEqual({ status: 'not_eligible' })

    // The request reached the page path, found the review already pinned and
    // left the enrollment and its count exactly as the feed page left them.
    const afterFeed = await enrollment()
    expect(afterFeed).toMatchObject({ state: 'running', enrolledRevisionCount: 1 })
    // No recount: the snapshot, its digest and its capture time are as before.
    expect(afterFeed).toMatchObject({
      snapshotRevisionCount: before?.snapshotRevisionCount,
      snapshotRevisionSetDigest: before?.snapshotRevisionSetDigest,
      snapshotCapturedAtEpochMillis: before?.snapshotCapturedAtEpochMillis,
    })
    const events = await backfillEvents()
    expect(events.map((event) => event.reviewId)).toEqual([REVIEWS[0]])
    expect(await backlogRows()).toEqual([])

    // A later request for the same review, with reviews still left, is the same.
    await expect(pinRequested(requestPool, REVIEWS[0])).resolves.toEqual({
      status: 'not_eligible',
    })
    expect(await enrollment()).toEqual(afterFeed)
    expect(await backfillEvents()).toEqual(events)
    expect(await backlogRows()).toEqual([])
  })
})

describe('a requested review where the feed would not pin', () => {
  /** Nothing the request could write is there, and the enrollment is as seeded. */
  async function expectUntouched(enqueue: ReturnType<typeof vi.fn>) {
    expect(enqueue).not.toHaveBeenCalled()
    expect(await backfillEvents()).toEqual([])
    expect(await backlogRows()).toEqual([])
    expect(await enrollment()).toMatchObject({
      id: enrollmentId,
      state: 'queued',
      enrolledRevisionCount: 0,
    })
  }

  it('writes nothing while the AI execution controls are stopped', async () => {
    const { request, enqueueReviewAnalysisNow } = requestUseCase({
      controlsStopped: true,
    })

    await expect(request(REQUEST_INPUT)).resolves.toEqual({ status: 'not_pending' })
    await expectUntouched(enqueueReviewAnalysisNow)
  })

  it('pins as soon as the controls accept again', async () => {
    const stopped = requestUseCase({ controlsStopped: true })
    await expect(stopped.request(REQUEST_INPUT)).resolves.toEqual({
      status: 'not_pending',
    })

    const open = requestUseCase()
    await expect(open.request(REQUEST_INPUT)).resolves.toEqual({ status: 'queued' })
    expect(await backfillEvents()).toHaveLength(1)
  })

  it('writes nothing once the enrollment authorization has been superseded', async () => {
    // The authorization moved to a newer analysis start while the enrollment
    // still carries the old one, and the authorization still reads as enabled.
    await getDb()
      .update(aiReviewAnalysisEnrollments)
      .set({ analysisStartSequence: FENCE.analysisStartSequence + 1 })
      .where(eq(aiReviewAnalysisEnrollments.id, enrollmentId))
    const { request, enqueueReviewAnalysisNow } = requestUseCase()

    await expect(request(REQUEST_INPUT)).resolves.toEqual({ status: 'not_pending' })
    await expectUntouched(enqueueReviewAnalysisNow)
  })

  it('refuses a pin that names a fence the enrollment no longer has', async () => {
    await expect(
      adapter(requestPool).pinRequestedReview({
        organizationId: ORG,
        propertyId: PROPERTY,
        reviewId: reviewId(REQUESTED),
        expectedFence: { ...FENCE, reviewAnalysisEpoch: FENCE.reviewAnalysisEpoch + 1 },
        occurredAt: NOW,
      }),
    ).resolves.toEqual({ status: 'not_eligible' })
    expect(await backfillEvents()).toEqual([])
    expect(await backlogRows()).toEqual([])
  })
})
