// Publication-cycle authorization.
//
// Approval, retry and edit-and-republish each start a new publication cycle.
// They share one invariant: the intent names the next cycle of the Reply it
// was read from, the review's source fence is still the one the intent saw,
// the named manager still holds current authority, and the authorized state
// is written together with its authorization evidence. The checks run inside
// the caller's command transaction (reply-command-store.server.ts), which
// owns the lifecycle facts each command records afterwards.

import type { Tx } from '#/shared/outbox/commit'
import type { Reply } from '../domain/review-types'
import { reviewError } from '../domain/review-errors'
import {
  PUBLICATION_RECOVERY_RECONCILE_DELAY_MS,
  nextPublicationCycle,
} from '../domain/reply-publication-workflow'
import type { ReplyCommand } from '../domain/reply-command-preconditions'
import { googleReplyTextDigest } from '../domain/google-reply-observation'
import {
  permitsReplyPublication,
  removalRevisionOf,
} from '../publication/google-reply-observation-fence.server'
import {
  deliveryForPublication,
  publicationTime,
  type PublicationChecks,
} from './publication-proof.server'
import type {
  EditPublishedReplyCommand,
  PublicationAuthorizationFacts,
  ReviewedInput,
} from './reply-command-store.port.server'
import type { ConditionalReplyUpdate } from './reply-repository.port.server'
import type { ReplyWriter } from './reply-writer.port.server'
import { publicationApproval } from './reviewed-write.server'
import {
  lockCurrentReplyTruthScope,
  type LockedReplyTruthScope,
} from './claim-publication.server'
import { insertPublicationAuthorization } from './row-commands.server'

/**
 * Identity-owned, transaction-bound decision injected at composition. The
 * callback must lock the actor's current permission generation plus the
 * membership/grant rows it uses; Review invokes it inside the same command
 * transaction that authorizes or claims the provider write.
 */
export type ReplyPublicationActorAuthority = (
  tx: Tx,
  input: Readonly<{
    organizationId: string
    propertyId: string
    userId: string
    at: Date
  }>,
) => Promise<boolean>

export function assertPublicationIntentMatchesCycle(
  reply: Reply,
  facts: Pick<PublicationAuthorizationFacts, 'publicationIntent'> &
    Readonly<{
      lifecycleEvent?: Readonly<{
        replyId: Reply['id']
        reviewId: Reply['reviewId']
        organizationId: Reply['organizationId']
        propertyId: string
        userId: string | null
      }> | null
    }>,
): number {
  const nextCycle = nextPublicationCycle(reply.publicationCycle)
  const intent = facts.publicationIntent
  if (
    intent.replyId !== reply.id ||
    intent.reviewId !== reply.reviewId ||
    intent.organizationId !== reply.organizationId ||
    typeof intent.userId !== 'string' ||
    intent.userId.trim().length === 0 ||
    intent.publicationCycle !== nextCycle ||
    (facts.lifecycleEvent != null &&
      (facts.lifecycleEvent.replyId !== reply.id ||
        facts.lifecycleEvent.reviewId !== reply.reviewId ||
        facts.lifecycleEvent.organizationId !== reply.organizationId ||
        facts.lifecycleEvent.propertyId !== intent.propertyId ||
        facts.lifecycleEvent.userId !== intent.userId)) ||
    !Number.isSafeInteger(intent.sourceEpoch) ||
    intent.sourceEpoch < 0 ||
    !Number.isSafeInteger(intent.materialReviewRevision) ||
    intent.materialReviewRevision < 1 ||
    !Number.isSafeInteger(intent.baseObservationRevision) ||
    intent.baseObservationRevision < 0
  ) {
    throw reviewError(
      'invalid_transition',
      'Reply publication intent does not match the authorized cycle',
    )
  }
  return nextCycle
}

function authorizationFenceIsCurrent(
  fence: PublicationAuthorizationFacts['publicationIntent'],
  scope: LockedReplyTruthScope,
): boolean {
  const { review, head } = scope
  return (
    permitsReplyPublication(head, fence.replyId) &&
    review.sourceContentState === 'active' &&
    review.sourceEpoch === fence.sourceEpoch &&
    review.materialReviewRevision === fence.materialReviewRevision &&
    (head === null
      ? fence.baseObservationRevision === 0
      : head.observationRevision === fence.baseObservationRevision &&
        head.sourceEpoch === fence.sourceEpoch &&
        head.materialReviewRevision === fence.materialReviewRevision &&
        head.contentState === 'active')
  )
}

export type PublicationCycleAuthorizer = Readonly<{
  guardedReplyUpdate: ReplyWriter['guardedReplyUpdate']
  publicationActorAuthority: ReplyPublicationActorAuthority
  checks?: PublicationChecks
}>

export type PublicationCycleInput = Readonly<{
  reply: Reply
  command: Extract<ReplyCommand, 'approve' | 'retry_publication' | 'edit_published'>
  intent: PublicationAuthorizationFacts['publicationIntent']
  reviewed?: ReviewedInput | EditPublishedReplyCommand['reviewed']
  expectedRemovalRevision?: number
  publicationCycle: number
  updates: ConditionalReplyUpdate
  occurredAt: Date
}>

// A legacy authorization has no reviewed approval. A refusal must never
// fall back to that path.
async function checkPublicationAuthorization(
  tx: Tx,
  { publicationActorAuthority, checks }: PublicationCycleAuthorizer,
  input: PublicationCycleInput,
) {
  const { reply, command, intent, updates, occurredAt } = input
  if (!checks && input.reviewed) return null
  // Hold the parents and reply in canonical order, then evaluate expiry
  // after waiting for the actor's current permission generation.
  const current =
    checks && input.reviewed && input.reviewed.actor.userId === intent.userId
      ? await deliveryForPublication(tx, checks, intent, reply, input.reviewed)
      : null
  if (checks && !current) return null
  const scope = await lockCurrentReplyTruthScope(tx, {
    organizationId: reply.organizationId,
    reviewId: reply.reviewId,
    propertyId: intent.propertyId,
  })
  if (!scope || !authorizationFenceIsCurrent(intent, scope)) return null
  const removalRevision = removalRevisionOf(scope.head)
  if (command === 'edit_published' && input.expectedRemovalRevision !== removalRevision)
    return null
  const actorAllowed = await publicationActorAuthority(tx, {
    organizationId: reply.organizationId,
    propertyId: intent.propertyId,
    userId: intent.userId,
    at: checks ? await publicationTime(tx, checks) : occurredAt,
  })
  if (!actorAllowed) return null
  const approval =
    checks && current
      ? await publicationApproval(
          tx,
          checks,
          current,
          command,
          intent,
          input.reviewed,
          updates,
        )
      : null
  return checks && !approval ? null : { approval, absent: removalRevision !== undefined }
}

/**
 * Split the shared authorization-fence validation and evidence write from
 * command-specific lifecycle facts so approval and edit keep one invariant.
 */
export async function authorizePublicationCycle(
  tx: Tx,
  authorizer: PublicationCycleAuthorizer,
  input: PublicationCycleInput,
): Promise<Reply | null> {
  const { guardedReplyUpdate } = authorizer
  const { reply, command, intent, publicationCycle, updates, occurredAt } = input
  const checked = await checkPublicationAuthorization(tx, authorizer, input)
  if (!checked) return null
  const { approval } = checked
  if (approval?.unchanged && !checked.absent) return reply
  const row = await guardedReplyUpdate(
    tx,
    reply,
    command,
    {
      ...(approval?.updates ?? updates),
      publicationState: 'authorized',
      publicationCycle,
      publicationAttempts: 0,
      publicationLastErrorClass: null,
      reconcileDueAt: new Date(
        occurredAt.getTime() + PUBLICATION_RECOVERY_RECONCILE_DELAY_MS,
      ),
    },
    occurredAt,
  )
  if (!row) return null
  await insertPublicationAuthorization(tx, {
    organizationId: reply.organizationId,
    propertyId: intent.propertyId,
    reviewId: reply.reviewId,
    replyId: reply.id,
    publicationCycle,
    sourceEpoch: intent.sourceEpoch,
    materialReviewRevision: intent.materialReviewRevision,
    baseObservationRevision: intent.baseObservationRevision,
    authorizedByUserId: intent.userId,
    reviewedInputVersion: approval?.reviewedInputVersion,
    adoptionId: approval?.adoptionId,
    adoptionExpiresAt: approval?.adoptionExpiresAt,
    replyStateRevision: row.stateRevision,
    normalizationVersion: 'google-reply-v1',
    expectedReplyDigest: googleReplyTextDigest(row.text),
    authorizedAt: occurredAt,
    createdAt: occurredAt,
  })
  return row
}
