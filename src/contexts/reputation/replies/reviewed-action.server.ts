import { and, eq, isNull } from 'drizzle-orm'
import { replies, reviews } from '#/shared/db/schema/review.schema'
import { endDraftMeasurementAssignment } from '#/shared/db/ai/draft-measurement-assignment'
import { propertyId, reviewId } from '#/shared/domain/ids'
import type { AuthContext } from '#/shared/domain/auth-context'
import { insertOutboxRow, type Tx } from '#/shared/outbox/commit'
import { matchesExpectedReply } from '#/shared/reply/reply-revision'
import { replyAuthor } from '../domain/reply-author'
import {
  isTerminalAmbiguity,
  replyCommandMayStart,
} from '../domain/reply-command-preconditions'
import { reviewReplyPublicationCancelled } from '../domain/review-events'
import {
  clearedOrigin,
  exactPredecessor,
  publicSavedReply,
} from './draft-delivery-store.server'
import { checkedBlocks, currentDetails } from './reply-detail-authority.server'
import { remapDetailBlocks } from './draft-detail-change.server'
import { replyFromRow } from './reply-mapper.server'
import { replaceSelection, warningsFor } from './reply-origin-check.server'
import {
  publicationTime,
  replyHealth,
  reviewedDecision,
  type PublicationChecks,
} from './publication-proof.server'
import {
  lockDeliverySnapshot,
  changed,
  validateSourceDeadline,
  type InternalReply,
  type DeliveryFacts,
} from './reply-delivery-snapshot.server'
import type { ReviewedCycle, ReviewedAction } from './reviewed-reply.contracts'
import { requireReplyManager } from './reply-access.server'
import { shorterPredecessor } from './writer-frame-check.server'

export async function lockedAction(
  tx: Tx,
  checks: PublicationChecks,
  screen: ReviewedCycle,
  ctx: AuthContext,
) {
  requireReplyManager(ctx)
  const [scope] = await tx
    .select({ property: reviews.propertyId })
    .from(reviews)
    .where(
      and(
        eq(reviews.id, screen.reviewId),
        eq(reviews.organizationId, ctx.organizationId),
      ),
    )
  if (!scope) changed()
  const { facts, reply } = await lockDeliverySnapshot(
    tx,
    checks,
    {
      organizationId: ctx.organizationId,
      propertyId: propertyId(scope.property),
      reviewId: reviewId(screen.reviewId),
    },
    ctx,
    screen.expectedInputVersion,
  )
  if (
    !reply ||
    !matchesExpectedReply(reply, screen.expectedReply) ||
    reply.publicationCycle !== screen.observedCycle
  )
    changed()
  return { facts, reply }
}

export async function reviewedAction(
  tx: Tx,
  checks: PublicationChecks,
  screen: ReviewedCycle,
  ctx: AuthContext,
): Promise<ReviewedAction> {
  const current = await lockedAction(tx, checks, screen, ctx)
  return reviewedActionFor(tx, checks, screen, current)
}

export async function reviewedActionFor(
  tx: Tx,
  checks: PublicationChecks,
  screen: ReviewedCycle,
  current: { facts: DeliveryFacts; reply: InternalReply },
): Promise<ReviewedAction> {
  const { reply, facts } = current
  const domain = replyFromRow(reply)
  const base = {
    expectedReply: screen.expectedReply,
    expectedInputVersion: screen.expectedInputVersion,
    observedCycle: screen.observedCycle,
    reviewId: screen.reviewId,
    warnings: warningsFor(facts, reply),
    origin:
      reply.originKind ??
      (reply.aiGenerated ? ('provider' as const) : ('manual' as const)),
    shorter: false,
    staleSelection: false,
  }
  if (replyCommandMayStart('edit_published', domain))
    return { ...base, decision: { kind: 'edit' } }
  if (
    isTerminalAmbiguity(domain) ||
    reply.publicationState === 'ambiguous' ||
    reply.publicationState === 'pending_observation'
  )
    return { ...base, decision: { kind: 'check' } }
  if (replyCommandMayStart('save_draft', domain)) {
    const health = await replyHealth(tx, checks, current)
    const canAdvance =
      health.origin === 'valid' &&
      health.content &&
      health.details &&
      domain.status === 'draft'
    const shorter =
      canAdvance && reply.originKind === 'provider' && reply.replyLanguageTag
        ? await shorterPredecessor(
            tx,
            checks.writerAuthority,
            facts,
            reply,
            reply.replyLanguageTag,
            await publicationTime(tx, checks),
          )
        : null
    validateSourceDeadline(facts, await publicationTime(tx, checks))
    return {
      ...base,
      shorter: !!shorter,
      ...(shorter ? { shorterTarget: shorter.targetKind } : {}),
      staleSelection: health.origin !== 'valid',
      decision: { kind: canAdvance ? 'submit' : 'blocked' },
    }
  }
  const decision = (await reviewedDecision(tx, checks, current)) ?? {
    kind: 'blocked' as const,
  }
  validateSourceDeadline(facts, await publicationTime(tx, checks))
  return {
    ...base,
    decision,
    staleSelection: decision.kind === 'return' && decision.reasons.includes('wording'),
  }
}

/** Preserve every suspect range even if a later directory revision once
 * again renders the same characters. */
export function returnedDetails(facts: DeliveryFacts, reply: InternalReply) {
  if (!reply.detailBlocks) return null
  return remapDetailBlocks({
    before: reply.text,
    after: reply.text,
    blocks: checkedBlocks(reply.detailBlocks),
    replyLanguageTag: reply.replyLanguageTag,
    approvedForm: currentDetails(facts.state),
  })
}

/** Independent cancellation predicate. A retry or reject command never
 * implies this decision. No prior attempt is retitled or made sendable. */
export async function returnForReview(
  tx: Tx,
  checks: PublicationChecks,
  screen: ReviewedCycle,
  ctx: AuthContext,
) {
  const current = await lockedAction(tx, checks, screen, ctx)
  const { facts, reply } = current
  const decision = await reviewedDecision(tx, checks, current)
  if (decision?.kind !== 'return') changed()
  const now = await publicationTime(tx, checks)
  validateSourceDeadline(facts, now)
  const before = replyFromRow(reply)
  const withdrawn = decision.cause === 'ai_draft_withdrawn'
  const guard = and(
    exactPredecessor(reply),
    eq(replies.publicationAttempts, reply.publicationAttempts),
    reply.publicationLastErrorClass === null
      ? isNull(replies.publicationLastErrorClass)
      : eq(replies.publicationLastErrorClass, reply.publicationLastErrorClass),
  )
  let saved: InternalReply | null = null
  if (withdrawn && reply.publicationState === null && reply.publicationCycle === 0) {
    // Same outcome as the ordinary AI withdrawal. No retained record requires
    // an empty reply when a cycle was never authorized.
    const rows = await tx
      .delete(replies)
      .where(and(eq(replies.organizationId, ctx.organizationId), guard))
      .returning({ id: replies.id })
    if (rows.length !== 1) changed()
  } else {
    const [row] = await tx
      .update(replies)
      .set({
        status: 'draft',
        publicationState: reply.publicationState === null ? null : 'cancelled',
        publicationLastErrorClass: null,
        reconcileDueAt: null,
        submittedInputVersion: null,
        approvedBy: null,
        approvedAt: null,
        submittedAt: null,
        submittedBy: null,
        updatedAt: now,
        ...(withdrawn
          ? {
              ...clearedOrigin,
              originKind: null,
              originSelectionId: null,
              originInputVersion: null,
              text: '',
              replyLanguageTag: null,
              detailBlocks: null,
              authorship: 'human' as const,
              aiGenerated: false,
            }
          : { detailBlocks: returnedDetails(facts, reply) }),
      })
      .where(and(eq(replies.organizationId, ctx.organizationId), guard))
      .returning()
    if (!row || row.stateRevision !== reply.stateRevision + 1) changed()
    saved = row
    if (withdrawn) await endDraftMeasurementAssignment(tx, { before: reply, after: row })
    if (reply.originKind === 'local') await replaceSelection(tx, facts, row, null, now)
  }
  await insertOutboxRow(
    tx,
    reviewReplyPublicationCancelled({
      replyId: before.id,
      reviewId: before.reviewId,
      propertyId: facts.propertyId,
      organizationId: before.organizationId,
      authorId: replyAuthor(before),
      cause: decision.cause,
      occurredAt: now,
    }),
  )
  return {
    status: 'returned',
    withdrawn,
    reply: saved ? await publicSavedReply(tx, facts, saved) : null,
  } as const
}
