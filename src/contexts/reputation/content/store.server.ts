import { reviewError } from '../domain/review-errors'
import { and, eq, sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import {
  materialReviewRevisions,
  googleReplyObservations,
  reviews,
  reviewSourceObservations,
} from '#/shared/db/schema/review.schema'
import { reviewSourceContents } from '#/shared/db/schema/review-source-content.schema'
import { unbrand } from '#/shared/domain/ids'
import type { OrganizationId, PropertyId, ReviewId } from '#/shared/domain/ids'
import type { Tx } from '#/shared/outbox/commit'
import {
  purgeAiDraftsForReview,
  purgeExpiredAiDraftsForReview,
} from '#/shared/db/ai/ai-draft-purge'
import type { ReplyScopeEffects } from '#/shared/db/reply-scope-effects'
import type { Review } from '../domain/review-types'

type ReviewSourceContentWriter = Pick<Database, 'insert' | 'select'>

type ReviewSourceContentValues = Omit<
  typeof reviewSourceContents.$inferInsert,
  'createdAt' | 'updatedAt'
>

const sameInstant = (a: Date | null | undefined, b: Date | null | undefined): boolean =>
  (a ?? null) === (b ?? null) || (a != null && b != null && a.getTime() === b.getTime())

// Every column the upsert below sets except updated_at, grouped by how a stored
// value is compared. A column added to the upsert belongs in one of these lists.
const REQUIRED_COLUMNS = [
  'organizationId',
  'propertyId',
  'platform',
  'externalId',
  'externalLocationId',
  'rating',
  'sourceEpoch',
  'sourceRevision',
  'aiSourceByteLength',
  'aiSourceDigest',
] as const
const NULLABLE_COLUMNS = [
  'googleConnectionId',
  'reviewerName',
  'reviewerProfilePhotoUrl',
  'googleReviewUrl',
  'text',
  'translatedText',
  'languageCode',
  'contentHash',
] as const
const INSTANT_COLUMNS = [
  'reviewedAt',
  'sourceCreatedAt',
  'sourceUpdatedAt',
  'firstFetchedAt',
  'lastFetchedAt',
  'contentExpiresAt',
] as const

/** Whether the stored row already holds every value the upsert below sets, so a
 * re-read of unchanged content writes no new row version. */
function contentRowIsCurrent(
  stored: typeof reviewSourceContents.$inferSelect,
  values: ReviewSourceContentValues,
): boolean {
  return (
    REQUIRED_COLUMNS.every((column) => stored[column] === values[column]) &&
    NULLABLE_COLUMNS.every((column) => stored[column] === (values[column] ?? null)) &&
    INSTANT_COLUMNS.every((column) => sameInstant(stored[column], values[column]))
  )
}

/** Write provider content in the caller's observation transaction. */
export async function upsertReviewSourceContent(
  writer: ReviewSourceContentWriter,
  review: Omit<Review, 'createdAt' | 'updatedAt'>,
  continuity: Readonly<{ active: boolean; fetchedAt: Date; observedAt: Date }>,
): Promise<boolean> {
  if (review.lastFetchedAt == null || review.contentExpiresAt == null) {
    // Callers without provider fetch evidence cannot
    // create content or renew its clock.
    return false
  }

  const values = {
    reviewId: unbrand(review.id),
    organizationId: unbrand(review.organizationId),
    propertyId: unbrand(review.propertyId),
    platform: review.platform,
    externalId: review.externalId,
    externalLocationId: review.externalLocationId,
    googleConnectionId:
      review.googleConnectionId == null ? null : unbrand(review.googleConnectionId),
    reviewerName: review.reviewerName,
    reviewerProfilePhotoUrl: review.reviewerProfilePhotoUrl,
    googleReviewUrl: review.googleReviewUrl,
    rating: review.rating,
    text: review.text,
    translatedText: review.translatedText,
    languageCode: review.languageCode,
    reviewedAt: review.reviewedAt,
    sourceCreatedAt: review.sourceCreatedAt,
    sourceUpdatedAt: review.sourceUpdatedAt,
    firstFetchedAt: review.firstFetchedAt,
    lastFetchedAt: review.lastFetchedAt,
    contentExpiresAt: review.contentExpiresAt,
    contentHash: review.contentHash,
    sourceEpoch: review.sourceEpoch,
    sourceRevision: review.sourceRevision,
    aiSourceByteLength: review.aiSourceByteLength,
    aiSourceDigest: review.aiSourceDigest,
  }

  // Compared in code, not with a guard on the statement: a guarded upsert
  // returns no row, and callers treat that as a failed write.
  const [stored] = await writer
    .select()
    .from(reviewSourceContents)
    .where(
      and(
        eq(reviewSourceContents.reviewId, values.reviewId),
        eq(reviewSourceContents.organizationId, values.organizationId),
      ),
    )
    .for('update')
  // An unchanged provider observation can hold the earlier fetch clock.
  // Check continuity against the actual read before taking that shortcut.
  const gap =
    stored?.replyInputVersion != null &&
    (!continuity.active ||
      !(
        stored.contentExpiresAt.getTime() >
        Math.max(continuity.fetchedAt.getTime(), continuity.observedAt.getTime())
      ))
  if (!gap && stored != null && contentRowIsCurrent(stored, values)) return true

  await writer
    .insert(reviewSourceContents)
    .values(values)
    .onConflictDoUpdate({
      target: reviewSourceContents.reviewId,
      set: {
        // Null requests a fresh server UUID. Never copy the insert default on conflict.
        ...(gap ? { replyInputVersion: null } : {}),
        organizationId: values.organizationId,
        propertyId: values.propertyId,
        platform: values.platform,
        externalId: values.externalId,
        externalLocationId: values.externalLocationId,
        googleConnectionId: values.googleConnectionId,
        reviewerName: values.reviewerName,
        reviewerProfilePhotoUrl: values.reviewerProfilePhotoUrl,
        // Rewritten by every fetch, absent included: the link is what the last
        // successful read returned, never one an earlier read left behind.
        googleReviewUrl: values.googleReviewUrl,
        rating: values.rating,
        text: values.text,
        translatedText: values.translatedText,
        languageCode: values.languageCode,
        reviewedAt: values.reviewedAt,
        sourceCreatedAt: values.sourceCreatedAt,
        sourceUpdatedAt: values.sourceUpdatedAt,
        firstFetchedAt: values.firstFetchedAt,
        lastFetchedAt: values.lastFetchedAt,
        contentExpiresAt: values.contentExpiresAt,
        contentHash: values.contentHash,
        sourceEpoch: values.sourceEpoch,
        sourceRevision: values.sourceRevision,
        aiSourceByteLength: values.aiSourceByteLength,
        aiSourceDigest: values.aiSourceDigest,
        updatedAt: sql`transaction_timestamp()`,
      },
    })
  return true
}

/**
 * Atomically turn the Review row into a content-free tombstone
 * and remove its independently erasable provider cache. The caller owns the
 * surrounding lifecycle transaction and event/outbox write.
 *
 * The content clock lives on the content row, so it goes with it.
 */
export async function eraseReviewSourceContent(
  tx: Tx,
  input: Readonly<{
    reviewId: ReviewId
    organizationId: OrganizationId
    propertyId: PropertyId
    sourceEpoch: number
    expectedSourceRevision: number
    state: 'source_expired' | 'provider_deleted'
  }>,
  replyEffects: ReplyScopeEffects,
): Promise<boolean> {
  const rows = await tx
    .update(reviews)
    .set({
      externalId: null,
      externalLocationId: null,
      googleConnectionId: null,
      expiresAt: null,
      sourceContentState: input.state,
      sourceContentErasedAt: sql`transaction_timestamp()`,
      updatedAt: sql`transaction_timestamp()`,
    })
    .where(
      and(
        eq(reviews.id, input.reviewId),
        eq(reviews.organizationId, input.organizationId),
        eq(reviews.propertyId, input.propertyId),
        eq(reviews.sourceEpoch, input.sourceEpoch),
        eq(reviews.sourceRevision, input.expectedSourceRevision),
      ),
    )
    .returning({ id: reviews.id })
  if (!rows[0]) return false
  await purgeAiDraftsForReview(
    tx,
    {
      organizationId: input.organizationId,
      reviewId: input.reviewId,
    },
    replyEffects,
  )

  // Historical identities and comparison controls remain, but provider-owned
  // values are removed from every retained observation/revision across all
  // historical source epochs. The Review update above fences the current epoch
  // first, so a stale old-epoch command cannot erase a newly rebound Review.
  // Manager-owned Replies, Inbox items, and their audit history are separate
  // records and are intentionally outside this lifecycle operation.
  await tx
    .update(reviewSourceObservations)
    .set({
      rating: null,
      originalText: null,
      translatedText: null,
      languageCode: null,
      reviewerName: null,
      reviewerProfilePhotoUrl: null,
      reviewedAt: null,
      sourceCreatedAt: null,
      sourceUpdatedAt: null,
      contentState: input.state,
      contentErasedAt: sql`transaction_timestamp()`,
      updatedAt: sql`transaction_timestamp()`,
    })
    .where(
      and(
        eq(reviewSourceObservations.reviewId, input.reviewId),
        eq(reviewSourceObservations.organizationId, input.organizationId),
        eq(reviewSourceObservations.propertyId, input.propertyId),
        eq(reviewSourceObservations.contentState, 'active'),
      ),
    )

  await tx
    .update(materialReviewRevisions)
    .set({
      rating: null,
      normalizedText: null,
      contentState: input.state,
      contentErasedAt: sql`transaction_timestamp()`,
      updatedAt: sql`transaction_timestamp()`,
    })
    .where(
      and(
        eq(materialReviewRevisions.reviewId, input.reviewId),
        eq(materialReviewRevisions.organizationId, input.organizationId),
        eq(materialReviewRevisions.propertyId, input.propertyId),
        eq(materialReviewRevisions.contentState, 'active'),
      ),
    )

  await tx
    .update(googleReplyObservations)
    .set({
      normalizedText: null,
      normalizedDigest: null,
      contentState: input.state,
      contentErasedAt: sql`transaction_timestamp()`,
      updatedAt: sql`transaction_timestamp()`,
    })
    .where(
      and(
        eq(googleReplyObservations.reviewId, input.reviewId),
        eq(googleReplyObservations.organizationId, input.organizationId),
        eq(googleReplyObservations.propertyId, input.propertyId),
        eq(googleReplyObservations.contentState, 'active'),
      ),
    )

  // Retained provider mirrors are provider-owned source content too. Current
  // code no longer creates them; erase any retained compatibility row during
  // the same lifecycle transaction.
  await replyEffects.deleteGoogleSyncMirrors(tx, {
    organizationId: input.organizationId,
    reviewId: input.reviewId,
  })

  await tx
    .delete(reviewSourceContents)
    .where(
      and(
        eq(reviewSourceContents.reviewId, input.reviewId),
        eq(reviewSourceContents.organizationId, input.organizationId),
        eq(reviewSourceContents.propertyId, input.propertyId),
      ),
    )
  return true
}

export const reviewIdentityValues = (
  review: Omit<Review, 'createdAt' | 'updatedAt'>,
): typeof reviews.$inferInsert => ({
  id: unbrand(review.id),
  organizationId: unbrand(review.organizationId),
  propertyId: unbrand(review.propertyId),
  platform: review.platform,
  // The publication permit's database guard binds this routing metadata.
  googleConnectionId:
    review.googleConnectionId == null ? null : unbrand(review.googleConnectionId),
  // Stable first-fetch history survives content erasure and re-observation.
  firstFetchedAt: review.firstFetchedAt,
  sentimentLabel: review.sentimentLabel,
  sentimentScore: review.sentimentScore,
  sourceSeenGeneration: review.sourceSeenGeneration,
  sourceEpoch: review.sourceEpoch,
  sourceRevision: review.sourceRevision,
  analysisSequence: review.analysisSequence,
  sourceContentState: 'active',
  sourceContentErasedAt: null,
})

/** Whether the stored Review row already holds every value an observation
 * would set. Compares the same columns the update below writes. */
function reviewIdentityIsCurrent(
  existing: typeof reviews.$inferSelect,
  row: typeof reviews.$inferInsert,
  material: Readonly<{
    materialRevision: number
    normalizationVersion: string
    sourceDigest: string
    normalizedDigest: string
  }>,
  observationSequence: number,
): boolean {
  return (
    existing.propertyId === row.propertyId &&
    existing.googleConnectionId === (row.googleConnectionId ?? null) &&
    existing.sentimentLabel === (row.sentimentLabel ?? null) &&
    existing.sentimentScore === (row.sentimentScore ?? null) &&
    existing.sourceSeenGeneration === (row.sourceSeenGeneration ?? null) &&
    existing.sourceEpoch === row.sourceEpoch &&
    existing.sourceRevision === material.materialRevision &&
    existing.sourceObservationSequence === observationSequence &&
    existing.materialNormalizationVersion === material.normalizationVersion &&
    existing.materialSourceDigest === material.sourceDigest &&
    existing.materialNormalizedDigest === material.normalizedDigest &&
    existing.analysisSequence === row.analysisSequence &&
    existing.sourceContentState === 'active' &&
    existing.sourceContentErasedAt === null
  )
}

/** Insert the first Review row, or advance the existing one to this
 * observation's source content and counters. A guest edit or an epoch carry
 * withdraws the AI-assisted replies written for the revision it replaces. Any
 * other observation changed nothing they were written from, so it withdraws
 * only those whose binding has run out of time, which no transaction of its
 * own marks (`src/shared/db/ai/ai-draft-purge.ts`). */
export async function writeObservedReviewIdentity(
  tx: Tx,
  existing: typeof reviews.$inferSelect | null,
  observedReview: Omit<Review, 'createdAt' | 'updatedAt'>,
  material: Readonly<{
    materialRevision: number
    normalizationVersion: string
    sourceDigest: string
    normalizedDigest: string
  }>,
  observationSequence: number,
  observedAt: Date,
  replyEffects: ReplyScopeEffects,
): Promise<typeof reviews.$inferSelect> {
  const row = reviewIdentityValues(observedReview)
  // Each snapshot pass reads every Review twice. A read that leaves every
  // column below as stored writes nothing: the caller holds the row's lock, so
  // the stored values cannot move between the comparison and the return.
  const persistedRows: (typeof reviews.$inferSelect)[] =
    existing != null &&
    reviewIdentityIsCurrent(existing, row, material, observationSequence)
      ? [existing]
      : existing == null
        ? await tx
            .insert(reviews)
            .values({
              ...row,
              sourceObservationSequence: observationSequence,
              materialNormalizationVersion: material.normalizationVersion,
              materialSourceDigest: material.sourceDigest,
              materialNormalizedDigest: material.normalizedDigest,
              createdAt: observedAt,
              updatedAt: observedAt,
            })
            .returning()
        : await tx
            .update(reviews)
            .set({
              propertyId: row.propertyId,
              googleConnectionId: row.googleConnectionId,
              sentimentLabel: row.sentimentLabel,
              sentimentScore: row.sentimentScore,
              sourceSeenGeneration: row.sourceSeenGeneration,
              sourceEpoch: row.sourceEpoch,
              sourceRevision: material.materialRevision,
              sourceObservationSequence: observationSequence,
              materialNormalizationVersion: material.normalizationVersion,
              materialSourceDigest: material.sourceDigest,
              materialNormalizedDigest: material.normalizedDigest,
              analysisSequence: row.analysisSequence,
              sourceContentState: 'active',
              sourceContentErasedAt: null,
              updatedAt: observedAt,
            })
            .where(
              and(
                eq(reviews.id, existing.id),
                eq(reviews.organizationId, existing.organizationId),
                eq(reviews.propertyId, existing.propertyId),
                eq(reviews.sourceEpoch, existing.sourceEpoch),
              ),
            )
            .returning()
  const persistedRow = persistedRows[0]
  if (!persistedRow) {
    throw reviewError('repo_upsert_failed', 'Review observation returned no row')
  }
  if (existing !== null) {
    const purge =
      existing.sourceEpoch !== persistedRow.sourceEpoch ||
      existing.sourceRevision !== persistedRow.sourceRevision
        ? purgeAiDraftsForReview
        : purgeExpiredAiDraftsForReview
    await purge(
      tx,
      { organizationId: existing.organizationId, reviewId: existing.id },
      replyEffects,
    )
  }
  return persistedRow
}
