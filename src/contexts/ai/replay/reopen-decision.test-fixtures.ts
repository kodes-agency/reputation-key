// The Property the retry decision's PostgreSQL suite reads: a review for each case of the
// worker's reopen rule above the authorization's start sequence, for each of the first
// replay's at or below it, and for rows another revision left at a review's own sequence.
// Every row is invented; only ids, states and failure codes exist here.
import { eq, sql } from 'drizzle-orm'
import { getDb, type Database } from '#/shared/db'
import {
  aiPropertyAggregateSettlements,
  aiReviewAnalyses,
  aiReviewAnalysisEnrollments,
  materialReviewRevisions,
  outboxEvents,
  properties,
} from '#/shared/db/schema'
import { seedEnabledReviewAnalysis } from '#/shared/db/testing/enabled-review-analysis-fixture'
import {
  insertAnalysisOperation,
  seedAnalysisProperty,
} from '#/shared/db/testing/review-analysis-store-fixture'
import { organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import { deleteTestOrganizations } from '#/shared/testing/integration-helpers'
import { seedReviewContent } from '../analysis/review-content.test-fixtures'
import {
  AI_REVIEW_ANALYSIS_MAX_REOPENS,
  AI_REVIEW_ANALYSIS_REOPEN_CODES,
} from '../domain/review-analysis-reopen'
import { insertBacklogEntry } from './backlog-store.server'
import type { ReviewAnalysisEnrollmentFence } from './contracts'
import type {
  ReviewAnalysisRetryCandidate,
  ReviewAnalysisRetryDecision,
} from './reopen-store.server'

export const NOW = new Date('2026-09-29T17:37:00.000Z')
export const LATER = new Date('2026-09-29T17:45:00.000Z')
const DAY_MS = 24 * 60 * 60_000
/** The authorization's start: the first-enablement replay owns every sequence up to it. */
const START = 10
export const ORGANIZATION_ID = 'ai-reopen-decision-test-org'
export const PROPERTY_ID = '74100000-0000-4000-8000-000000000001'
const LINEAGE_ID = '74100000-0000-4000-8000-000000000002'
export const SCOPE = {
  organizationId: ORGANIZATION_ID,
  propertyId: PROPERTY_ID,
  sourceEpoch: 0,
  reviewAnalysisEpoch: 1,
} as const
export const FENCE: ReviewAnalysisEnrollmentFence = {
  authorizationLineageId: LINEAGE_ID,
  authorizationStateVersion: 1,
  sourceEpoch: 0,
  reviewAnalysisEpoch: 1,
  analysisStartSequence: START,
}

/** The reviews by case. The first failure of each reopen code takes 101 onwards. */
export const CASE = {
  secondAttempt: 9,
  thirdAttempt: 10,
  spent: 11,
  editedAfterSpent: 12,
  refusedAfterRecoverable: 13,
  refused: 14,
  pending: 15,
  executing: 16,
  unsettled: 17,
  analysed: 18,
  queuedAtStart: 19,
  delayedByBacklog: 20,
  analysableAtStart: 30,
  withoutText: 31,
  expired: 32,
  earlierGrantFailure: 33,
  // Never numbered (0): a row kept from before sequences were written.
  unnumberedAtStart: 34,
  // At revision 2, with revision 1's rows at the same sequence: never so in sound data.
  otherRevisionGaveUp: 40,
  otherRevisionOpen: 41,
  otherRevisionResult: 42,
  ownOpenBesideOtherRevision: 43,
} as const
const firstFailureOf = (position: number) => 101 + position

/** One id space per kind of row, all under this suite's prefix. */
export const uuid = (kind: number, index: number) =>
  `74100000-${String(kind).padStart(4, '0')}-4000-8000-${String(index).padStart(12, '0')}`
export const reviewIdOf = (index: number) => uuid(1, index)
const operationIdOf = (sequence: number, revision = 1) =>
  uuid(2, revision * 1_000 + sequence)
const originEventIdOf = (sequence: number, revision = 1) =>
  uuid(3, revision * 1_000 + sequence)
export const envelopeIdOf = (index: number) => uuid(4, index)
export const correlationIdOf = (index: number) => uuid(5, index)

type Identity = Readonly<{ sourceRevision: number; analysisSequence: number }>
export type Seeded = Identity & Readonly<{ index: number }>
type Text = 'analysable' | 'missing' | 'expired'
type Failure = Readonly<{ code: string; sourceRevision?: number }>

/** Enrollment states whose first replay is still to come, and those past it. */
export const REPLAYING_STATES = [
  'awaiting_assisted_approval',
  'queued',
  'running',
] as const
export const ENDED_STATES = ['caught_up', 'stalled', 'superseded'] as const
type EnrollmentState = (typeof REPLAYING_STATES)[number] | (typeof ENDED_STATES)[number]

const db: Database = getDb()
let lastSequence = START

export async function clearDecisionScope(): Promise<void> {
  await db.execute(sql`
    DELETE FROM event_consumer_receipts
    WHERE event_id IN (
      SELECT id FROM outbox_events WHERE organization_id = ${ORGANIZATION_ID}
    )
  `)
  await db.delete(outboxEvents).where(eq(outboxEvents.organizationId, ORGANIZATION_ID))
  await db
    .delete(aiReviewAnalysisEnrollments)
    .where(eq(aiReviewAnalysisEnrollments.propertyId, PROPERTY_ID))
  await db.delete(properties).where(eq(properties.id, PROPERTY_ID))
  await deleteTestOrganizations(db, [ORGANIZATION_ID])
}

async function seedReview(
  index: number,
  input: Readonly<{ analysisSequence: number; sourceRevision?: number; text?: Text }>,
): Promise<Seeded> {
  const sourceRevision = input.sourceRevision ?? 1
  const text = input.text ?? 'analysable'
  await seedReviewContent({
    id: reviewIdOf(index),
    organizationId: ORGANIZATION_ID,
    propertyId: PROPERTY_ID,
    platform: 'google',
    externalId: `ai-reopen-decision-${index}`,
    reviewerName: 'Synthetic reviewer',
    rating: 4,
    text: text === 'missing' ? null : 'Synthetic review content',
    languageCode: 'en',
    reviewedAt: NOW,
    contentExpiresAt:
      text === 'expired'
        ? new Date(NOW.getTime() + DAY_MS)
        : new Date(Date.now() + 365 * DAY_MS),
    sourceEpoch: 0,
    sourceRevision,
    analysisSequence: input.analysisSequence,
    aiSourceByteLength: 24,
    aiSourceDigest: 'a'.repeat(64),
    withMaterialRevision: true,
  })
  return { index, sourceRevision, analysisSequence: input.analysisSequence }
}

async function operation(
  index: number,
  input: Readonly<{
    analysisSequence: number
    sourceRevision?: number
    state: 'failed' | 'succeeded' | 'pending' | 'executing'
    failureCode?: string
  }>,
): Promise<void> {
  const sourceRevision = input.sourceRevision ?? 1
  await insertAnalysisOperation(db, {
    id: operationIdOf(input.analysisSequence, sourceRevision),
    organizationId: ORGANIZATION_ID,
    propertyId: PROPERTY_ID,
    reviewId: reviewIdOf(index),
    authorizationLineageId: LINEAGE_ID,
    analysisSequence: input.analysisSequence,
    sourceEpoch: 0,
    sourceRevision,
    profile: 'review-analysis-v2',
    state: input.state,
    idempotencyKey: `analysis:${originEventIdOf(input.analysisSequence, sourceRevision)}`,
    originEventId: originEventIdOf(input.analysisSequence, sourceRevision),
    requestFingerprint: 'b'.repeat(64),
    sourceDigest: 'c'.repeat(64),
    subjectHmacKeyVersion: 'ai-reopen-decision-test-v1',
    reviewedAt: NOW,
    now: NOW,
    expiresAt: new Date(NOW.getTime() + DAY_MS),
    executionAttempt: 4,
    failureCode: input.failureCode ?? null,
  })
}

async function settle(index: number, analysisSequence: number): Promise<void> {
  await db.insert(aiPropertyAggregateSettlements).values({
    organizationId: ORGANIZATION_ID,
    propertyId: PROPERTY_ID,
    reviewId: reviewIdOf(index),
    sourceEpoch: 0,
    reviewAnalysisEpoch: 1,
    analysisSequence,
    settledAt: NOW,
  })
}

/** A succeeded operation with its ready analysis at this identity. */
async function readyAnalysis(index: number, identity: Identity): Promise<void> {
  const { sourceRevision, analysisSequence } = identity
  await operation(index, { sourceRevision, analysisSequence, state: 'succeeded' })
  await db.insert(aiReviewAnalyses).values({
    organizationId: ORGANIZATION_ID,
    propertyId: PROPERTY_ID,
    reviewId: reviewIdOf(index),
    sourceEpoch: 0,
    sourceRevision,
    analysisSequence,
    operationId: operationIdOf(analysisSequence, sourceRevision),
    authorizationLineageId: LINEAGE_ID,
    reviewAnalysisEpoch: 1,
    propertyProfileVersion: 1,
    analysisProfileVersion: 'review-analysis-v2',
    status: 'ready',
    sentiment: 'positive',
    primaryCategory: 'service',
    attention: 'low',
    generatedAt: NOW,
    expiresAt: new Date(NOW.getTime() + 365 * DAY_MS),
  })
}

/** Operations that each gave up and settled, one sequence each; the last is current. */
async function abandoned(index: number, failures: readonly Failure[]): Promise<Seeded> {
  const sequences = failures.map(() => ++lastSequence)
  const last = failures.at(-1)
  const current = sequences.at(-1)
  if (last === undefined || current === undefined) throw new Error('no failure to seed')
  const seeded = await seedReview(index, {
    analysisSequence: current,
    sourceRevision: last.sourceRevision ?? 1,
  })
  for (const [position, failure] of failures.entries()) {
    const analysisSequence = sequences[position] ?? current
    await operation(index, {
      analysisSequence,
      sourceRevision: failure.sourceRevision ?? 1,
      state: 'failed',
      failureCode: failure.code,
    })
    await settle(index, analysisSequence)
  }
  return seeded
}

async function queue(
  index: number,
  identity: Identity,
  origin: 'historical_onboarding' | 'deferred_live',
): Promise<void> {
  await insertBacklogEntry(db, {
    eventEnvelopeId: envelopeIdOf(index),
    organizationId: organizationId(ORGANIZATION_ID),
    propertyId: propertyId(PROPERTY_ID),
    reviewId: reviewId(reviewIdOf(index)),
    sourceEpoch: 0,
    sourceRevision: identity.sourceRevision,
    analysisSequence: identity.analysisSequence,
    origin,
    priority: 'background',
    nowEpochMillis: NOW.getTime(),
  })
}

const times = (count: number, code: string): readonly Failure[] =>
  Array.from({ length: count }, () => ({ code }))

/** Above the start sequence: the worker's cases. */
async function seedAboveStart() {
  const firstFailures: Seeded[] = []
  for (const [position, code] of AI_REVIEW_ANALYSIS_REOPEN_CODES.entries()) {
    firstFailures.push(await abandoned(firstFailureOf(position), [{ code }]))
  }
  const retries = [
    ...firstFailures,
    await abandoned(CASE.secondAttempt, times(2, 'provider_unavailable')),
    await abandoned(
      CASE.thirdAttempt,
      times(AI_REVIEW_ANALYSIS_MAX_REOPENS, 'provider_unavailable'),
    ),
    await abandoned(
      CASE.spent,
      times(AI_REVIEW_ANALYSIS_MAX_REOPENS + 1, 'provider_unavailable'),
    ),
    // Every reopen of the first revision spent; the guest's edit starts a fresh budget.
    await abandoned(CASE.editedAfterSpent, [
      ...times(AI_REVIEW_ANALYSIS_MAX_REOPENS + 1, 'provider_unavailable'),
      { code: 'provider_unavailable', sourceRevision: 2 },
    ]),
    await abandoned(CASE.refusedAfterRecoverable, [
      { code: 'provider_unavailable' },
      { code: 'redaction_blocked' },
    ]),
    await abandoned(CASE.refused, [{ code: 'redaction_blocked' }]),
  ]
  // Recoverable, but a backlog entry for an older identity of the review waits first.
  const delayed = await abandoned(
    CASE.delayedByBacklog,
    times(2, 'provider_rate_limited'),
  )
  await queue(
    CASE.delayedByBacklog,
    { sourceRevision: 1, analysisSequence: delayed.analysisSequence - 1 },
    'deferred_live',
  )

  const pending = await seedReview(CASE.pending, { analysisSequence: ++lastSequence })
  await operation(CASE.pending, {
    analysisSequence: pending.analysisSequence,
    state: 'pending',
  })
  // Settled while its operation is still executing: the reaper will close it.
  const executing = await seedReview(CASE.executing, { analysisSequence: ++lastSequence })
  await operation(CASE.executing, {
    analysisSequence: executing.analysisSequence,
    state: 'executing',
  })
  await settle(CASE.executing, executing.analysisSequence)
  const unsettled = await seedReview(CASE.unsettled, { analysisSequence: ++lastSequence })

  const analysed = await seedReview(CASE.analysed, { analysisSequence: ++lastSequence })
  await readyAnalysis(CASE.analysed, analysed)
  await settle(CASE.analysed, analysed.analysisSequence)

  return {
    /** Settled without a result after a give-up: the worker's own cases. */
    retries: [...retries, delayed],
    cases: [...retries, delayed, pending, executing, unsettled, analysed],
  }
}

/** What the worker's rule decides for each review above the start sequence. */
export const ABOVE_START: Readonly<Record<number, ReviewAnalysisRetryDecision>> = {
  ...Object.fromEntries(
    AI_REVIEW_ANALYSIS_REOPEN_CODES.map(
      (_, position): [number, ReviewAnalysisRetryDecision] => [
        firstFailureOf(position),
        'owed',
      ],
    ),
  ),
  [CASE.secondAttempt]: 'owed',
  [CASE.thirdAttempt]: 'owed',
  [CASE.spent]: 'final',
  [CASE.editedAfterSpent]: 'owed',
  [CASE.refusedAfterRecoverable]: 'final',
  [CASE.refused]: 'final',
  [CASE.delayedByBacklog]: 'owed',
  [CASE.pending]: 'owed',
  [CASE.executing]: 'owed',
  [CASE.unsettled]: 'owed',
  [CASE.analysed]: 'resulted',
}

/** At or below the start sequence: the first replay's cases. */
async function seedAtOrBelowStart(): Promise<readonly Seeded[]> {
  const analysable = await seedReview(CASE.analysableAtStart, { analysisSequence: 3 })
  const withoutText = await seedReview(CASE.withoutText, {
    analysisSequence: 4,
    text: 'missing',
  })
  const expired = await seedReview(CASE.expired, { analysisSequence: 5, text: 'expired' })
  // A give-up under an earlier grant promises nothing to this one.
  const earlierGrantFailure = await seedReview(CASE.earlierGrantFailure, {
    analysisSequence: 6,
  })
  await operation(CASE.earlierGrantFailure, {
    analysisSequence: 6,
    state: 'failed',
    failureCode: 'quota_exhausted',
  })
  await settle(CASE.earlierGrantFailure, 6)
  const queued = await seedReview(CASE.queuedAtStart, { analysisSequence: 7 })
  await queue(
    CASE.queuedAtStart,
    { sourceRevision: 1, analysisSequence: 7 },
    'historical_onboarding',
  )
  const unnumbered = await seedReview(CASE.unnumberedAtStart, { analysisSequence: 0 })
  return [analysable, withoutText, expired, earlierGrantFailure, queued, unnumbered]
}

/**
 * Reviews at revision 2, settled at their sequence, where revision 1 left an operation
 * or a result at that same sequence. Every new revision takes a fresh sequence, so this
 * never happens when the data is sound; nothing in the schema forbids it.
 */
async function seedOtherRevisionRows(): Promise<readonly Seeded[]> {
  const atRevisionTwo = async (index: number) => {
    const seeded = await seedReview(index, {
      analysisSequence: ++lastSequence,
      sourceRevision: 2,
    })
    await settle(index, seeded.analysisSequence)
    return seeded
  }
  const otherRevision = (seeded: Seeded): Identity => ({
    sourceRevision: 1,
    analysisSequence: seeded.analysisSequence,
  })

  const gaveUp = await atRevisionTwo(CASE.otherRevisionGaveUp)
  await operation(CASE.otherRevisionGaveUp, {
    ...otherRevision(gaveUp),
    state: 'failed',
    failureCode: 'provider_unavailable',
  })
  const open = await atRevisionTwo(CASE.otherRevisionOpen)
  await operation(CASE.otherRevisionOpen, { ...otherRevision(open), state: 'executing' })
  const resulted = await atRevisionTwo(CASE.otherRevisionResult)
  // The analysis names its material revision, which revision 1 needs for it.
  await db.insert(materialReviewRevisions).values({
    reviewId: reviewIdOf(CASE.otherRevisionResult),
    revision: 1,
    organizationId: ORGANIZATION_ID,
    propertyId: PROPERTY_ID,
    sourceEpoch: 0,
    normalizationVersion: 'legacy-unverified-v0',
    rating: 4,
    normalizedText: 'Synthetic review content',
  })
  await readyAnalysis(CASE.otherRevisionResult, otherRevision(resulted))
  // Its own operation is still executing, beside revision 1's give-up.
  const ownOpen = await atRevisionTwo(CASE.ownOpenBesideOtherRevision)
  await operation(CASE.ownOpenBesideOtherRevision, {
    ...otherRevision(ownOpen),
    state: 'failed',
    failureCode: 'provider_unavailable',
  })
  await operation(CASE.ownOpenBesideOtherRevision, {
    sourceRevision: 2,
    analysisSequence: ownOpen.analysisSequence,
    state: 'executing',
  })
  return [gaveUp, open, resulted, ownOpen]
}

/** The Property, enabled for Review Analysis from START, with every case seeded. */
export async function seedDecisionProperty() {
  await clearDecisionScope()
  lastSequence = START
  await seedAnalysisProperty(db, {
    organizationId: ORGANIZATION_ID,
    propertyId: PROPERTY_ID,
    name: 'AI reopen decision test',
    slug: 'ai-reopen-decision-74100000',
    timezone: 'America/New_York',
    countryCode: 'US',
    sourceEpoch: 0,
    headSequence: 100,
    now: NOW,
  })
  await seedEnabledReviewAnalysis(db, {
    organizationId: ORGANIZATION_ID,
    propertyId: PROPERTY_ID,
    authorizationLineageId: LINEAGE_ID,
    analysisStartSequence: START,
    authorizedSourceEpoch: 0,
    occurredAt: NOW,
    actorUserId: 'ai-reopen-decision-test-actor',
    reasonCode: 'merchant_enabled',
    idempotencyKey: `ai-reopen-decision-enable-${PROPERTY_ID}`,
    requestHash: 'c'.repeat(64),
  })
  const above = await seedAboveStart()
  const below = await seedAtOrBelowStart()
  const otherRevision = await seedOtherRevisionRows()
  return { above, below, otherRevision }
}

export type DecisionProperty = Awaited<ReturnType<typeof seedDecisionProperty>>

export function candidateOf(seeded: Seeded): ReviewAnalysisRetryCandidate {
  return {
    reviewId: reviewIdOf(seeded.index),
    sourceRevision: seeded.sourceRevision,
    analysisSequence: seeded.analysisSequence,
  }
}

/** The Property's one enrollment, in a state its CHECKs admit. */
export function enrollmentRow(
  state: EnrollmentState,
): typeof aiReviewAnalysisEnrollments.$inferInsert {
  const awaiting = state === 'awaiting_assisted_approval'
  const terminal =
    state === 'caught_up'
      ? {
          caughtUpEligibleRevisionCount: 3,
          caughtUpAnalysisSequence: START,
          caughtUpRevisionSetDigest: 'f'.repeat(64),
          caughtUpAt: NOW,
          terminalReason: 'eligible_revision_set_caught_up',
          terminalAt: NOW,
        }
      : state === 'stalled' || state === 'superseded'
        ? { terminalReason: `replay_${state}`, terminalAt: NOW }
        : {}
  return {
    id: uuid(6, 1),
    organizationId: ORGANIZATION_ID,
    propertyId: PROPERTY_ID,
    authorizationLineageId: LINEAGE_ID,
    authorizationStateVersion: 1,
    sourceEpoch: 0,
    reviewAnalysisEpoch: 1,
    analysisStartSequence: START,
    providerDeploymentProfileVersion: 'private-beta-global-v2',
    triggerEventEnvelopeId: uuid(7, 1),
    state,
    snapshotRevisionCount: awaiting ? 10_001 : 3,
    snapshotRevisionSetDigest: 'f'.repeat(64),
    snapshotCapturedAt: NOW,
    assistedApprovalRequired: awaiting,
    ...terminal,
    createdAt: NOW,
    updatedAt: NOW,
  }
}
