import { seedReviewContent } from '../analysis/review-content.test-fixtures'
import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { getDb } from '#/shared/db'
import { aiReviewAnalysisBacklog, properties, reviews } from '#/shared/db/schema'
import { deleteTestOrganizations } from '#/shared/testing/integration-helpers'
import { organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import type { OrganizationId, PropertyId } from '#/shared/domain/ids'
import { createAiReviewAnalysisBacklogAdapter, readHeads } from './backlog-store.server'
import type { AiReviewAnalysisBacklogPort } from './contracts'

const NOW = Date.parse('2026-09-15T12:00:00.000Z')
const ORGANIZATION_ID = organizationId(`ai-backlog-${randomUUID()}`)
const OTHER_ORGANIZATION_ID = organizationId(`ai-backlog-${randomUUID()}`)
// The hand-out rotates an Organization's Properties in id order: A comes first.
const [PROPERTY_A, PROPERTY_B] = [randomUUID(), randomUUID()].sort().map(propertyId) as [
  PropertyId,
  PropertyId,
]
/** The other Organization's Property. */
const PROPERTY_C = propertyId(randomUUID())
const DAY = 24 * 60 * 60 * 1_000
/** Days old for each background stage (`review-analysis-stages.ts`). */
const STAGE_1_DAYS = 10
const STAGE_2_DAYS = 500
const STAGE_3_DAYS = 1_000

const OWNER: ReadonlyMap<PropertyId, OrganizationId> = new Map([
  [PROPERTY_A, ORGANIZATION_ID],
  [PROPERTY_B, ORGANIZATION_ID],
  [PROPERTY_C, OTHER_ORGANIZATION_ID],
])

function ownerOf(property: PropertyId): OrganizationId {
  const owner = OWNER.get(property)
  if (owner === undefined) throw new Error('test property has no organization')
  return owner
}

type ClaimInput = Parameters<AiReviewAnalysisBacklogPort['claimReady']>[0]

describe.sequential('AI review analysis backlog adapter (real PostgreSQL)', () => {
  const db = getDb()
  const backlog = createAiReviewAnalysisBacklogAdapter(db)
  let sequence = 0

  /** A claim at `NOW + 1` with nothing excluded, unless the case says otherwise. */
  function claim(overrides: Partial<ClaimInput> = {}) {
    return backlog.claimReady({
      nowEpochMillis: NOW + 1,
      leaseMillis: 60_000,
      perProperty: 10,
      limit: 10,
      excludedOrganizationIds: [],
      excludedPropertyIds: [],
      turn: 0,
      ...overrides,
    })
  }

  async function seedReview(property: PropertyId, reviewedDaysAgo: number) {
    sequence += 1
    const id = reviewId(randomUUID())
    await seedReviewContent({
      id,
      organizationId: ownerOf(property),
      propertyId: property,
      platform: 'google',
      externalId: `ai-backlog-review-${id}`,
      reviewerName: 'Synthetic reviewer',
      rating: 5,
      text: 'Synthetic review',
      languageCode: 'en',
      reviewedAt: new Date(NOW - reviewedDaysAgo * DAY),
      contentExpiresAt: new Date(NOW + 30 * DAY),
      sourceEpoch: 1,
      sourceRevision: 1,
      analysisSequence: sequence,
    })
    return { id, sequence }
  }

  async function enqueue(
    property: PropertyId,
    review: Readonly<{ id: ReturnType<typeof reviewId>; sequence: number }>,
    nowEpochMillis = NOW,
  ) {
    const eventEnvelopeId = randomUUID()
    await backlog.enqueue({
      eventEnvelopeId,
      organizationId: ownerOf(property),
      propertyId: property,
      reviewId: review.id,
      sourceEpoch: 1,
      sourceRevision: 1,
      analysisSequence: review.sequence,
      origin: 'historical_onboarding',
      nowEpochMillis,
    })
    return eventEnvelopeId
  }

  beforeAll(async () => {
    const stale = await db.execute(sql`
      SELECT id FROM organization WHERE id LIKE 'ai-backlog-%'
    `)
    await deleteTestOrganizations(
      db,
      (stale.rows as unknown as ReadonlyArray<Readonly<{ id: string }>>).map(
        (row) => row.id,
      ),
    )
    for (const organization of [ORGANIZATION_ID, OTHER_ORGANIZATION_ID]) {
      await db.execute(sql`
        INSERT INTO organization (id, name, slug, "createdAt")
        VALUES (${organization}, 'AI backlog test', ${organization}, ${new Date(NOW)})
      `)
    }
    await db.insert(properties).values(
      [PROPERTY_A, PROPERTY_B, PROPERTY_C].map((id, index) => ({
        id,
        organizationId: ownerOf(id),
        name: `AI backlog property ${index}`,
        slug: `ai-backlog-${id.slice(0, 8)}`,
        timezone: 'Europe/Sofia',
        countryCode: 'BG',
        profileVersion: 1,
        sourceEpoch: 1,
      })),
    )
  })

  beforeEach(async () => {
    // Claiming is deliberately cross-tenant (one drainer serves every
    // property), so the whole table must start empty for each case.
    await db.delete(aiReviewAnalysisBacklog)
  })

  afterAll(async () => {
    await deleteTestOrganizations(db, [ORGANIZATION_ID, OTHER_ORGANIZATION_ID])
  })

  it('claims the newest reviews first, at most the per-property share', async () => {
    const old = await seedReview(PROPERTY_A, 30)
    const newest = await seedReview(PROPERTY_A, 1)
    const middle = await seedReview(PROPERTY_A, 10)
    await enqueue(PROPERTY_A, old)
    const newestEnvelope = await enqueue(PROPERTY_A, newest)
    const middleEnvelope = await enqueue(PROPERTY_A, middle)

    const claimed = await claim({ perProperty: 2 })

    expect(claimed.map((entry) => entry.eventEnvelopeId)).toEqual([
      newestEnvelope,
      middleEnvelope,
    ])
    expect(claimed[0]).toMatchObject({
      propertyId: PROPERTY_A,
      priority: 'background',
      origin: 'historical_onboarding',
      firstStartedAtEpochMillis: NOW + 1,
    })
    await expect(
      claim({ nowEpochMillis: NOW + 2, perProperty: 2 }),
    ).resolves.toHaveLength(1)
  })

  it('gives every property with ready work a share', async () => {
    await enqueue(PROPERTY_A, await seedReview(PROPERTY_A, 1))
    await enqueue(PROPERTY_A, await seedReview(PROPERTY_A, 2))
    await enqueue(PROPERTY_B, await seedReview(PROPERTY_B, 50))

    const claimed = await claim({ perProperty: 1, limit: 2 })

    expect(new Set(claimed.map((entry) => entry.propertyId))).toEqual(
      new Set([PROPERTY_A, PROPERTY_B]),
    )
  })

  it('re-offers an entry once its lapsed claim is requeued, or once it is rescheduled', async () => {
    const envelope = await enqueue(PROPERTY_A, await seedReview(PROPERTY_A, 1))
    await claim({ nowEpochMillis: NOW })

    await expect(claim({ nowEpochMillis: NOW + 60_000 })).resolves.toEqual([])
    await expect(
      backlog.requeueExpiredClaims({ nowEpochMillis: NOW + 59_999 }),
    ).resolves.toBe(0)
    await expect(
      backlog.requeueExpiredClaims({ nowEpochMillis: NOW + 60_000 }),
    ).resolves.toBe(1)
    const lapsed = await claim({ nowEpochMillis: NOW + 60_000 })
    expect(lapsed.map((entry) => entry.eventEnvelopeId)).toEqual([envelope])
    expect(lapsed[0]?.firstStartedAtEpochMillis).toBe(NOW)

    await backlog.reschedule({
      eventEnvelopeId: envelope,
      organizationId: ORGANIZATION_ID,
      nextAttemptAtEpochMillis: NOW + 120_000,
      nowEpochMillis: NOW + 60_001,
    })
    await expect(claim({ nowEpochMillis: NOW + 119_999 })).resolves.toEqual([])
    await expect(claim({ nowEpochMillis: NOW + 120_000 })).resolves.toEqual([
      expect.objectContaining({ eventEnvelopeId: envelope, attempts: 1 }),
    ])
  })

  it('requeues only lapsed claims and keeps their first start', async () => {
    const lapsing = await enqueue(PROPERTY_A, await seedReview(PROPERTY_A, 1))
    await claim({ nowEpochMillis: NOW, leaseMillis: 10_000 })
    const holding = await enqueue(PROPERTY_B, await seedReview(PROPERTY_B, 1))
    await claim({ nowEpochMillis: NOW + 5_000, leaseMillis: 60_000 })

    await expect(
      backlog.requeueExpiredClaims({ nowEpochMillis: NOW + 10_000 }),
    ).resolves.toBe(1)

    const rows = await db
      .select({
        eventEnvelopeId: aiReviewAnalysisBacklog.eventEnvelopeId,
        state: aiReviewAnalysisBacklog.state,
        claimedUntil: aiReviewAnalysisBacklog.claimedUntil,
        firstStartedAt: aiReviewAnalysisBacklog.firstStartedAt,
        nextAttemptAt: aiReviewAnalysisBacklog.nextAttemptAt,
        attempts: aiReviewAnalysisBacklog.attempts,
      })
      .from(aiReviewAnalysisBacklog)
    expect(rows).toEqual(
      expect.arrayContaining([
        {
          eventEnvelopeId: lapsing,
          state: 'queued',
          claimedUntil: null,
          firstStartedAt: new Date(NOW),
          nextAttemptAt: new Date(NOW + 10_000),
          attempts: 0,
        },
        {
          eventEnvelopeId: holding,
          state: 'claimed',
          claimedUntil: new Date(NOW + 65_000),
          firstStartedAt: new Date(NOW + 5_000),
          nextAttemptAt: new Date(NOW),
          attempts: 0,
        },
      ]),
    )
  })

  it('releases a claimed entry untried: no attempt counted and its first start cleared', async () => {
    const envelope = await enqueue(PROPERTY_A, await seedReview(PROPERTY_A, 1))
    const claimAt = (nowEpochMillis: number) => claim({ nowEpochMillis })
    // One tried attempt first, so the release has an attempt count and a first
    // start to leave alone and to clear.
    await claimAt(NOW)
    await backlog.reschedule({
      eventEnvelopeId: envelope,
      organizationId: ORGANIZATION_ID,
      nextAttemptAtEpochMillis: NOW + 1_000,
      nowEpochMillis: NOW + 1,
    })
    await expect(claimAt(NOW + 1_000)).resolves.toEqual([
      expect.objectContaining({ attempts: 1, firstStartedAtEpochMillis: NOW }),
    ])

    await backlog.release({
      eventEnvelopeId: envelope,
      organizationId: ORGANIZATION_ID,
      nextAttemptAtEpochMillis: NOW + 61_000,
      nowEpochMillis: NOW + 1_001,
    })

    const [row] = await db
      .select({
        state: aiReviewAnalysisBacklog.state,
        attempts: aiReviewAnalysisBacklog.attempts,
        claimedUntil: aiReviewAnalysisBacklog.claimedUntil,
        firstStartedAt: aiReviewAnalysisBacklog.firstStartedAt,
        nextAttemptAt: aiReviewAnalysisBacklog.nextAttemptAt,
      })
      .from(aiReviewAnalysisBacklog)
    expect(row).toEqual({
      state: 'queued',
      attempts: 1,
      claimedUntil: null,
      firstStartedAt: null,
      nextAttemptAt: new Date(NOW + 61_000),
    })
    // Held until its time, then taken as an entry that starts now: the
    // operation horizon does not run while the entry was refused.
    await expect(claimAt(NOW + 60_999)).resolves.toEqual([])
    await expect(claimAt(NOW + 61_000)).resolves.toEqual([
      expect.objectContaining({
        eventEnvelopeId: envelope,
        attempts: 1,
        firstStartedAtEpochMillis: NOW + 61_000,
      }),
    ])
  })

  // A review that arrives while Review Analysis is stopped is queued as a live
  // entry and asked about once a minute until the stop lifts, however long
  // that is. It must come out of that wait exactly as it went in.
  it('holds a live entry through repeated releases, untried', async () => {
    const review = await seedReview(PROPERTY_A, 0)
    const eventEnvelopeId = randomUUID()
    await backlog.enqueue({
      eventEnvelopeId,
      organizationId: ORGANIZATION_ID,
      propertyId: PROPERTY_A,
      reviewId: review.id,
      sourceEpoch: 1,
      sourceRevision: 1,
      analysisSequence: review.sequence,
      origin: 'deferred_live',
      nowEpochMillis: NOW,
    })

    for (const askedAt of [NOW, NOW + 60_000, NOW + 120_000]) {
      await expect(claim({ nowEpochMillis: askedAt })).resolves.toEqual([
        expect.objectContaining({
          eventEnvelopeId,
          origin: 'deferred_live',
          attempts: 0,
          firstStartedAtEpochMillis: askedAt,
        }),
      ])
      await backlog.release({
        eventEnvelopeId,
        organizationId: ORGANIZATION_ID,
        nextAttemptAtEpochMillis: askedAt + 60_000,
        nowEpochMillis: askedAt,
      })
    }

    const [row] = await db
      .select({
        state: aiReviewAnalysisBacklog.state,
        attempts: aiReviewAnalysisBacklog.attempts,
        firstStartedAt: aiReviewAnalysisBacklog.firstStartedAt,
        nextAttemptAt: aiReviewAnalysisBacklog.nextAttemptAt,
      })
      .from(aiReviewAnalysisBacklog)
    expect(row).toEqual({
      state: 'queued',
      attempts: 0,
      firstStartedAt: null,
      nextAttemptAt: new Date(NOW + 180_000),
    })
    await expect(
      backlog.hasPendingForReview({
        organizationId: ORGANIZATION_ID,
        propertyId: PROPERTY_A,
        reviewId: review.id,
      }),
    ).resolves.toBe(true)
  })

  it('releases only the named entry of the named Organization', async () => {
    const envelope = await enqueue(PROPERTY_A, await seedReview(PROPERTY_A, 1))
    await claim({ nowEpochMillis: NOW })

    await backlog.release({
      eventEnvelopeId: envelope,
      organizationId: organizationId('ai-backlog-another-organization'),
      nextAttemptAtEpochMillis: NOW + 61_000,
      nowEpochMillis: NOW + 1,
    })

    await expect(
      backlog.readProgress({
        organizationId: ORGANIZATION_ID,
        propertyId: PROPERTY_A,
        sourceEpoch: 1,
        reviewAnalysisEpoch: 1,
      }),
    ).resolves.toMatchObject({ queued: 0, inProgress: 1 })
  })

  it('enqueues idempotently by origin event and completes by deleting', async () => {
    const review = await seedReview(PROPERTY_A, 1)
    const envelope = await enqueue(PROPERTY_A, review)
    await backlog.enqueue({
      eventEnvelopeId: envelope,
      organizationId: ORGANIZATION_ID,
      propertyId: PROPERTY_A,
      reviewId: review.id,
      sourceEpoch: 1,
      sourceRevision: 1,
      analysisSequence: review.sequence,
      origin: 'backfill',
      nowEpochMillis: NOW,
    })
    await expect(
      backlog.hasPendingForReview({
        organizationId: ORGANIZATION_ID,
        propertyId: PROPERTY_A,
        reviewId: review.id,
      }),
    ).resolves.toBe(true)

    await backlog.complete({ eventEnvelopeId: envelope, organizationId: ORGANIZATION_ID })

    await expect(
      backlog.hasPendingForReview({
        organizationId: ORGANIZATION_ID,
        propertyId: PROPERTY_A,
        reviewId: review.id,
      }),
    ).resolves.toBe(false)
  })

  async function storedReviewedAt(eventEnvelopeId: string): Promise<Date | null> {
    const [row] = await db
      .select({ reviewedAt: aiReviewAnalysisBacklog.reviewedAt })
      .from(aiReviewAnalysisBacklog)
      .where(eq(aiReviewAnalysisBacklog.eventEnvelopeId, eventEnvelopeId))
    return row?.reviewedAt ?? null
  }

  it("stores the review's publication time from its source content", async () => {
    const review = await seedReview(PROPERTY_A, 400)

    const envelope = await enqueue(PROPERTY_A, review)

    expect(await storedReviewedAt(envelope)).toEqual(new Date(NOW - 400 * DAY))
  })

  it("falls back to the review's creation time when it has no source content", async () => {
    sequence += 1
    const id = reviewId(randomUUID())
    const createdAt = new Date(NOW - 90 * DAY)
    await db.insert(reviews).values({
      id,
      organizationId: ORGANIZATION_ID,
      propertyId: PROPERTY_A,
      platform: 'google',
      sourceEpoch: 1,
      sourceRevision: 1,
      analysisSequence: sequence,
      createdAt,
    })

    const envelope = await enqueue(PROPERTY_A, { id, sequence })

    expect(await storedReviewedAt(envelope)).toEqual(createdAt)
  })

  it('keeps the first stored time when the same origin event is enqueued again', async () => {
    const review = await seedReview(PROPERTY_A, 5)
    const envelope = await enqueue(PROPERTY_A, review)
    await db
      .update(aiReviewAnalysisBacklog)
      .set({ reviewedAt: null })
      .where(eq(aiReviewAnalysisBacklog.eventEnvelopeId, envelope))

    await backlog.enqueue({
      eventEnvelopeId: envelope,
      organizationId: ORGANIZATION_ID,
      propertyId: PROPERTY_A,
      reviewId: review.id,
      sourceEpoch: 1,
      sourceRevision: 1,
      analysisSequence: review.sequence,
      origin: 'historical_onboarding',
      nowEpochMillis: NOW,
    })

    expect(await storedReviewedAt(envelope)).toBeNull()
  })

  it('claims one requested review as interactive ahead of the queue', async () => {
    const requested = await seedReview(PROPERTY_A, 40)
    await enqueue(PROPERTY_A, await seedReview(PROPERTY_A, 1))
    const requestedEnvelope = await enqueue(PROPERTY_A, requested)

    const claimed = await backlog.claimForReview({
      organizationId: ORGANIZATION_ID,
      propertyId: PROPERTY_A,
      reviewId: requested.id,
      nowEpochMillis: NOW + 1,
      leaseMillis: 60_000,
    })
    expect(claimed).toMatchObject({
      eventEnvelopeId: requestedEnvelope,
      priority: 'interactive',
    })
    await expect(
      backlog.claimForReview({
        organizationId: ORGANIZATION_ID,
        propertyId: PROPERTY_A,
        reviewId: requested.id,
        nowEpochMillis: NOW + 2,
        leaseMillis: 60_000,
      }),
    ).resolves.toBeNull()

    await backlog.reschedule({
      eventEnvelopeId: requestedEnvelope,
      organizationId: ORGANIZATION_ID,
      nextAttemptAtEpochMillis: NOW + 3,
      nowEpochMillis: NOW + 3,
    })
    const next = await claim({ nowEpochMillis: NOW + 4, perProperty: 1, limit: 1 })
    expect(next.map((entry) => entry.eventEnvelopeId)).toEqual([requestedEnvelope])
  })

  async function queueAged(property: PropertyId, reviewedDaysAgo: number) {
    return enqueue(property, await seedReview(property, reviewedDaysAgo))
  }

  const envelopes = (entries: ReadonlyArray<Readonly<{ eventEnvelopeId: string }>>) =>
    entries.map((entry) => entry.eventEnvelopeId)

  it("finishes an Organization's stage on every Property before any starts the next", async () => {
    const recentA = await queueAged(PROPERTY_A, STAGE_1_DAYS)
    const comparisonA = await queueAged(PROPERTY_A, STAGE_2_DAYS)
    const comparisonB = await queueAged(PROPERTY_B, STAGE_2_DAYS)
    const oldB = await queueAged(PROPERTY_B, STAGE_3_DAYS)

    // Property B has nothing recent, but its Organization does: B waits.
    expect(envelopes(await claim())).toEqual([recentA])
    // With the recent review taken, the Organization moves on together.
    expect(new Set(envelopes(await claim({ nowEpochMillis: NOW + 2 })))).toEqual(
      new Set([comparisonA, comparisonB]),
    )
    expect(envelopes(await claim({ nowEpochMillis: NOW + 3 }))).toEqual([oldB])
  })

  it('gives every Organization its own stage', async () => {
    const recentA = await queueAged(PROPERTY_A, STAGE_1_DAYS)
    const oldC = await queueAged(PROPERTY_C, STAGE_3_DAYS)

    // The other Organization has only old history; it does not wait for this one's recent.
    expect(new Set(envelopes(await claim()))).toEqual(new Set([recentA, oldC]))
  })

  it("does not let an Organization held in a stage by refused work stop another's later stages", async () => {
    await queueAged(PROPERTY_A, STAGE_1_DAYS)
    const comparisonB = await queueAged(PROPERTY_B, STAGE_2_DAYS)
    const oldC = await queueAged(PROPERTY_C, STAGE_3_DAYS)

    // Property A is refused: it neither runs nor holds Property B back, and the
    // other Organization goes on with its own stage.
    const claimed = await claim({ excludedPropertyIds: [PROPERTY_A] })
    expect(new Set(envelopes(claimed))).toEqual(new Set([comparisonB, oldC]))
    // A whole Organization left out leaves the other's work alone.
    await db.delete(aiReviewAnalysisBacklog)
    await queueAged(PROPERTY_A, STAGE_1_DAYS)
    const recentC = await queueAged(PROPERTY_C, STAGE_1_DAYS)
    expect(
      envelopes(await claim({ excludedOrganizationIds: [ORGANIZATION_ID] })),
    ).toEqual([recentC])
  })

  it('lets Organizations take turns, whatever their size', async () => {
    for (let index = 0; index < 3; index += 1) {
      await queueAged(PROPERTY_A, STAGE_1_DAYS + index)
      await queueAged(PROPERTY_B, STAGE_1_DAYS + index)
      await queueAged(PROPERTY_C, STAGE_1_DAYS + index)
    }

    const organizationsOf = (entries: Awaited<ReturnType<typeof claim>>) =>
      entries.map((entry) => entry.organizationId).sort()
    // Two slots: one each, though one Organization has twice the work.
    expect(organizationsOf(await claim({ limit: 2 }))).toEqual(
      [ORGANIZATION_ID, OTHER_ORGANIZATION_ID].sort(),
    )
    // One slot: the turn decides who has it, and the next turn the other.
    const first = await claim({ nowEpochMillis: NOW + 2, limit: 1, turn: 0 })
    const second = await claim({ nowEpochMillis: NOW + 3, limit: 1, turn: 1 })
    expect([...organizationsOf(first), ...organizationsOf(second)].sort()).toEqual(
      [ORGANIZATION_ID, OTHER_ORGANIZATION_ID].sort(),
    )
  })

  it('hands out a requested review first, however old, beside its Organization history', async () => {
    const history = await queueAged(PROPERTY_A, STAGE_1_DAYS)
    const requested = await seedReview(PROPERTY_B, STAGE_3_DAYS)
    const requestedEnvelope = await enqueue(PROPERTY_B, requested)
    await db
      .update(aiReviewAnalysisBacklog)
      .set({ priority: 'interactive' })
      .where(eq(aiReviewAnalysisBacklog.eventEnvelopeId, requestedEnvelope))

    const claimed = await claim({ interactive: { perProperty: 1 } })

    expect(claimed).toEqual([
      expect.objectContaining({
        eventEnvelopeId: requestedEnvelope,
        priority: 'interactive',
      }),
      expect.objectContaining({ eventEnvelopeId: history, priority: 'background' }),
    ])
  })

  async function queueRequested(property: PropertyId, reviewedDaysAgo: number) {
    const envelope = await queueAged(property, reviewedDaysAgo)
    await db
      .update(aiReviewAnalysisBacklog)
      .set({ priority: 'interactive' })
      .where(eq(aiReviewAnalysisBacklog.eventEnvelopeId, envelope))
    return envelope
  }

  it('lets a requested review through a background park of its Organization or Property, and not history', async () => {
    await queueAged(PROPERTY_A, STAGE_1_DAYS)
    const requested = await queueRequested(PROPERTY_A, STAGE_3_DAYS)
    await queueAged(PROPERTY_C, STAGE_1_DAYS)

    const claimed = await claim({
      excludedBackgroundOrganizationIds: [ORGANIZATION_ID],
      excludedBackgroundPropertyIds: [PROPERTY_C],
    })

    expect(envelopes(claimed)).toEqual([requested])
  })

  it("reads a Property's best requested review and its best history as two heads", async () => {
    const requested = await queueRequested(PROPERTY_A, STAGE_1_DAYS)
    // The Property's history starts in stage 2, and so does the Organization's:
    // the requested review has no say in the history stage.
    const comparisonA = await queueAged(PROPERTY_A, STAGE_2_DAYS)
    const comparisonB = await queueAged(PROPERTY_B, STAGE_2_DAYS)
    await queueAged(PROPERTY_B, STAGE_3_DAYS)

    const claimed = await claim({ interactive: { perProperty: 2 } })

    expect(envelopes(claimed)[0]).toBe(requested)
    expect(new Set(envelopes(claimed))).toEqual(
      new Set([requested, comparisonA, comparisonB]),
    )
  })

  it('reads one head for a Property whose only ready entries are history', async () => {
    await queueAged(PROPERTY_A, STAGE_1_DAYS)
    await queueAged(PROPERTY_A, STAGE_3_DAYS)

    const heads = await readHeads(db, new Date(NOW + 1))

    expect(heads).toEqual([
      { organizationId: ORGANIZATION_ID, propertyId: PROPERTY_A, stage: 1 },
    ])
  })

  it('reads only a history head while the requested review is not ready yet', async () => {
    const requested = await queueRequested(PROPERTY_A, STAGE_1_DAYS)
    await queueAged(PROPERTY_A, STAGE_2_DAYS)
    await db
      .update(aiReviewAnalysisBacklog)
      .set({ nextAttemptAt: new Date(NOW + DAY) })
      .where(eq(aiReviewAnalysisBacklog.eventEnvelopeId, requested))

    const heads = await readHeads(db, new Date(NOW + 1))

    expect(heads).toEqual([
      { organizationId: ORGANIZATION_ID, propertyId: PROPERTY_A, stage: 2 },
    ])
  })

  it('keeps each head to its own Organization and Property', async () => {
    await queueRequested(PROPERTY_A, STAGE_3_DAYS)
    await queueAged(PROPERTY_A, STAGE_1_DAYS)
    const requestedC = await queueRequested(PROPERTY_C, STAGE_3_DAYS)
    const historyC = await queueAged(PROPERTY_C, STAGE_1_DAYS)

    const claimed = await claim({
      excludedOrganizationIds: [ORGANIZATION_ID],
      interactive: { perProperty: 1 },
    })

    expect(envelopes(claimed)).toEqual([requestedC, historyC])
    for (const entry of claimed) {
      expect(entry.organizationId).toBe(ownerOf(entry.propertyId))
    }
  })

  it("leaves out only a Property's requested reviews for an interactive park, not its history", async () => {
    await queueRequested(PROPERTY_A, STAGE_1_DAYS)
    const history = await queueAged(PROPERTY_A, STAGE_1_DAYS)
    const requestedB = await queueRequested(PROPERTY_B, STAGE_1_DAYS)

    const claimed = await claim({
      excludedInteractivePropertyIds: [PROPERTY_A],
      interactive: { perProperty: 1 },
    })

    expect(envelopes(claimed)).toEqual([requestedB, history])
  })

  it('hands out only requested reviews while the background lane is paused', async () => {
    await queueAged(PROPERTY_A, STAGE_1_DAYS)
    const requested = await queueRequested(PROPERTY_B, STAGE_3_DAYS)
    await queueAged(PROPERTY_C, STAGE_1_DAYS)

    expect(envelopes(await claim({ backgroundPaused: true }))).toEqual([requested])
  })

  it('still holds a requested review back when its own Property is excluded', async () => {
    await queueRequested(PROPERTY_A, STAGE_3_DAYS)
    const otherHistory = await queueAged(PROPERTY_C, STAGE_1_DAYS)

    const claimed = await claim({ excludedPropertyIds: [PROPERTY_A] })

    expect(envelopes(claimed)).toEqual([otherHistory])
  })

  it('holds a requested review to the interactive caps when they are given', async () => {
    await queueRequested(PROPERTY_A, STAGE_1_DAYS)
    await queueRequested(PROPERTY_A, STAGE_1_DAYS)

    const claimed = await claim({ perProperty: 10, interactive: { perProperty: 1 } })

    expect(claimed).toHaveLength(1)
  })

  it('hands out an entry without a publication time with the recent stage, first', async () => {
    const recent = await queueAged(PROPERTY_A, STAGE_1_DAYS)
    const unknown = await queueAged(PROPERTY_A, STAGE_3_DAYS)
    await queueAged(PROPERTY_A, STAGE_2_DAYS)
    await db
      .update(aiReviewAnalysisBacklog)
      .set({ reviewedAt: null })
      .where(eq(aiReviewAnalysisBacklog.eventEnvelopeId, unknown))

    expect(envelopes(await claim())).toEqual([unknown, recent])
  })

  it('takes at most perProperty from a Property and limit in all', async () => {
    for (let index = 0; index < 4; index += 1) {
      await queueAged(PROPERTY_A, STAGE_1_DAYS + index)
      await queueAged(PROPERTY_C, STAGE_1_DAYS + index)
    }

    const perProperty = await claim({ perProperty: 2, limit: 10 })
    expect(perProperty.filter((entry) => entry.propertyId === PROPERTY_A)).toHaveLength(2)
    expect(perProperty.filter((entry) => entry.propertyId === PROPERTY_C)).toHaveLength(2)
    await expect(claim({ nowEpochMillis: NOW + 2, limit: 3 })).resolves.toHaveLength(3)
  })

  it("holds each Organization and Property to its cap and room, from the Organization's cursor", async () => {
    for (let index = 0; index < 4; index += 1) {
      await queueAged(PROPERTY_A, STAGE_1_DAYS + index)
      await queueAged(PROPERTY_B, STAGE_1_DAYS + index)
      await queueAged(PROPERTY_C, STAGE_1_DAYS + index)
    }
    const countBy = (entries: Awaited<ReturnType<typeof claim>>) => ({
      a: entries.filter((entry) => entry.propertyId === PROPERTY_A).length,
      b: entries.filter((entry) => entry.propertyId === PROPERTY_B).length,
      c: entries.filter((entry) => entry.propertyId === PROPERTY_C).length,
    })

    // The cursor names the Organization's second Property as its first.
    expect(
      countBy(
        await claim({
          limit: 1,
          propertyCursors: new Map([[ORGANIZATION_ID, 1]]),
          excludedOrganizationIds: [OTHER_ORGANIZATION_ID],
        }),
      ),
    ).toEqual({ a: 0, b: 1, c: 0 })
    expect(
      countBy(
        await claim({
          nowEpochMillis: NOW + 2,
          perOrganization: 3,
          organizationRoom: new Map([[OTHER_ORGANIZATION_ID, 1]]),
          propertyRoom: new Map([[PROPERTY_B, 0]]),
        }),
      ),
    ).toEqual({ a: 3, b: 0, c: 1 })
  })

  it('skips an entry another claim holds, and two claims at once never share one', async () => {
    for (let index = 0; index < 6; index += 1) {
      await queueAged(PROPERTY_A, STAGE_1_DAYS + index)
    }
    const newest = await queueAged(PROPERTY_A, 1)

    // Another transaction holds the newest entry's row: the claim passes over
    // it rather than waiting for it.
    await db.transaction(async (tx) => {
      await tx.execute(sql`
        SELECT 1 FROM ai_review_analysis_backlog
        WHERE event_envelope_id = ${newest}::uuid
        FOR UPDATE
      `)
      const claimed = await claim({ perProperty: 2, limit: 2 })
      expect(claimed).toHaveLength(2)
      expect(envelopes(claimed)).not.toContain(newest)
    })

    const [left, right] = await Promise.all([
      claim({ nowEpochMillis: NOW + 2, perProperty: 3, limit: 3 }),
      claim({ nowEpochMillis: NOW + 2, perProperty: 3, limit: 3 }),
    ])
    const both = [...envelopes(left ?? []), ...envelopes(right ?? [])]
    expect(new Set(both).size).toBe(both.length)
    expect(both.length).toBeGreaterThan(0)
  })

  it('counts queued and in-progress entries for a property', async () => {
    await enqueue(PROPERTY_A, await seedReview(PROPERTY_A, 1))
    await enqueue(PROPERTY_A, await seedReview(PROPERTY_A, 2))
    await enqueue(PROPERTY_B, await seedReview(PROPERTY_B, 3))
    await claim({ nowEpochMillis: NOW, perProperty: 1, limit: 1 })

    const progressA = await backlog.readProgress({
      organizationId: ORGANIZATION_ID,
      propertyId: PROPERTY_A,
      sourceEpoch: 1,
      reviewAnalysisEpoch: 1,
    })
    const progressB = await backlog.readProgress({
      organizationId: ORGANIZATION_ID,
      propertyId: PROPERTY_B,
      sourceEpoch: 1,
      reviewAnalysisEpoch: 1,
    })

    expect(progressA.queued + progressA.inProgress).toBe(2)
    expect(progressB.queued + progressB.inProgress).toBe(1)
    expect(progressA.inProgress + progressB.inProgress).toBe(1)
    expect(progressA).toMatchObject({ analysed: 0, settled: 0 })
  })
})
