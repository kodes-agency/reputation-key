// The Urgent-conflict check for a live reply suggestion over real PostgreSQL: analyses are
// written through the production output store, and the check reads them in its own
// read-only snapshot, in a caller's read-only transaction and, locked, in a caller's
// write transaction. Every row is invented; no guest's words exist here.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { getDb, type Database } from '#/shared/db'
import {
  aiReviewAnalysisMentionCorrections,
  googleConnections,
  outboxEvents,
  reviewSourceContents,
  workItems,
} from '#/shared/db/schema'
import { organizationId, propertyId, reviewId, userId } from '#/shared/domain/ids'
import { buildTestAuthContext } from '#/shared/testing/fixtures'
import type { ReplyScenarioDecision } from '#/shared/reply/reply-scenario'
import { createV3Seed, mentionOf, seededReviewId } from './ai-v3-seed.test-fixtures'
import {
  createReplyUrgentConflictCheck,
  type ReplyUrgentConflictInput,
  type VerifiedReplyScenario,
} from './reply-urgent-conflict.server'

const IDS = {
  organizationId: 'reply-urgent-conflict-test-org',
  propertyId: '7d000000-0000-4000-8000-000000000001',
  idPrefix: '7d000000',
} as const
const CONNECTION = '7d000000-0003-4000-8000-000000000001'
const OTHER_CONNECTION = '7d000000-0003-4000-8000-000000000002'
const versions = new Map<string, string>()
const NOW = Date.UTC(2026, 11, 16, 12)
const REVIEWED_AT = new Date(Date.UTC(2026, 11, 10, 16))
const URGENT = 1
const ORDINARY = 2

const ACTOR = buildTestAuthContext({
  userId: userId('reply-urgent-conflict-manager'),
  organizationId: organizationId(IDS.organizationId),
  role: 'PropertyManager',
})

function verified(scenario: 'serious' | 'complaint'): VerifiedReplyScenario {
  const decision: ReplyScenarioDecision = {
    case: scenario,
    primary: [1],
    primaryTopic: null,
    secondary: [],
    pointCoverage: 'complete',
    seriousRefs: scenario === 'serious' ? [1] : [],
    disputeRefs: [],
    problemRefs: scenario === 'complaint' ? [1] : [],
    praiseRefs: [],
    uncertainty: 'clear',
    avoidSpans: [],
  }
  return { status: 'verified', case: scenario, topic: null, decision }
}

function input(
  index: number,
  change: Partial<ReplyUrgentConflictInput> = {},
): ReplyUrgentConflictInput {
  return {
    organizationId: organizationId(IDS.organizationId),
    propertyId: propertyId(IDS.propertyId),
    reviewId: reviewId(seededReviewId(IDS, index)),
    googleConnectionId: CONNECTION,
    actorUserId: ACTOR.userId,
    actor: ACTOR,
    replyInputVersion: versions.get(seededReviewId(IDS, index))!,
    boundary: 'writer_start',
    verification: verified('complaint'),
    ...change,
  }
}

describe.sequential('the reply Urgent-conflict check (PostgreSQL)', () => {
  const db: Database = getDb()
  const seed = createV3Seed(db, IDS)
  const check = createReplyUrgentConflictCheck({
    db,
    propertyAccessFor: () => async () => [propertyId(IDS.propertyId)],
    nowEpochMillis: () => NOW,
  })

  async function bindSources(values: Partial<typeof reviewSourceContents.$inferInsert>) {
    const bound = await db
      .update(reviewSourceContents)
      .set(values)
      .where(
        and(
          eq(reviewSourceContents.organizationId, IDS.organizationId),
          eq(reviewSourceContents.propertyId, IDS.propertyId),
        ),
      )
      .returning({
        reviewId: reviewSourceContents.reviewId,
        version: reviewSourceContents.replyInputVersion,
      })
    expect(bound).toHaveLength(2)
    for (const { reviewId: id, version } of bound) {
      if (!version) throw new Error('Review has no current input version')
      versions.set(id, version)
    }
  }

  beforeAll(async () => {
    await seed.setUp()
    await seed.addReview({
      index: URGENT,
      rating: 1,
      reviewedAt: REVIEWED_AT,
      sentiment: 'negative',
      attention: 'urgent',
      urgentReason: 'health',
      mentions: [mentionOf({ topic: 'food_drink', polarity: 'negative' })],
    })
    await seed.addReview({
      index: ORDINARY,
      rating: 2,
      reviewedAt: REVIEWED_AT,
      sentiment: 'negative',
      mentions: [mentionOf({ topic: 'cleanliness', polarity: 'negative' })],
    })
    await seed.seal()
    await db.insert(googleConnections).values(
      [CONNECTION, OTHER_CONNECTION].map((id, n) => ({
        id,
        organizationId: IDS.organizationId,
        googleSubject: `reply-urgent-conflict-subject-${n}`,
        encryptedAccessToken: 'synthetic',
        encryptedRefreshToken: 'synthetic',
        tokenExpiresAt: new Date(NOW + 3_600_000),
        scopes: [],
        connectedBy: ACTOR.userId,
      })),
    )
    await bindSources({ googleConnectionId: CONNECTION })
  })

  afterAll(async () => {
    try {
      // Saving an Urgent analysis also writes an event. Neither it nor a
      // pending delivery belongs to the next suite's global outbox relay.
      await db.delete(workItems).where(eq(workItems.organizationId, IDS.organizationId))
      await db
        .delete(outboxEvents)
        .where(eq(outboxEvents.organizationId, IDS.organizationId))
      await db
        .delete(googleConnections)
        .where(eq(googleConnections.organizationId, IDS.organizationId))
    } finally {
      await seed.tearDown()
    }
  })

  it('withholds a complaint for the exact current Urgent revision', async () => {
    await expect(check.read(input(URGENT))).resolves.toEqual({ status: 'conflict' })
  })

  it('lets a serious response the classifier supported go ahead', async () => {
    await expect(
      check.read(input(URGENT, { verification: verified('serious') })),
    ).resolves.toEqual({ status: 'clear' })
  })

  it('finds nothing to stop on a review that is not Urgent', async () => {
    await expect(check.read(input(ORDINARY))).resolves.toEqual({ status: 'clear' })
  })

  it('answers the same inside a caller’s read-only transaction, taking no lock', async () => {
    const answer = await db.transaction((tx) => check.checkSnapshot(tx, input(URGENT)), {
      accessMode: 'read only',
    })
    expect(answer).toEqual({ status: 'conflict' })
  })

  it('revalidates, locked, inside a caller’s write transaction', async () => {
    await db.transaction(async (tx) => {
      const current = createReplyUrgentConflictCheck({
        db,
        propertyAccessFor: (connection) => {
          expect(connection).toBe(tx)
          return async () => [propertyId(IDS.propertyId)]
        },
        nowEpochMillis: () => NOW,
      })
      const request = input(URGENT, { boundary: 'acceptance' })
      expect(await current.checkLocked(tx, request)).toEqual({ status: 'conflict' })
      expect(await current.checkAttested(tx, request, false)).toEqual({
        status: 'conflict',
      })
    })
  })

  it('keeps the Urgent flag when a manager corrects the mention', async () => {
    await db.insert(aiReviewAnalysisMentionCorrections).values({
      organizationId: IDS.organizationId,
      propertyId: IDS.propertyId,
      reviewId: seededReviewId(IDS, URGENT),
      sourceEpoch: 0,
      sourceRevision: 1,
      analysisSequence: URGENT,
      mentionOrdinal: 0,
      topic: 'food_drink',
      kind: 'not_a_problem',
      correctedBy: ACTOR.userId,
      createdAt: new Date(NOW),
      updatedAt: new Date(NOW),
    })
    await expect(check.read(input(URGENT))).resolves.toEqual({ status: 'conflict' })
  })

  it('withholds for a source bound to another connection', async () => {
    await expect(
      check.read(input(URGENT, { googleConnectionId: OTHER_CONNECTION })),
    ).resolves.toEqual({ status: 'indeterminate', reason: 'source' })
  })

  it('reads nothing for an actor who cannot reach the Property', async () => {
    const outsider = createReplyUrgentConflictCheck({
      db,
      propertyAccessFor: () => async () => [],
      nowEpochMillis: () => NOW,
    })
    await expect(outsider.read(input(URGENT))).resolves.toEqual({
      status: 'indeterminate',
      reason: 'access',
    })
  })

  it('treats a restatement under the same revision as older evidence', async () => {
    const previous = input(URGENT)
    await bindSources({ aiSourceDigest: 'b'.repeat(64) })
    try {
      const current = input(URGENT)
      expect(current.replyInputVersion).not.toBe(previous.replyInputVersion)
      await expect(check.read(previous)).resolves.toEqual({
        status: 'indeterminate',
        reason: 'source',
      })
      await expect(check.read(current)).resolves.toEqual({ status: 'clear' })
    } finally {
      await bindSources({ aiSourceDigest: 'a'.repeat(64) })
    }
  })

  it('follows the current analysis once a newer one replaces the Urgent one', async () => {
    await seed.reanalyze({
      index: URGENT,
      sequence: 10,
      rating: 1,
      reviewedAt: REVIEWED_AT,
      sentiment: 'negative',
      mentions: [mentionOf({ topic: 'food_drink', polarity: 'negative' })],
    })
    await expect(check.read(input(URGENT))).resolves.toEqual({ status: 'clear' })
  })
})
