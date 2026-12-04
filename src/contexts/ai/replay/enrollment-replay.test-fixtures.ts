// The Property every history replay suite starts from: enabled for Review
// Analysis, three unanalysed text reviews, and a queued enrollment.

import { randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { getDb } from '#/shared/db'
import {
  materialReviewRevisions,
  merchantAiConsentEvidence,
  merchantAiEnablement,
  outboxEvents,
  properties,
  reviewAiAnalysisHeads,
} from '#/shared/db/schema'
import { organizationId, propertyId } from '#/shared/domain/ids'
import {
  MERCHANT_AI_NOTICE_DIGEST,
  MERCHANT_AI_NOTICE_VERSION,
} from '#/shared/merchant-ai-notice-contract'
import { deleteTestOrganizations } from '#/shared/testing/integration-helpers'
import { seedReviewContent } from '../analysis/review-content.test-fixtures'
import { createReviewAnalysisEnrollmentAdapter } from './enrollment-store.server'

export const NOW = new Date('2026-09-29T17:37:00.000Z')
export const ORG = organizationId('ai-enrollment-lock-order-org')
export const PROPERTY = propertyId('75000000-0000-4000-8000-000000000001')
const LINEAGE = '75000000-0000-4000-8000-000000000002'
export const REVIEWS = [
  '75000000-0000-4000-8000-000000000011',
  '75000000-0000-4000-8000-000000000012',
  '75000000-0000-4000-8000-000000000013',
] as const
export const FENCE = {
  authorizationLineageId: LINEAGE,
  authorizationStateVersion: 1,
  sourceEpoch: 0,
  reviewAnalysisEpoch: 1,
  analysisStartSequence: 0,
} as const

export async function clear(): Promise<void> {
  const db = getDb()
  await db.execute(sql`
    DELETE FROM event_consumer_receipts
    WHERE event_id IN (SELECT id FROM outbox_events WHERE organization_id = ${ORG})
  `)
  await db.delete(outboxEvents).where(eq(outboxEvents.organizationId, ORG))
  await db.delete(properties).where(eq(properties.id, PROPERTY))
  await deleteTestOrganizations(db, [ORG])
}

function authorization() {
  return {
    organizationId: ORG,
    propertyId: PROPERTY,
    authorizationLineageId: LINEAGE,
    state: 'enabled',
    capabilities: ['review_analysis'],
    capabilityRuntimeProfileVersions: { review_analysis: 'review-analysis-runtime-v1' },
    reviewAnalysisEpoch: 1,
    replyDraftingEpoch: 1,
    propertyTrendsEpoch: 1,
    authorizedSourceEpoch: 0,
    analysisStartSequence: 0,
    noticeVersion: MERCHANT_AI_NOTICE_VERSION,
    noticeDigest: MERCHANT_AI_NOTICE_DIGEST,
    sourcePolicyId: 'google-business-profile-source-policy-v1',
    routingPolicyVersion: 1,
    processingRegion: 'global',
    providerDeploymentProfileVersion: 'private-beta-global-v2',
    redactionProfileFamily: 'gbp-review-global-v1',
  }
}

/** An enabled Property with three unanalysed text reviews and a queued enrollment. */
export async function seedQueuedEnrollment(): Promise<string> {
  const db = getDb()
  await db.execute(sql`
    INSERT INTO organization (id, name, slug, "createdAt")
    VALUES (${ORG}, 'AI enrollment lock order', ${ORG}, ${NOW})
  `)
  await db.insert(properties).values({
    id: PROPERTY,
    organizationId: ORG,
    name: 'AI enrollment lock order',
    slug: 'ai-enrollment-lock-order',
    timezone: 'Europe/Sofia',
    countryCode: 'BG',
    profileVersion: 1,
    sourceEpoch: 0,
  })
  await db.insert(reviewAiAnalysisHeads).values({
    organizationId: ORG,
    propertyId: PROPERTY,
    sourceEpoch: 0,
    headSequence: 0,
    createdAt: NOW,
    updatedAt: NOW,
  })
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('repkey.merchant_ai_transition', '1', true)`)
    await tx.insert(merchantAiConsentEvidence).values({
      ...authorization(),
      stateVersion: 1,
      transitionKind: 'enable',
      actorUserId: 'ai-enrollment-lock-order-actor',
      reasonCode: 'merchant_enabled',
      idempotencyKey: 'ai-enrollment-lock-order-enable',
      requestHash: 'c'.repeat(64),
      occurredAt: NOW,
    })
    await tx.insert(merchantAiEnablement).values({
      ...authorization(),
      stateVersion: 1,
      updatedBy: 'ai-enrollment-lock-order-actor',
      updatedAt: NOW,
    })
  })
  for (const id of REVIEWS) {
    await seedReviewContent({
      id,
      organizationId: ORG,
      propertyId: PROPERTY,
      platform: 'google',
      externalId: `ai-enrollment-lock-order-${id}`,
      reviewerName: 'Synthetic reviewer',
      rating: 4,
      text: 'Synthetic review content',
      languageCode: 'en',
      reviewedAt: NOW,
      contentExpiresAt: new Date('2027-09-29T00:00:00.000Z'),
      sourceEpoch: 0,
      sourceRevision: 1,
      analysisSequence: 0,
      aiSourceByteLength: 24,
      aiSourceDigest: 'a'.repeat(64),
    })
    await db.insert(materialReviewRevisions).values({
      reviewId: id,
      revision: 1,
      organizationId: ORG,
      propertyId: PROPERTY,
      sourceEpoch: 0,
      normalizationVersion: 'legacy-unverified-v0',
      rating: 4,
      normalizedText: 'Synthetic review content',
    })
  }
  const triggerEventId = randomUUID()
  await db.insert(outboxEvents).values({
    id: triggerEventId,
    eventType: 'identity.merchant_ai.changed',
    eventVersion: 1,
    payload: { state: 'enabled' },
    organizationId: ORG,
    propertyId: PROPERTY,
    sourceContext: 'identity',
    sourceAggregateId: PROPERTY,
    createdAt: NOW,
  })
  const id = randomUUID()
  const applied = await createReviewAnalysisEnrollmentAdapter(
    db,
    () => id,
  ).applyAuthorizationLifecycle({
    eventEnvelopeId: triggerEventId,
    organizationId: ORG,
    propertyId: PROPERTY,
    authorizationState: 'enabled',
    fence: { ...FENCE, replyDraftingEpoch: 1, propertyTrendsEpoch: 1 },
    correlationId: null,
    occurredAt: NOW,
  })
  expect(applied).toEqual({
    status: 'applied',
    enrollment: { status: 'queued', enrollmentId: id },
  })
  return id
}

/**
 * More eligible reviews for the Property, published at `reviewedAt(index)`
 * (all at NOW by default). Returns their ids in that order.
 */
export async function seedReviews(
  count: number,
  reviewedAt: (index: number) => Date = () => NOW,
): Promise<string[]> {
  const ids = Array.from({ length: count }, () => randomUUID())
  for (let offset = 0; offset < count; offset += 1_000) {
    await seedReviewContent(
      ids.slice(offset, offset + 1_000).map((id, index) => ({
        id,
        organizationId: ORG,
        propertyId: PROPERTY,
        platform: 'google' as const,
        externalId: id,
        reviewerName: 'Synthetic reviewer',
        rating: 4,
        text: 'Synthetic review content',
        languageCode: 'en',
        reviewedAt: reviewedAt(offset + index),
        contentExpiresAt: new Date('2027-09-29T00:00:00.000Z'),
        sourceEpoch: 0,
        sourceRevision: 1,
        analysisSequence: 0,
        aiSourceByteLength: 24,
        aiSourceDigest: 'a'.repeat(64),
      })),
    )
  }
  return ids
}
