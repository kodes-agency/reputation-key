// Integration-test support: a Property with Review Analysis enabled and reviews that carry a
// v3 analysis, written through the real output and aggregate stores so the rows are the ones
// production writes. Every value is invented: ids, counters and topics, no guest's words.
//
// A test builds a seed for its own Organization and Property, calls `setUp()` once, adds
// reviews, and `seal()`s the head so the analysis reads as complete. `tearDown()` removes
// the rows and puts the shared execution controls back as it found them.
//
// An end-to-end stack already has an Organization with people in it, and a Property is
// made for the spec the way every other spec makes one. For that, `{ adopt: true }` adds
// the AI rows to the Organization and Property the caller made and leaves both alone: the
// seed neither creates nor deletes them, and `tearDown()` removes only what it wrote. The
// stack's web and worker also serve Review's own reads. Every seed writes provider values
// and their retention clock to `review_source_contents`; the stable Review holds identity,
// revision controls and first-fetch history.
import { randomUUID } from 'node:crypto'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import {
  aiExecutionControlHeads,
  aiOperations,
  aiPropertyAggregateContributions,
  aiPropertyAggregateHeads,
  aiPropertyAggregateSettlements,
  aiPropertyIssueGroups,
  aiPropertyProcessingProfiles,
  aiReviewAnalyses,
  materialReviewRevisions,
  merchantAiConsentEvidence,
  merchantAiEnablement,
  properties,
  reviews,
  reviewAiAnalysisHeads,
  reviewSourceContents,
} from '#/shared/db/schema'
import { AI_PROVIDER_DEPLOYMENT_PROFILE } from '#/shared/ai-operation/ai-operation-profiles'
import { organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import { transitionControl } from '#/shared/db/testing/ai-execution-control-fixture'
import { deleteTestOrganizationsWithExecutor } from '#/shared/db/testing/test-organization-cleanup'
import {
  MERCHANT_AI_NOTICE_DIGEST,
  MERCHANT_AI_NOTICE_VERSION,
} from '#/shared/merchant-ai-notice-contract'
import { REVIEW_ANALYSIS_NORMALIZATION_DIGEST } from '#/shared/analysis/normalizer'
import type {
  ReviewAttentionLevelV2,
  ReviewSentimentV3,
  ReviewUrgentReasonV3,
} from '#/shared/analysis/review-analysis-v3'
import type { AiOperationId, ReviewAnalysisMentionV3 } from '../domain/types'
import { createAiOutputStoreAdapter } from './ai-output-store.adapter.server'
import { createAiPropertyAggregateStoreAdapter } from './ai-property-aggregate-store.adapter.server'

const NOW = new Date('2026-10-20T10:00:00.000Z')
const COMPLETED_AT = new Date('2026-10-20T10:05:00.000Z')
const CONTENT_EXPIRES_AT = new Date('2030-01-01T00:00:00.000Z')
const ANALYSIS_EXPIRES_AT = new Date('2030-01-01T00:00:00.000Z')
const SOURCE_EPOCH = 0
const SOURCE_REVISION = 1
const REVIEW_ANALYSIS_EPOCH = 1
const PROPERTY_PROFILE_VERSION = 1
const DIGEST = 'a'.repeat(64)
/** The location of a seeded review's content row when the caller adopts none. */
const SEED_LOCATION = 'ai-v3-seed-location'
const SOURCE_BYTE_COUNT = 24
const DEFAULT_REVIEW_TEXT = 'Synthetic review'
/** How long a seeded operation still at work stays current: longer than any spec runs. */
const PENDING_OPERATION_LIFETIME_MS = 6 * 60 * 60 * 1000
const ACTOR_USER_ID = 'ai-v3-seed-actor'
const TIMEZONE = 'America/New_York'

const CONTROL_SCOPE_KEYS = [
  'global',
  `provider:${AI_PROVIDER_DEPLOYMENT_PROFILE.profileVersion}`,
  'capability:review_analysis',
] as const

export type SeededIds = Readonly<{
  organizationId: string
  propertyId: string
  /** A prefix of a UUID's first group: ids made for reviews and operations start with it. */
  idPrefix: string
}>

/** One review to seed, with the analysis the store holds for it. */
export type SeededReview = Readonly<{
  /** 1-based; also the review's analysis sequence at the Property unless `sequence` says. */
  index: number
  /** A later analysis of the same review: its sequence at the Property, above every earlier one. */
  sequence?: number
  rating: 1 | 2 | 3 | 4 | 5
  /** The instant the review was left; its Property-local day follows the Property's timezone. */
  reviewedAt: Date
  sentiment?: ReviewSentimentV3
  attention?: ReviewAttentionLevelV2
  urgentReason?: ReviewUrgentReasonV3 | null
  mentions?: readonly ReviewAnalysisMentionV3[]
  /**
   * The words the review holds; 'Synthetic review' unless a test needs to find them (or
   * prove they never reach a page). Invented, never a guest's.
   */
  text?: string
  /** The review's material revision the analysis reads; 1 unless the guest edited it. */
  sourceRevision?: number
}>

/** A review the guest left with stars and no words: no comment, so nothing to analyse. */
export type SeededRatingOnlyReview = Readonly<{
  index: number
  rating: 1 | 2 | 3 | 4 | 5
  reviewedAt: Date
}>

/** A guest's edit of a seeded review: new words under a new revision, analysed afresh. */
export type SeededEdit = SeededReview &
  Readonly<{ sequence: number; sourceRevision: number; text: string }>

export function seededReviewId(ids: SeededIds, index: number): string {
  return `${ids.idPrefix}-0000-4000-8000-${String(index).padStart(12, '0')}`
}

function seededOperationId(ids: SeededIds, sequence: number): AiOperationId {
  return `${ids.idPrefix}-0001-4000-8000-${String(sequence).padStart(12, '0')}` as AiOperationId
}

function sequenceOf(review: SeededReview): number {
  return review.sequence ?? review.index
}

function revisionOf(review: Pick<SeededReview, 'sourceRevision'>): number {
  return review.sourceRevision ?? SOURCE_REVISION
}

function lineageId(ids: SeededIds): string {
  return `${ids.idPrefix}-0002-4000-8000-000000000001`
}

/** A mention, filled in with the usual defaults. */
export function mentionOf(
  fields: Pick<ReviewAnalysisMentionV3, 'topic' | 'polarity'> &
    Partial<ReviewAnalysisMentionV3>,
): ReviewAnalysisMentionV3 {
  return {
    strength: 'clear',
    thing: null,
    issue: null,
    sentences: [1],
    namesPerson: null,
    ...fields,
  }
}

export type SeedOptions = Readonly<{
  /** The Organization and the Property exist already and are the caller's to remove. */
  adopt?: boolean
  /**
   * The Google location resource the seeded reviews carry, which a stack's Review reads
   * need in the row. Required with `adopt`. The caller supplies it, from the generated
   * provider fixtures, because this file is not a place for a provider identifier.
   */
  externalLocationId?: string
}>

export function createV3Seed(db: Database, ids: SeededIds, options: SeedOptions = {}) {
  const adopt = options.adopt === true
  // Set only when adopting: the location the stack's reviews carry.
  const adoptedLocation = adopt ? options.externalLocationId : undefined
  if (adopt && adoptedLocation === undefined) {
    throw new Error('An adopting v3 seed needs the externalLocationId its reviews carry')
  }
  const outputs = createAiOutputStoreAdapter(db, {
    isCurrentAiReplyBrandProfile: async () => true,
  })
  const aggregates = createAiPropertyAggregateStoreAdapter(db)
  let initialControls: ReadonlyArray<{
    scopeKey: string
    executionState: 'enabled' | 'killed'
    admissionState: 'accepting' | 'draining'
  }> = []
  let lastIndex = 0

  const controlOptions = { actorUserId: ACTOR_USER_ID, ticketPrefix: 'ai-v3-seed' }

  async function clear(): Promise<void> {
    if (adopt) return
    await db
      .delete(properties)
      .where(
        and(
          eq(properties.organizationId, ids.organizationId),
          eq(properties.id, ids.propertyId),
        ),
      )
    await deleteTestOrganizationsWithExecutor(db, [ids.organizationId])
  }

  async function seedAuthorization(): Promise<void> {
    const authorization = {
      capabilities: ['review_analysis'],
      capabilityRuntimeProfileVersions: { review_analysis: 'review-analysis-runtime-v2' },
      reviewAnalysisEpoch: REVIEW_ANALYSIS_EPOCH,
      replyDraftingEpoch: 1,
      propertyTrendsEpoch: 1,
      authorizedSourceEpoch: SOURCE_EPOCH,
      analysisStartSequence: 0,
      noticeVersion: MERCHANT_AI_NOTICE_VERSION,
      noticeDigest: MERCHANT_AI_NOTICE_DIGEST,
      sourcePolicyId: 'google-business-profile-source-policy-v1',
      routingPolicyVersion: 1,
      processingRegion: 'global',
      providerDeploymentProfileVersion: AI_PROVIDER_DEPLOYMENT_PROFILE.profileVersion,
      redactionProfileFamily: 'gbp-review-global-v1',
    } as const
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('repkey.merchant_ai_transition', '1', true)`)
      await tx.insert(merchantAiConsentEvidence).values({
        organizationId: ids.organizationId,
        propertyId: ids.propertyId,
        authorizationLineageId: lineageId(ids),
        stateVersion: 1,
        transitionKind: 'enable',
        state: 'enabled',
        ...authorization,
        capabilities: ['review_analysis'],
        actorUserId: ACTOR_USER_ID,
        reasonCode: 'merchant_enabled',
        idempotencyKey: `ai-v3-seed-enable-${ids.idPrefix}`,
        requestHash: 'c'.repeat(64),
        occurredAt: NOW,
      })
      await tx.insert(merchantAiEnablement).values({
        propertyId: ids.propertyId,
        organizationId: ids.organizationId,
        authorizationLineageId: lineageId(ids),
        state: 'enabled',
        stateVersion: 1,
        ...authorization,
        capabilities: ['review_analysis'],
        updatedBy: ACTOR_USER_ID,
        updatedAt: NOW,
      })
    })
  }

  /**
   * The operation that analyses one review. `pending` leaves it at work now, current for
   * hours, the way an import leaves the reviews it has not reached yet.
   */
  async function insertOperation(
    review: Pick<SeededReview, 'index' | 'sequence' | 'sourceRevision'>,
    reviewedAt: Date,
    timing: Readonly<{ pending: boolean }> = { pending: false },
  ): Promise<void> {
    const sequence = review.sequence ?? review.index
    const startedAt = timing.pending ? new Date() : NOW
    const expiresAt = timing.pending
      ? new Date(startedAt.getTime() + PENDING_OPERATION_LIFETIME_MS)
      : new Date('2026-10-21T10:00:00.000Z')
    const heads = await db
      .select({
        scopeKey: aiExecutionControlHeads.scopeKey,
        controlId: aiExecutionControlHeads.controlId,
        generation: aiExecutionControlHeads.generation,
      })
      .from(aiExecutionControlHeads)
      .where(inArray(aiExecutionControlHeads.scopeKey, [...CONTROL_SCOPE_KEYS]))
    const control = (key: string) => {
      const found = heads.find((head) => head.scopeKey === key)
      if (!found) throw new Error(`AI execution control ${key} is not seeded`)
      return found
    }
    const global = control(CONTROL_SCOPE_KEYS[0])
    const provider = control(CONTROL_SCOPE_KEYS[1])
    const capability = control(CONTROL_SCOPE_KEYS[2])
    const operationId = seededOperationId(ids, sequence)
    await db.insert(aiOperations).values({
      id: operationId,
      idempotencyScope: `analysis:${operationId}`,
      idempotencyKey: operationId,
      requestFingerprint: 'f'.repeat(64),
      sourceDigest: DIGEST,
      sourceByteCount: SOURCE_BYTE_COUNT,
      command: 'analysis',
      capability: 'review_analysis',
      organizationId: ids.organizationId,
      propertyId: ids.propertyId,
      actorUserId: null,
      systemPrincipal: 'review_event_consumer',
      reviewId: seededReviewId(ids, review.index),
      originEventId: randomUUID(),
      subjectHmac: 'd'.repeat(64),
      subjectHmacKeyVersion: 'ai-v3-seed-v1',
      sourceEpoch: SOURCE_EPOCH,
      sourceRevision: revisionOf(review),
      reviewedAtEpochMillis: reviewedAt.getTime(),
      analysisSequence: sequence,
      authorizationLineageId: lineageId(ids),
      noticeVersion: MERCHANT_AI_NOTICE_VERSION,
      noticeDigest: MERCHANT_AI_NOTICE_DIGEST,
      evaluatedLanguage: 'en',
      propertyProfileVersion: PROPERTY_PROFILE_VERSION,
      routingPolicyVersion: 1,
      providerDeploymentProfileVersion: AI_PROVIDER_DEPLOYMENT_PROFILE.profileVersion,
      operationProfileVersion: 'review-analysis-v3',
      capabilityRuntimeProfileVersion: 'review-analysis-runtime-v2',
      sourcePolicyId: 'google-business-profile-source-policy-v1',
      sourceCanonicalizerDigest: 'e'.repeat(64),
      redactionProfileVersion: 'gbp-review-global-v1',
      globalControlId: global.controlId,
      globalControlGeneration: global.generation,
      providerControlId: provider.controlId,
      providerControlGeneration: provider.generation,
      capabilityControlId: capability.controlId,
      capabilityControlGeneration: capability.generation,
      capabilityFences: {
        capability: 'review_analysis',
        reviewAnalysisEpoch: REVIEW_ANALYSIS_EPOCH,
      },
      routeKey: 'review-analysis',
      state: 'executing',
      executionAttempt: 1,
      createdAt: startedAt,
      updatedAt: startedAt,
      expiresAt,
      providerId: 'openai',
      providerModel: 'synthetic-model-2026-10-01',
      providerRequestProfileVersion: 'synthetic-request-profile-v1',
      providerRequestProfileDigest: '1'.repeat(64),
      vocabularyHintSetId: 'generic-service',
      vocabularyHintSetVersion: 'review-vocabulary-hints-v1',
      vocabularyHintSetDigest: '2'.repeat(64),
      normalizationProfileVersion: 'review-analysis-normalization-v1',
      normalizationProfileDigest: REVIEW_ANALYSIS_NORMALIZATION_DIGEST,
    })
  }

  /** What a fetched review holds beyond the words, as a stack's Review reads need it. */
  function fetchedContent(
    review: Pick<SeededReview, 'reviewedAt'>,
    externalLocationId: string,
  ) {
    return {
      externalLocationId,
      sourceCreatedAt: review.reviewedAt,
      sourceUpdatedAt: review.reviewedAt,
      firstFetchedAt: review.reviewedAt,
      lastFetchedAt: review.reviewedAt,
    }
  }

  /**
   * The review, its provider content and its first material revision. `text: null` is a
   * rating without words, which no analysis sequence is ever given.
   */
  async function insertReview(
    review: Pick<SeededReview, 'index' | 'rating' | 'reviewedAt'> &
      Readonly<{ text: string | null; analysisSequence: number }>,
  ): Promise<void> {
    const id = seededReviewId(ids, review.index)
    await db.insert(reviews).values({
      id,
      organizationId: ids.organizationId,
      propertyId: ids.propertyId,
      platform: 'google',
      firstFetchedAt: review.reviewedAt,
      sourceEpoch: SOURCE_EPOCH,
      sourceRevision: SOURCE_REVISION,
      analysisSequence: review.analysisSequence,
    })
    await db.insert(reviewSourceContents).values({
      reviewId: id,
      organizationId: ids.organizationId,
      propertyId: ids.propertyId,
      platform: 'google',
      externalId: `ai-v3-seed-${id}`,
      ...fetchedContent(review, adoptedLocation ?? SEED_LOCATION),
      reviewerName: 'Synthetic reviewer',
      rating: review.rating,
      text: review.text,
      languageCode: 'en',
      reviewedAt: review.reviewedAt,
      contentExpiresAt: CONTENT_EXPIRES_AT,
      sourceEpoch: SOURCE_EPOCH,
      sourceRevision: SOURCE_REVISION,
      aiSourceByteLength: SOURCE_BYTE_COUNT,
      aiSourceDigest: DIGEST,
    })
    await db.insert(materialReviewRevisions).values({
      reviewId: id,
      revision: SOURCE_REVISION,
      organizationId: ids.organizationId,
      propertyId: ids.propertyId,
      sourceEpoch: SOURCE_EPOCH,
      normalizationVersion: 'legacy-unverified-v0',
      rating: review.rating,
      normalizedText: review.text,
    })
  }

  /** A review with words, numbered for analysis. */
  async function insertCommentedReview(review: SeededReview): Promise<void> {
    await insertReview({
      ...review,
      text: review.text ?? DEFAULT_REVIEW_TEXT,
      analysisSequence: sequenceOf(review),
    })
  }

  /**
   * What a guest's edit leaves: the stable review at its new revision and sequence, the
   * new words in its content row and a new material revision beside the first.
   */
  async function recordEdit(edit: SeededEdit): Promise<void> {
    const id = seededReviewId(ids, edit.index)
    const editedAt = new Date()
    await db
      .update(reviews)
      .set({ sourceRevision: edit.sourceRevision, analysisSequence: edit.sequence })
      .where(and(eq(reviews.organizationId, ids.organizationId), eq(reviews.id, id)))
    await db.insert(materialReviewRevisions).values({
      reviewId: id,
      revision: edit.sourceRevision,
      organizationId: ids.organizationId,
      propertyId: ids.propertyId,
      sourceEpoch: SOURCE_EPOCH,
      normalizationVersion: 'legacy-unverified-v0',
      rating: edit.rating,
      normalizedText: edit.text,
    })
    await db
      .update(reviewSourceContents)
      .set({
        text: edit.text,
        rating: edit.rating,
        sourceRevision: edit.sourceRevision,
        sourceUpdatedAt: editedAt,
        lastFetchedAt: editedAt,
      })
      .where(
        and(
          eq(reviewSourceContents.organizationId, ids.organizationId),
          eq(reviewSourceContents.reviewId, id),
        ),
      )
  }

  async function storeAnalysis(
    review: SeededReview,
    completedAt = COMPLETED_AT,
  ): Promise<void> {
    const sequence = sequenceOf(review)
    const write = {
      operationId: seededOperationId(ids, sequence),
      providerCompletion: {
        expectedAttempt: 1,
        modelSnapshot: 'synthetic-model-2026-10-01',
        inputTokens: 300,
        outputTokens: 80,
        completedAtEpochMillis: completedAt.getTime(),
      },
      organizationId: organizationId(ids.organizationId),
      propertyId: propertyId(ids.propertyId),
      reviewId: reviewId(seededReviewId(ids, review.index)),
      sourceEpoch: SOURCE_EPOCH,
      sourceRevision: revisionOf(review),
      analysisSequence: sequence,
      authorizationLineageId: lineageId(ids),
      reviewAnalysisEpoch: REVIEW_ANALYSIS_EPOCH,
      propertyProfileVersion: PROPERTY_PROFILE_VERSION,
      analysisProfileVersion: 'review-analysis-v3',
      generatedAtEpochMillis: completedAt.getTime(),
      expiresAtEpochMillis: ANALYSIS_EXPIRES_AT.getTime(),
    }
    const stored = await outputs.storeAnalysisV3({
      ...write,
      derivative: {
        sentiment: review.sentiment ?? 'neutral',
        attention: review.attention ?? 'low',
        urgentReason: review.urgentReason ?? null,
        mentions: review.mentions ?? [],
        normalization: { flags: [], droppedMentionCount: 0 },
      },
    })
    if (!stored)
      throw new Error(`The seed could not store the analysis of review ${review.index}`)
    const applied = await aggregates.applyReviewAnalysis({
      organizationId: organizationId(ids.organizationId),
      propertyId: propertyId(ids.propertyId),
      reviewId: reviewId(seededReviewId(ids, review.index)),
      sourceEpoch: SOURCE_EPOCH,
      sourceRevision: revisionOf(review),
      analysisSequence: sequence,
      reviewAnalysisEpoch: REVIEW_ANALYSIS_EPOCH,
      propertyProfileVersion: PROPERTY_PROFILE_VERSION,
    })
    if (applied.status !== 'applied') {
      throw new Error(`The seed could not file review ${review.index}: ${applied.status}`)
    }
  }

  /** Lets the Property's analysis read as complete: its head is where the last review is. */
  async function seal(headSequence = lastIndex): Promise<void> {
    await db
      .update(reviewAiAnalysisHeads)
      .set({ headSequence })
      .where(
        and(
          eq(reviewAiAnalysisHeads.organizationId, ids.organizationId),
          eq(reviewAiAnalysisHeads.propertyId, ids.propertyId),
        ),
      )
  }

  return {
    ids,
    outputs,
    aggregates,
    scope: {
      organizationId: organizationId(ids.organizationId),
      propertyId: propertyId(ids.propertyId),
      sourceEpoch: SOURCE_EPOCH,
      reviewAnalysisEpoch: REVIEW_ANALYSIS_EPOCH,
      propertyProfileVersion: PROPERTY_PROFILE_VERSION,
    },

    async setUp(): Promise<void> {
      // An Urgent analysis writes an identifier-only fact to the outbox, which admits only
      // registered facts; the app registers them at boot. Idempotent.
      await clear()
      lastIndex = 0
      initialControls = (
        await db
          .select({
            scopeKey: aiExecutionControlHeads.scopeKey,
            executionState: aiExecutionControlHeads.executionState,
            admissionState: aiExecutionControlHeads.admissionState,
          })
          .from(aiExecutionControlHeads)
          .where(inArray(aiExecutionControlHeads.scopeKey, [...CONTROL_SCOPE_KEYS]))
      ).map((head) => ({
        scopeKey: head.scopeKey,
        executionState: head.executionState as 'enabled' | 'killed',
        admissionState: head.admissionState as 'accepting' | 'draining',
      }))
      for (const scopeKey of CONTROL_SCOPE_KEYS) {
        await transitionControl(
          db,
          scopeKey,
          { executionState: 'enabled', admissionState: 'accepting' },
          controlOptions,
        )
      }
      if (!adopt) {
        await db.execute(sql`
          INSERT INTO organization (id, name, slug, "createdAt")
          VALUES (${ids.organizationId}, 'AI v3 seed', ${ids.organizationId}, ${NOW})
        `)
        await db.insert(properties).values({
          id: ids.propertyId,
          organizationId: ids.organizationId,
          name: 'AI v3 seed property',
          slug: `ai-v3-seed-${ids.idPrefix}`,
          timezone: TIMEZONE,
          countryCode: 'US',
          profileVersion: PROPERTY_PROFILE_VERSION,
          sourceEpoch: SOURCE_EPOCH,
        })
      }
      await db.insert(reviewAiAnalysisHeads).values({
        organizationId: ids.organizationId,
        propertyId: ids.propertyId,
        sourceEpoch: SOURCE_EPOCH,
        headSequence: 0,
        createdAt: NOW,
        updatedAt: NOW,
      })
      await seedAuthorization()
      await db.insert(aiPropertyProcessingProfiles).values({
        propertyId: ids.propertyId,
        organizationId: ids.organizationId,
        countryCode: 'US',
        timezone: TIMEZONE,
        processingRegion: 'global',
        routingPolicyVersion: 1,
        providerDeploymentProfileVersion: AI_PROVIDER_DEPLOYMENT_PROFILE.profileVersion,
        sourceEpoch: SOURCE_EPOCH,
        profileVersion: PROPERTY_PROFILE_VERSION,
        lifecycleState: 'active',
        updatedAt: NOW,
      })
    },

    /** Seeds one review and files its analysis. */
    async addReview(review: SeededReview): Promise<void> {
      lastIndex = Math.max(lastIndex, sequenceOf(review))
      await insertCommentedReview(review)
      await insertOperation(review, review.reviewedAt)
      await storeAnalysis(review)
    },

    /**
     * Seeds one review whose analysis is still at work: numbered, with its operation
     * running and no result yet. `seal()` afterwards puts the head past it, so the
     * Property reads as having work outstanding rather than as complete. `settle()` later
     * files the result as the worker would.
     */
    async addPendingReview(review: SeededReview): Promise<void> {
      lastIndex = Math.max(lastIndex, sequenceOf(review))
      await insertCommentedReview(review)
      await insertOperation(review, review.reviewedAt, { pending: true })
    },

    /** Files the result of a review left at work by `addPendingReview()` or `editReview()`. */
    async settle(review: SeededReview): Promise<void> {
      // Pending operations start on the live test clock. Their completion must
      // follow that start even when the static examples use an earlier date.
      await storeAnalysis(review, new Date())
    },

    /**
     * Seeds a rating with no words. It holds no comment, so it is given no analysis
     * sequence and moves no head: it is counted beside the comments, never among them.
     */
    async addRatingOnlyReview(review: SeededRatingOnlyReview): Promise<void> {
      await insertReview({ ...review, text: null, analysisSequence: 0 })
    },

    /**
     * A guest's real edit of a review already seeded: new words under a new revision,
     * which is analysed afresh. Its analysis is left at work, and the head moves past it;
     * `settle(edit)` files the new result. Unlike `reanalyze()`, the words changed.
     */
    async editReview(edit: SeededEdit): Promise<void> {
      lastIndex = Math.max(lastIndex, edit.sequence)
      await recordEdit(edit)
      await insertOperation(edit, edit.reviewedAt, { pending: true })
      await seal()
    },

    /**
     * Seeds one review the analysis settled without a result, as it does for a language it
     * cannot read: its sequence is settled in the ledger and no analysis stands behind it.
     */
    async addExcludedReview(review: SeededReview): Promise<void> {
      lastIndex = Math.max(lastIndex, sequenceOf(review))
      await insertCommentedReview(review)
      const settled = await aggregates.advanceWithoutAnalysis({
        organizationId: organizationId(ids.organizationId),
        propertyId: propertyId(ids.propertyId),
        sourceEpoch: SOURCE_EPOCH,
        reviewId: reviewId(seededReviewId(ids, review.index)),
        analysisSequence: sequenceOf(review),
        reviewAnalysisEpoch: REVIEW_ANALYSIS_EPOCH,
        propertyProfileVersion: PROPERTY_PROFILE_VERSION,
        dispositionCode: 'language_not_supported',
      })
      if (settled.status !== 'applied') {
        throw new Error(
          `The seed could not settle review ${review.index}: ${settled.status}`,
        )
      }
    },

    /**
     * A newer analysis of a review already seeded, under a higher sequence: the review's
     * current analysis from then on, and the older one a superseded answer beside which
     * a correction may still sit.
     */
    async reanalyze(
      review: SeededReview & Readonly<{ sequence: number }>,
    ): Promise<void> {
      lastIndex = Math.max(lastIndex, review.sequence)
      await db
        .update(reviews)
        .set({ analysisSequence: review.sequence })
        .where(
          and(
            eq(reviews.organizationId, ids.organizationId),
            eq(reviews.id, seededReviewId(ids, review.index)),
          ),
        )
      await insertOperation(review, review.reviewedAt)
      await storeAnalysis(review)
      // The Property's head is where its newest analysis is, so coverage stays whole.
      await seal()
    },

    seal,

    /** Removes what the seed wrote and puts the execution controls back. */
    async tearDown(): Promise<void> {
      try {
        await db
          .delete(aiPropertyAggregateContributions)
          .where(
            and(
              eq(aiPropertyAggregateContributions.organizationId, ids.organizationId),
              eq(aiPropertyAggregateContributions.propertyId, ids.propertyId),
            ),
          )
        await db
          .delete(aiReviewAnalyses)
          .where(
            and(
              eq(aiReviewAnalyses.organizationId, ids.organizationId),
              eq(aiReviewAnalyses.propertyId, ids.propertyId),
            ),
          )
        await db
          .delete(aiPropertyAggregateHeads)
          .where(
            and(
              eq(aiPropertyAggregateHeads.organizationId, ids.organizationId),
              eq(aiPropertyAggregateHeads.propertyId, ids.propertyId),
            ),
          )
        await db
          .delete(aiPropertyAggregateSettlements)
          .where(
            and(
              eq(aiPropertyAggregateSettlements.organizationId, ids.organizationId),
              eq(aiPropertyAggregateSettlements.propertyId, ids.propertyId),
            ),
          )
        await db
          .delete(aiPropertyIssueGroups)
          .where(
            and(
              eq(aiPropertyIssueGroups.organizationId, ids.organizationId),
              eq(aiPropertyIssueGroups.propertyId, ids.propertyId),
            ),
          )
        await db
          .delete(reviews)
          .where(
            and(
              eq(reviews.organizationId, ids.organizationId),
              eq(reviews.propertyId, ids.propertyId),
            ),
          )
        await db
          .delete(aiOperations)
          .where(
            and(
              eq(aiOperations.organizationId, ids.organizationId),
              eq(aiOperations.propertyId, ids.propertyId),
            ),
          )
        await clear()
      } finally {
        for (const control of initialControls) {
          await transitionControl(db, control.scopeKey, control, controlOptions)
        }
      }
    },
  }
}
