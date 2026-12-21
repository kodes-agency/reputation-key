import { and, eq } from 'drizzle-orm'
import { publishDraftMeasurement } from '#/shared/db/ai/draft-measurement-lineage'
import { publishDraftMeasurementAssignment } from '#/shared/db/ai/draft-measurement-assignment'
import { organization } from '#/shared/db/schema/auth'
import { properties } from '#/shared/db/schema/property.schema'
import { replyLocalSelections as selections } from '#/shared/db/schema/reply-local-selections.schema'
import {
  replies,
  replyPublicationAuthorizations as authorizations,
} from '#/shared/db/schema/review.schema'
import { googleReplyTextDigest } from '#/shared/domain/google-reply-text'
import type { OrganizationId, PropertyId, ReviewId } from '#/shared/domain/ids'
import type { Tx } from '#/shared/outbox/commit'
import { isReviewError } from '../domain/review-errors'
import { advanceLibraryRotation } from '../library/library-rotation.server'
import {
  lockDeliverySnapshot,
  type DeliverySnapshot,
  type ReplyChecks,
} from '../replies/reply-delivery-snapshot.server'
import { readSavedChoice, savedLocalChoice } from '../replies/reply-origin-check.server'

export type ConfirmationScope = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  reviewId: ReviewId
}>
/** The guarded transition that settled the publication, in its transaction. */
export type ConfirmedPublication = Readonly<{
  /** The Reply as locked before the transition. */
  entering: typeof replies.$inferSelect
  /** The transition's own result. */
  confirmed: Readonly<{ id: string; stateRevision: number }>
  publicationCycle: number
}>
export type LocalConfirmation = 'not_local' | 'retired' | 'rotated'

/** Only these mean the source or settings have moved on. A late publication
 * still settles. Every other failure, a database error above all, propagates. */
const STALE_CODES: ReadonlySet<string> = new Set([
  'invalid_transition',
  'property_not_found',
])

/**
 * The delivery parents, organisation then Property, shared in the order every
 * delivery path takes them and before the Review truth scope. Never refuses:
 * an archived Property or a removed connection still settles its publication.
 */
export async function lockConfirmationParents(
  tx: Tx,
  scope: Pick<ConfirmationScope, 'organizationId' | 'propertyId'>,
): Promise<void> {
  await tx
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.id, scope.organizationId))
    .for('share')
  await tx
    .select({ id: properties.id })
    .from(properties)
    .where(
      and(
        eq(properties.organizationId, scope.organizationId),
        eq(properties.id, scope.propertyId),
      ),
    )
    .for('share')
}

function readAuthorization(
  tx: Tx,
  scope: ConfirmationScope,
  publication: ConfirmedPublication,
) {
  return tx
    .select({
      reviewedInputVersion: authorizations.reviewedInputVersion,
      replyStateRevision: authorizations.replyStateRevision,
      expectedReplyDigest: authorizations.expectedReplyDigest,
    })
    .from(authorizations)
    .where(
      and(
        eq(authorizations.organizationId, scope.organizationId),
        eq(authorizations.propertyId, scope.propertyId),
        eq(authorizations.reviewId, scope.reviewId),
        eq(authorizations.replyId, publication.entering.id),
        eq(authorizations.publicationCycle, publication.publicationCycle),
      ),
    )
    .limit(1)
    .then((rows) => rows[0] ?? null)
}

async function liveSnapshot(
  tx: Tx,
  checks: ReplyChecks,
  scope: ConfirmationScope,
): Promise<DeliverySnapshot | null> {
  try {
    return await lockDeliverySnapshot(tx, checks, scope)
  } catch (error) {
    if (isReviewError(error) && STALE_CODES.has(error.code)) return null
    throw error
  }
}

type Authorization = NonNullable<Awaited<ReturnType<typeof readAuthorization>>>

/** The exact cycle, revision, reviewed input and words that entered confirmation. */
function confirmsExactly(
  snapshot: DeliverySnapshot,
  publication: ConfirmedPublication,
  authorization: Authorization,
): boolean {
  const { entering, confirmed, publicationCycle } = publication
  const { reply, facts } = snapshot
  return (
    reply !== null &&
    reply.id === entering.id &&
    reply.status === 'published' &&
    reply.publicationCycle === publicationCycle &&
    reply.stateRevision === confirmed.stateRevision &&
    confirmed.stateRevision === entering.stateRevision + 1 &&
    reply.text === entering.text &&
    authorization.replyStateRevision <= entering.stateRevision &&
    authorization.reviewedInputVersion === facts.replyInputVersion &&
    reply.originInputVersion === facts.replyInputVersion &&
    authorization.expectedReplyDigest === googleReplyTextDigest(reply.text)
  )
}

async function rotateExactLibraryLoad(
  tx: Tx,
  checks: ReplyChecks,
  scope: ConfirmationScope,
  publication: ConfirmedPublication,
  authorization: Authorization | null,
): Promise<boolean> {
  if (!authorization?.reviewedInputVersion) return false
  const snapshot = await liveSnapshot(tx, checks, scope)
  if (!snapshot?.reply || !confirmsExactly(snapshot, publication, authorization))
    return false
  const { facts, reply } = snapshot
  const saved = await savedLocalChoice(tx, facts, reply, checks.clock())
  if (saved?.route !== 'library_load') return false
  const verified = await readSavedChoice(tx, facts, saved)
  if (!verified) return false
  await advanceLibraryRotation(tx, facts, verified.rotation)
  return true
}

/**
 * Runs only after the guarded transition confirmed the exact Google
 * observation, in its transaction. Publication of D's measurement follows the
 * authorised revision, not the editor's. A live, unchanged `library_load`
 * selection moves each of its keys to the end of its order once; any local
 * selection is then retired. A duplicate observation never reaches here, and
 * an expired or changed choice is never reconstructed.
 */
export async function confirmLocalPublication(
  tx: Tx,
  checks: ReplyChecks | undefined,
  scope: ConfirmationScope,
  publication: ConfirmedPublication,
): Promise<LocalConfirmation> {
  const authorization = await readAuthorization(tx, scope, publication)
  const { entering, confirmed } = publication
  if (authorization?.reviewedInputVersion) {
    if (
      authorization.replyStateRevision <= entering.stateRevision &&
      authorization.expectedReplyDigest === googleReplyTextDigest(entering.text)
    )
      await publishDraftMeasurementAssignment(tx, {
        id: entering.id,
        stateRevision: authorization.replyStateRevision,
      })
  } else if (entering.originKind === null) {
    await publishDraftMeasurement(tx, confirmed)
  }
  if (entering.originKind !== 'local') return 'not_local'
  // Removal stops new selection work, not the settlement of a prior send.
  const rotated =
    checks &&
    (await rotateExactLibraryLoad(tx, checks, scope, publication, authorization))
  await tx
    .delete(selections)
    .where(
      and(
        eq(selections.organizationId, scope.organizationId),
        eq(selections.propertyId, scope.propertyId),
        eq(selections.reviewId, scope.reviewId),
        eq(selections.replyId, entering.id),
      ),
    )
  return rotated ? 'rotated' : 'retired'
}
