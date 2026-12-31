import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import type { AuthContext } from '#/shared/domain/auth-context'
import {
  replyPublicationAuthorizations,
  replyPublicationAttempts,
  materialReviewRevisions,
} from '#/shared/db/schema/review.schema'
import type { PropertyId, ReviewId } from '#/shared/domain/ids'
import {
  reviewReplySubmitted,
  reviewReplyApproved,
  reviewReplyPublicationRequested,
  reviewReplyPublishFailed,
  reviewReplyUpdated,
} from '../domain/review-events'
import type { Reply } from '../domain/review-types'
import { createAtomicReplyCommandStore } from './reply-command-store.server'
import { replyScopeEffects } from './scope-effects.server'
import type { PublicationChecks } from './publication-proof.server'
import type { CommitReplyEdit } from './reviewed-reply.contracts'

export async function publicationFixture(
  db: Database,
  ctx: AuthContext,
  propertyId: PropertyId,
  reviewId: ReviewId,
  checks: PublicationChecks,
  sourceEpoch = 1,
  authorizeActor: () => Promise<boolean> = async () => true,
) {
  const organizationId = ctx.organizationId
  await db
    .insert(materialReviewRevisions)
    .values({
      organizationId,
      propertyId,
      reviewId,
      sourceEpoch,
      revision: 1,
      normalizationVersion: 'legacy-unverified-v0',
      rating: 5,
    })
    .onConflictDoNothing()
  const store = createAtomicReplyCommandStore(
    db,
    checks.clock,
    authorizeActor,
    replyScopeEffects,
    checks,
  )
  const fence = {
    propertyId,
    sourceEpoch,
    materialReviewRevision: 1,
    baseObservationRevision: 0,
  }
  const named = (reply: Reply) => ({
    reviewId,
    propertyId,
    organizationId,
    userId: ctx.userId,
    replyId: reply.id,
    occurredAt: checks.clock(),
  })
  const intent = (reply: Reply, baseObservationRevision = 0) =>
    reviewReplyPublicationRequested({
      ...named(reply),
      ...fence,
      baseObservationRevision,
      publicationCycle: reply.publicationCycle + 1,
    })
  const proof = (reply: Reply, expectedInputVersion: string) => ({
    actor: ctx,
    expectedInputVersion,
    expectedReply: { id: reply.id, stateRevision: reply.stateRevision },
  })
  const submit = (
    reply: Reply,
    uuid: string,
    metric?: Parameters<typeof store.submitReply>[4],
  ) =>
    store.submitReply(
      reply,
      {
        status: 'pending_approval',
        submittedAt: checks.clock(),
        submittedBy: ctx.userId,
      },
      reviewReplySubmitted(named(reply)),
      checks.clock(),
      metric,
      proof(reply, uuid),
    )
  const approve = (reply: Reply, uuid: string) =>
    store.markPublicationAuthorized(
      reply,
      { status: 'approved' },
      {
        lifecycleEvent: reviewReplyApproved({ ...named(reply), authorId: ctx.userId }),
        publicationIntent: intent(reply),
      },
      checks.clock(),
      proof(reply, uuid),
    )
  const retry = (reply: Reply, uuid: string) =>
    store.markPublicationAuthorized(
      reply,
      { status: 'approved' },
      { lifecycleEvent: null, publicationIntent: intent(reply) },
      checks.clock(),
      proof(reply, uuid),
    )
  const edit = (
    reply: Reply,
    approved: CommitReplyEdit,
    baseObservationRevision = approved.expectedRemovalRevision,
  ) =>
    store.editPublishedReply(reply, {
      text: approved.reviewedResult,
      lifecycleEvent: reviewReplyUpdated(named(reply)),
      publicationIntent: intent(reply, baseObservationRevision),
      reviewed: { actor: ctx, ...approved },
      now: checks.clock(),
    })
  const claim = (reply: Reply, baseObservationRevision = 0) =>
    store.markPublicationSending(
      reply,
      { ...fence, baseObservationRevision, providerOperationKey: randomUUID() },
      checks.clock(),
    )
  const fail = (reply: Reply, ambiguous = false) =>
    store.markPublicationTerminal(
      reply,
      ambiguous ? 'ambiguous' : 'retryable',
      reviewReplyPublishFailed({
        replyId: reply.id,
        reviewId,
        propertyId,
        organizationId,
        authorId: ctx.userId,
        occurredAt: checks.clock(),
        outcome: ambiguous ? 'unconfirmed' : 'not_sent',
      }),
      checks.clock(),
    )
  const cycles = () =>
    db
      .select()
      .from(replyPublicationAuthorizations)
      .where(eq(replyPublicationAuthorizations.reviewId, reviewId))
      .orderBy(replyPublicationAuthorizations.publicationCycle)
  const attempts = () =>
    db
      .select()
      .from(replyPublicationAttempts)
      .where(eq(replyPublicationAttempts.reviewId, reviewId))
      .orderBy(
        replyPublicationAttempts.publicationCycle,
        replyPublicationAttempts.attemptNumber,
      )
  return { submit, approve, retry, claim, fail, cycles, attempts, edit, store }
}
