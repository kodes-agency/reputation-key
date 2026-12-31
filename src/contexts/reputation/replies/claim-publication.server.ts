import { and, eq, sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import {
  replies,
  replyPublicationAuthorizations,
  replyPublicationAttempts,
} from '#/shared/db/schema/review.schema'
import {
  lockCurrentReplyTruthHead,
  lockReplyTruthReview,
  lockReplyTruthScope,
} from '../reviews/reply-truth-serialization.server'
import {
  lockPublicationProperty,
  propertyAdmitsCycle,
} from '../publication/publication-property-admission.server'
import {
  cancelUnclaimablePublication,
  type UnclaimableCause,
} from '../publication/unclaimable-publication.server'
import { permitsReplyPublication } from '../publication/google-reply-observation-fence.server'
import { publicationHead } from '../publication/google-reply-publication-candidate.server'
import type { GoogleReplyObservationHeadFence } from '../publication/google-reply-observation-store.port.server'
import { trace } from '#/shared/observability/trace'
import type { Tx } from '#/shared/outbox/commit'
import type { ReplyScopeEffects } from '#/shared/db/reply-scope-effects'
import { reviewError } from '../domain/review-errors'
import type { Reply } from '../domain/review-types'
import { googleReplyTextDigest } from '../domain/google-reply-observation'
import {
  nextPublicationState,
  PUBLICATION_RECOVERY_RECONCILE_DELAY_MS,
} from '../domain/reply-publication-workflow'
import { insertPublicationAttempt } from './row-commands.server'
import type { ReplyCommandStore } from './reply-command-store.port.server'
import type { ReplyWriter } from './reply-writer.port.server'
import type { ReplyPublicationActorAuthority } from './reply-command-store.server'
import {
  claimProblem,
  deliveryForPublication,
  publicationTime,
  type PublicationChecks,
} from './publication-proof.server'
import { deliveryForProperty } from './reply-access.server'
import { replaceSelection } from './reply-origin-check.server'
import { returnedDetails } from './reviewed-action.server'
type PublicationAttemptStart = Parameters<ReplyCommandStore['markPublicationSending']>[1]
type PublicationAuthorizationRow = typeof replyPublicationAuthorizations.$inferSelect
export type LockedReplyTruthScope = Readonly<{
  review: Readonly<{
    propertyId: string
    sourceEpoch: number
    materialReviewRevision: number
    sourceContentState: string
  }>
  head: (GoogleReplyObservationHeadFence & { contentState: string }) | null
}>

export async function lockCurrentReplyTruthScope(
  tx: Tx,
  input: Readonly<{
    organizationId: Reply['organizationId']
    reviewId: Reply['reviewId']
    propertyId: string
  }>,
): Promise<LockedReplyTruthScope | null> {
  await lockReplyTruthScope(tx, input.organizationId, input.reviewId)
  const review = await lockReplyTruthReview(tx, input)
  if (!review) return null

  const headRows = await lockCurrentReplyTruthHead(tx, input)
  return { review, head: await publicationHead(tx, input, headRows[0]) }
}

function authorizationScope(reply: Reply, attempt: PublicationAttemptStart) {
  return and(
    eq(replyPublicationAuthorizations.organizationId, reply.organizationId),
    eq(replyPublicationAuthorizations.propertyId, attempt.propertyId),
    eq(replyPublicationAuthorizations.reviewId, reply.reviewId),
    eq(replyPublicationAuthorizations.replyId, reply.id),
    eq(replyPublicationAuthorizations.publicationCycle, reply.publicationCycle),
  )
}

/** An enrolled property may still have pre-enrolment work in flight.
 * Read only the protocol before choosing a lock order. Recheck the exact
 * authorization under the Review lock before any transition. */
async function approvalProof(tx: Tx, reply: Reply, attempt: PublicationAttemptStart) {
  const [proof] = await tx
    .select({ input: replyPublicationAuthorizations.reviewedInputVersion })
    .from(replyPublicationAuthorizations)
    .where(authorizationScope(reply, attempt))
    .limit(1)
  return proof
}

/**
 * The stored authorization for this cycle, but only while it still describes
 * the reply text, the manager-observed source, and the locked provider truth
 * this attempt claims. Anything else means the authorization is no longer the
 * one being executed, and the claim must not proceed.
 */
async function readCurrentPublicationAuthorization(
  tx: Tx,
  reply: Reply,
  attempt: PublicationAttemptStart,
  scope: LockedReplyTruthScope,
  checkInput = false,
): Promise<PublicationAuthorizationRow | null> {
  const [current] = await tx
    .select({
      authorization: replyPublicationAuthorizations,
      originKind: replies.originKind,
    })
    .from(replyPublicationAuthorizations)
    .innerJoin(
      replies,
      and(
        eq(replies.organizationId, replyPublicationAuthorizations.organizationId),
        eq(replies.reviewId, replyPublicationAuthorizations.reviewId),
        eq(replies.id, replyPublicationAuthorizations.replyId),
        eq(replies.publicationCycle, replyPublicationAuthorizations.publicationCycle),
      ),
    )
    .where(authorizationScope(reply, attempt))
    .limit(1)
  if (!current) return null
  const { authorization, originKind } = current
  if (
    (originKind !== null && !authorization.reviewedInputVersion) ||
    authorization.sourceEpoch !== attempt.sourceEpoch ||
    authorization.materialReviewRevision !== attempt.materialReviewRevision ||
    authorization.baseObservationRevision !== attempt.baseObservationRevision ||
    googleReplyTextDigest(reply.text) !== authorization.expectedReplyDigest ||
    (!checkInput &&
      (scope.review.sourceContentState !== 'active' ||
        scope.review.sourceEpoch !== authorization.sourceEpoch ||
        scope.review.materialReviewRevision !== authorization.materialReviewRevision)) ||
    (scope.head !== null &&
      (scope.head.sourceEpoch !== authorization.sourceEpoch ||
        scope.head.materialReviewRevision !== authorization.materialReviewRevision ||
        scope.head.contentState !== 'active'))
  ) {
    return null
  }
  return authorization
}

// The initial proof chooses the lock order only. The locked authorization
// must still name that input before a claim can advance or cancel a cycle.
async function lockClaim(
  tx: Tx,
  reply: Reply,
  attempt: PublicationAttemptStart,
  delivery: PublicationChecks | undefined,
  clock: () => Date,
  now?: Date,
) {
  const listed = deliveryForProperty(delivery, {
    organizationId: reply.organizationId,
    propertyId: attempt.propertyId,
  })
  const proof = listed ? await approvalProof(tx, reply, attempt) : undefined
  if (listed && !proof) return null
  const checks = proof?.input ? listed : undefined
  const current = checks
    ? await deliveryForPublication(
        tx,
        checks,
        {
          organizationId: reply.organizationId,
          reviewId: reply.reviewId,
          propertyId: attempt.propertyId,
        },
        reply,
      )
    : null
  const at = checks ? await publicationTime(tx, checks) : (now ?? clock())
  const property = await lockPublicationProperty(
    tx,
    reply.organizationId,
    attempt.propertyId,
  )
  const scope = await lockCurrentReplyTruthScope(tx, {
    organizationId: reply.organizationId,
    reviewId: reply.reviewId,
    propertyId: attempt.propertyId,
  })
  if (!scope) return null
  const authorization = await readCurrentPublicationAuthorization(
    tx,
    reply,
    attempt,
    scope,
    !!checks,
  )
  if (!authorization || (proof && proof.input !== authorization.reviewedInputVersion))
    return null
  return { checks, current, at, property, scope, authorization }
}

async function claimRefusal(
  tx: Tx,
  reply: Reply,
  locked: NonNullable<Awaited<ReturnType<typeof lockClaim>>>,
  writer: ReplyWriter,
  publicationActorAuthority: ReplyPublicationActorAuthority,
): Promise<'policy' | 'ai_draft_withdrawn' | 'source_changed' | null> {
  const { checks, authorization, property, at, current } = locked
  // A reviewed cycle cannot turn into a legacy approval after removal.
  // Return only an unclaimed cycle, retaining the text and its evidence.
  if (!checks && authorization.reviewedInputVersion) return 'policy'
  // The last gate for AI text (reputation/domain/reply-ai-text.ts): it is claimed
  // while its binding is current, or, once it was claimed before,
  // after its adoption window alone has passed. Anything else is not
  // sent, by this cycle or by a retry of it: the Reply is withdrawn,
  // as the AI draft purge withdraws one it reaches first.
  if (!checks && !(await writer.aiTextMayBeClaimed(tx, reply))) {
    return 'ai_draft_withdrawn'
  }
  if (!propertyAdmitsCycle(property, authorization)) {
    return 'policy'
  }
  const actorAllowed = await publicationActorAuthority(tx, {
    organizationId: authorization.organizationId,
    propertyId: authorization.propertyId,
    userId: authorization.authorizedByUserId,
    at,
  })
  if (!actorAllowed) {
    return 'policy'
  }
  // A suspended property or lost permission also prevents the full
  // delivery read. Neither is evidence that the guest changed a review.
  if (checks && !current) {
    const cause = reply.aiGenerated
      ? 'ai_draft_withdrawn'
      : authorization.reviewedInputVersion
        ? 'source_changed'
        : 'policy'
    return cause
  }
  return null
}

export function claimReplyPublication(
  db: Database,
  clock: () => Date,
  writer: ReplyWriter,
  publicationActorAuthority: ReplyPublicationActorAuthority,
  replyEffects: ReplyScopeEffects,
  delivery?: PublicationChecks,
): ReplyCommandStore['markPublicationSending'] {
  const { guardedPublicationUpdate } = writer
  return async (reply, attempt, now) => {
    return trace('reply.commandStore.markPublicationSending', async () => {
      const target = nextPublicationState(reply.publicationState, 'claim')
      if (!target) return null
      if (
        attempt.providerOperationKey.length < 1 ||
        attempt.providerOperationKey.length > 255 ||
        attempt.sourceEpoch < 0 ||
        !Number.isSafeInteger(attempt.sourceEpoch) ||
        attempt.materialReviewRevision < 1 ||
        !Number.isSafeInteger(attempt.materialReviewRevision) ||
        attempt.baseObservationRevision < 0 ||
        !Number.isSafeInteger(attempt.baseObservationRevision)
      ) {
        throw reviewError('invalid_input', 'Invalid publication attempt fence')
      }
      const claimed = await db.transaction(async (tx) => {
        const locked = await lockClaim(tx, reply, attempt, delivery, clock, now)
        if (!locked) return null
        const { checks, current, scope, authorization } = locked
        let at = locked.at
        const cancel = (cause: UnclaimableCause, details?: unknown) =>
          cancelUnclaimablePublication(
            writer,
            tx,
            reply,
            attempt,
            at,
            cause,
            replyEffects,
            authorization.reviewedInputVersion ? { details } : undefined,
          )
        const refusal = await claimRefusal(
          tx,
          reply,
          locked,
          writer,
          publicationActorAuthority,
        )
        if (refusal) return cancel(refusal)
        const duplicate = await tx
          .select({ id: replyPublicationAttempts.id })
          .from(replyPublicationAttempts)
          .where(
            and(
              eq(replyPublicationAttempts.organizationId, reply.organizationId),
              eq(
                replyPublicationAttempts.providerOperationKey,
                attempt.providerOperationKey,
              ),
            ),
          )
          .limit(1)
        if (duplicate[0]) return null

        const head = scope.head
        if ((head?.observationRevision ?? 0) !== authorization.baseObservationRevision) {
          return null
        }
        // A cycle authorized before ownership was checked can name the
        // unchanged revision of somebody else's live reply.
        if (!permitsReplyPublication(head, reply.id)) return cancel('provider_truth')
        if (checks && current) {
          const check = await claimProblem(tx, checks, current, authorization)
          at = check.at
          if (check.cause) {
            const { facts, reply: held } = current
            if (held.originKind === 'local')
              await replaceSelection(tx, facts, held, null, at)
            return cancel(check.cause, returnedDetails(facts, held))
          }
        }
        const claimed = await guardedPublicationUpdate(
          tx,
          reply,
          'approved',
          ['authorized'],
          {
            publicationState: target,
            publicationAttempts: sql`${replies.publicationAttempts} + 1`,
            reconcileDueAt: new Date(
              at.getTime() + PUBLICATION_RECOVERY_RECONCILE_DELAY_MS,
            ),
            updatedAt: at,
          },
        )
        if (!claimed) return null
        await insertPublicationAttempt(tx, {
          organizationId: reply.organizationId,
          propertyId: attempt.propertyId,
          reviewId: reply.reviewId,
          replyId: reply.id,
          publicationCycle: reply.publicationCycle,
          attemptNumber: claimed.publicationAttempts,
          providerOperationKey: attempt.providerOperationKey,
          sourceEpoch: authorization.sourceEpoch,
          materialReviewRevision: authorization.materialReviewRevision,
          replyStateRevision: authorization.replyStateRevision,
          baseObservationRevision: head?.observationRevision ?? 0,
          normalizationVersion: authorization.normalizationVersion,
          expectedReplyDigest: authorization.expectedReplyDigest,
          outcome: 'sending',
          createdAt: at,
          updatedAt: at,
        })
        return claimed
      })
      return claimed
    })
  }
}
