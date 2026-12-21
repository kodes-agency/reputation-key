import type { Database } from '#/shared/db'
import { and, eq, exists, isNull, sql } from 'drizzle-orm'
import { organization } from '#/shared/db/schema/auth'
import { properties } from '#/shared/db/schema/property.schema'
import { replies, reviews } from '#/shared/db/schema/review.schema'
import { reviewSourceContents as contents } from '#/shared/db/schema/review-source-content.schema'
import { reviewContentJoin } from '#/shared/db/review-content-join'
import type { AuthContext } from '#/shared/domain/auth-context'
import {
  propertyId,
  reviewId,
  type OrganizationId,
  type PropertyId,
  type ReviewId,
} from '#/shared/domain/ids'
import { isContentEligibleForRead } from '#/shared/domain/source-content-policy'
import type { Tx } from '#/shared/outbox/commit'
import { matchesExpectedReply } from '#/shared/reply/reply-revision'
import { reviewError } from '../domain/review-errors'
import { assertReplyCommandMayStart } from '../domain/reply-command-preconditions'
import { currentVoice } from '../library/scenario-voice-store.server'
import type { ScenarioVoiceAuthority } from '../library/reply-library-repository.port.server'
import {
  aiReviewOriginalStatus,
  ENVELOPE_MARKER_PATTERN,
} from '../reviews/ai-source-original-status.server'
import { lockReplyTruthScope } from '../reviews/reply-truth-serialization.server'
import { deliveryForProperty, requireReplyManager } from './reply-access.server'
import { replyFromRow } from './reply-mapper.server'
import type { DisplayedReply } from './reply-delivery.contracts'
import type { LocalReplyFacts } from './local-reply-choice.server'

export type InternalReply = typeof replies.$inferSelect
export type DeliveryScope = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  reviewId: ReviewId
}>
export type DeliveryFacts = LocalReplyFacts &
  DeliveryScope &
  Readonly<{
    replyInputVersion: string
    sourceEpoch: number
    sourceRevision: number
    replyStateRevision: number
    reviewedAtEpochMillis: number
    contentExpiresAt: Date
    googleConnectionId: string | null
    propertyVersion: number
    analysisSequence: number
    sourceDigest: string
    sourceByteLength: number
  }>
export type DeliverySnapshot = Readonly<{
  facts: DeliveryFacts
  reply: InternalReply | null
}>
export type ReplyChecks = Readonly<{
  appliesTo?: import('./reply-editor-inputs.contracts').ReplyDeliveryScope
  authority: ScenarioVoiceAuthority
  clock: () => Date
}>

/** No later app-clock read may extend a database deadline. */
export async function deliveryTime(tx: Tx, checks: Pick<ReplyChecks, 'clock'>) {
  const {
    rows: [row],
  } = await tx.execute<{ instant: string }>(sql`SELECT clock_timestamp() AS instant`)
  if (!row) throw reviewError('invalid_row', 'Unable to confirm the current time.')
  return new Date(Math.max(checks.clock().getTime(), new Date(row.instant).getTime()))
}

/** A concurrent operator stop can hold a control row while draining
 * this Review. A manager can try again after rollback. Never convert that
 * race into an approval, a permanent withdrawal or a raw SQL response.
 * Worker claims use their existing job retry boundary instead. */
export async function managerTransaction<T>(
  db: Database,
  work: (tx: Tx) => Promise<T>,
): Promise<T> {
  try {
    return await db.transaction(work)
  } catch (error) {
    const locked = (value: unknown) =>
      typeof value === 'object' &&
      value !== null &&
      'code' in value &&
      value.code === '55P03'
    if (locked(error) || (error instanceof Error && locked(error.cause)))
      throw reviewError(
        'ai_suggestion_unavailable',
        'Reply checks are temporarily unavailable. Refresh and try again.',
      )
    throw error
  }
}

export function changed(): never {
  throw reviewError(
    'invalid_transition',
    'This review or reply changed. Refresh and review it again.',
  )
}
export function requireEditable(
  row: InternalReply | null,
  expected: DisplayedReply['expectedReply'],
) {
  if (!matchesExpectedReply(row, expected)) changed()
  if (row) assertReplyCommandMayStart('save_draft', replyFromRow(row))
}

async function lockDeliveryParents(tx: Tx, input: DeliveryScope) {
  const [parent] = await tx
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.id, input.organizationId))
    .for('share')
  if (!parent) changed()
  const [property] = await tx
    .select({
      sourceEpoch: properties.sourceEpoch,
      version: properties.profileVersion,
      googleConnectionId: properties.googleConnectionId,
      // Validate the claimed pair before reading any settings. The locked
      // source join below repeats this check in the canonical lock order.
      ownsReview: exists(
        tx
          .select({ id: reviews.id })
          .from(reviews)
          .where(
            and(
              eq(reviews.organizationId, input.organizationId),
              eq(reviews.propertyId, input.propertyId),
              eq(reviews.id, input.reviewId),
            ),
          ),
      ),
    })
    .from(properties)
    .where(
      and(
        eq(properties.organizationId, input.organizationId),
        eq(properties.id, input.propertyId),
        eq(properties.lifecycleState, 'active'),
        isNull(properties.deletedAt),
      ),
    )
    .for('share')
  if (!property) changed()
  return property
}
export function validateSourceDeadline(facts: DeliveryFacts, now: Date) {
  if (!isContentEligibleForRead(facts.contentExpiresAt, now)) changed()
}

/** Parent before Property protects an absent setting or override. The Review
 * advisory lock, the review and the cache row protect even an absent Reply.
 * No translated prose is selected. */
export async function lockDeliverySnapshot(
  tx: Tx,
  checks: ReplyChecks,
  input: DeliveryScope,
  actor?: AuthContext,
  expectedInput?: string,
): Promise<DeliverySnapshot> {
  const { organizationId: org, propertyId: property, reviewId: review } = input
  const parent = await lockDeliveryParents(tx, input)
  const owner = {
    organizationId: org,
    propertyId: property,
    actorId: actor?.userId ?? '',
  }
  if (
    actor &&
    (actor.organizationId !== org ||
      !(await checks.authority.authorize(tx, owner, checks.clock(), 'reply.manage')))
  )
    throw reviewError('forbidden', 'Your access to this reply changed.')
  if (parent.ownsReview !== true || !deliveryForProperty(checks, owner)) changed()
  const voice = await currentVoice(tx, owner, checks.authority, false)
  await lockReplyTruthScope(tx, org, review)
  const [row] = await tx
    .select({
      sourceEpoch: contents.sourceEpoch,
      sourceRevision: contents.sourceRevision,
      replyStateRevision: reviews.replyStateRevision,
      analysisSequence: reviews.analysisSequence,
      googleConnectionId: contents.googleConnectionId,
      replyInputVersion: contents.replyInputVersion,
      contentExpiresAt: contents.contentExpiresAt,
      sourceByteLength: contents.aiSourceByteLength,
      sourceDigest: contents.aiSourceDigest,
      original: contents.text,
      translationProse: sql<boolean>`coalesce(btrim(regexp_replace(${contents.translatedText}, ${ENVELOPE_MARKER_PATTERN}, '', 'g')), '') <> ''`,
      rating: contents.rating,
      reviewedAt: contents.reviewedAt,
      reviewerDisplayName: contents.reviewerName,
      reviewLanguage: contents.languageCode,
    })
    .from(reviews)
    .innerJoin(contents, reviewContentJoin)
    .where(
      and(
        eq(reviews.organizationId, org),
        eq(reviews.propertyId, property),
        eq(reviews.id, review),
        eq(reviews.sourceContentState, 'active'),
        eq(reviews.sourceEpoch, parent.sourceEpoch),
        eq(reviews.sourceEpoch, contents.sourceEpoch),
        eq(reviews.sourceRevision, contents.sourceRevision),
        eq(reviews.platform, contents.platform),
      ),
    )
    .for('update')
  if (
    !row?.replyInputVersion ||
    row.googleConnectionId !== parent.googleConnectionId ||
    (expectedInput !== undefined && row.replyInputVersion !== expectedInput)
  )
    changed()
  const originalStatus = aiReviewOriginalStatus({
    storedText: row.original,
    translationProse: row.translationProse,
  })
  const facts: DeliveryFacts = {
    organizationId: org,
    propertyId: property,
    reviewId: review,
    sourceEpoch: row.sourceEpoch,
    sourceRevision: row.sourceRevision,
    replyStateRevision: row.replyStateRevision,
    googleConnectionId: row.googleConnectionId,
    propertyVersion: parent.version,
    replyInputVersion: row.replyInputVersion,
    contentExpiresAt: row.contentExpiresAt,
    analysisSequence: row.analysisSequence,
    sourceDigest: row.sourceDigest,
    sourceByteLength: row.sourceByteLength,
    originalStatus,
    original: originalStatus === 'original_present' ? row.original : null,
    rating: row.rating,
    reviewedAtEpochMillis: row.reviewedAt.getTime(),
    reviewerDisplayName: row.reviewerDisplayName,
    reviewLanguage: row.reviewLanguage,
    propertyName: voice.facts.propertyName,
    brandVersion: voice.facts.brandVersion,
    propertyLanguage: voice.facts.languageTag,
    voice: voice.voice,
    state: voice.state,
    versions: { account: voice.accountVersion, property: voice.propertyVersion },
    key: checks.authority.confirmationKey,
  }
  const [reply] = await tx
    .select()
    .from(replies)
    .where(
      and(
        eq(replies.organizationId, org),
        eq(replies.reviewId, review),
        eq(replies.source, 'internal'),
      ),
    )
    .for('update')
  validateSourceDeadline(facts, await deliveryTime(tx, checks))
  return { facts, reply: reply ?? null }
}

export async function managerDeliverySnapshot(
  tx: Tx,
  checks: ReplyChecks,
  input: Omit<DisplayedReply, 'expectedReply'>,
  ctx: AuthContext,
) {
  requireReplyManager(ctx)
  const scope = {
    organizationId: ctx.organizationId,
    propertyId: propertyId(input.propertyId),
    reviewId: reviewId(input.reviewId),
  }
  return lockDeliverySnapshot(tx, checks, scope, ctx, input.replyInputVersion)
}
