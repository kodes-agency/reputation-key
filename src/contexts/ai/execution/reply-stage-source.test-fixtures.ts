import { eq } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { aiPropertyProcessingProfiles, aiExecutionControlHeads } from '#/shared/db/schema'
import { installAiOperationFixture } from '#/shared/db/testing/ai-operation-fixture'
import type { OrganizationId, PropertyId, UserId, ReviewId } from '#/shared/domain/ids'
import { REPLY_DRAFTING_V3 } from '#/shared/domain/reply-drafting-v3'
import { encodeCanonicalAiReviewSource } from '#/shared/ai-review-source/ai-review-source-contract'
import { stageRequest } from '#/shared/ai-gateway/reply-stage.test-fixtures'
import { aiReviewSourceProvenance } from '../application/ai-workflow-support'

/** One review, its current control heads, and a consistent source for staged claims. */
export async function seedStageReview(
  db: Database,
  scope: {
    org: OrganizationId
    property: PropertyId
    actor: UserId
    review: ReviewId
    start: number
    sourceLifetimeMillis: number
    baseReplyStateRevision: number
    sample?: { text?: string; rating?: number; languageCode?: string }
  },
) {
  const {
    org,
    property,
    actor,
    review,
    start,
    sourceLifetimeMillis,
    baseReplyStateRevision,
    sample,
  } = scope
  const fixture = await installAiOperationFixture({
    db,
    organizationId: org,
    propertyId: property,
    actorUserId: actor,
    now: new Date(start),
  })
  await db
    .update(aiPropertyProcessingProfiles)
    .set({ providerDeploymentProfileVersion: REPLY_DRAFTING_V3.deployment })
    .where(eq(aiPropertyProcessingProfiles.propertyId, property))
  const heads = await db.select().from(aiExecutionControlHeads)
  const head = (key: string) => heads.find((h) => h.scopeKey === key)!
  const stopFence = {
    globalControlId: head('global').controlId,
    globalGeneration: head('global').generation,
    providerControlId: head('provider:private-beta-global-v2').controlId,
    providerGeneration: head('provider:private-beta-global-v2').generation,
    capabilityControlId: head('capability:reply_drafting').controlId,
    capabilityGeneration: head('capability:reply_drafting').generation,
  }
  const base = stageRequest('classify', sample?.text, sample?.languageCode)
  const source = {
    ...base.source,
    rating: sample?.rating ?? base.source.rating,
    reviewedAtEpochMillis: start,
  }
  const provenance = aiReviewSourceProvenance(
    encodeCanonicalAiReviewSource({
      text: source.text,
      rating: source.rating,
      languageCode: source.languageCode,
      reviewedAtEpochMillis: start,
    }).bytes,
  )
  const expires = start + sourceLifetimeMillis
  await fixture.seedReview({
    id: review,
    sourceDigest: provenance.digest,
    sourceByteCount: provenance.byteCount,
    contentExpiresAt: new Date(expires),
  })
  const identity = {
    subjectKind: 'property',
    command: 'reply',
    capability: 'reply_drafting',
    organizationId: org,
    propertyId: property,
    actorId: actor,
    systemPrincipal: null,
    reviewId: review,
    sourceEpoch: 1,
    sourceRevision: 1,
    reviewedAtEpochMillis: start,
    baseReplyStateRevision,
    tone: 'professional',
  } as const
  const { provider } = base
  const providerLineage = {
    providerId: provider.id,
    model: provider.model,
    requestProfileVersion: provider.requestProfileVersion,
    requestProfileDigest: provider.requestProfileDigest,
  }
  return { fixture, identity, providerLineage, source, expires, provenance, stopFence }
}
