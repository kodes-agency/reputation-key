// Targeted Google reply reconciliation. This path never publishes. A provider
// read is recorded through the single observation authority, which alone may
// confirm an exact current attempted reply as published.

import { translatedGoogleReviewApi } from '../sync/google-review-api-error.server'
import type { ReplyRepository } from '../replies/reply-repository.port.server'
import type { ReviewRepository } from '../reviews/review-repository.port.server'
import {
  PRIORITY_REVIEW_READ,
  type GoogleReviewApiPort,
} from '../sync/google-review-api.port.server'
import type { GoogleReplyObservationStore } from './google-reply-observation-store.port.server'
import type { OrganizationId, ReplyId } from '#/shared/domain/ids'
import type { ReviewError } from '../domain/review-errors'
import { reviewError } from '../domain/review-errors'
import { ok, err, type Result } from '#/shared/domain'
import { sha256Hex } from '#/shared/domain/sha256'
import { contentExpiresAtFromFetch } from '#/shared/domain/source-content-policy'
import { googleReplyTextDigest } from '../domain/google-reply-observation'
import type { LoggerPort } from '#/shared/domain/logger.port'
import { reportReplyReadback } from './reply-readback-report.server'

export type ReconcileReplyPublicationDeps = Readonly<{
  replyRepo: ReplyRepository
  reviewRepo: ReviewRepository
  googleReviewApi: GoogleReviewApiPort
  observationStore: GoogleReplyObservationStore
  clock: () => Date
  /** The read-back line about Google's moderation of the reply (logs only). */
  logger: Pick<LoggerPort, 'info'>
}>

export type ReconcileReplyPublicationInput = Readonly<{
  replyId: ReplyId
  organizationId: OrganizationId
}>

export type ReconcilePublicationOutcome = Readonly<{
  /**
   * `unreadable`: Google answered, but the read can neither confirm nor rule out
   * this attempt. Callers treat it like a failed read (check again later); it is
   * never evidence that the reply is absent. `diverged` stays in the union for
   * callers that name it, but this use case reports that resolution as
   * `unreadable` (see below).
   *
   * `earlier_publication_live`: Google still shows the reply this one was
   * written over, RepKey's own earlier publication. The edit's echo has not
   * arrived; nothing was recorded and nothing decided. Callers wait as they do
   * for an absent echo.
   */
  outcome:
    | 'confirmed_on_google'
    | 'external_current_live'
    | 'diverged'
    | 'absent'
    | 'provider_review_missing'
    | 'unreadable'
    | 'earlier_publication_live'
  /** Content-free cause of an `unreadable` outcome, for the caller's log line. */
  reason?: 'reply_unreadable' | 'whitespace_only_difference'
}>

function isReconciliableReply(status: string, publicationState: string | null): boolean {
  return (
    (status === 'approved' &&
      (publicationState === 'sending' || publicationState === 'pending_observation')) ||
    (status === 'publish_failed' &&
      (publicationState === 'ambiguous' || publicationState === 'terminal'))
  )
}

export const reconcileReplyPublication =
  (deps: ReconcileReplyPublicationDeps) =>
  async (
    input: ReconcileReplyPublicationInput,
  ): Promise<Result<ReconcilePublicationOutcome, ReviewError>> => {
    const reply = await deps.replyRepo.findById(input.replyId, input.organizationId)
    if (!reply) return err(reviewError('reply_not_found', 'Reply not found'))
    if (!isReconciliableReply(reply.status, reply.publicationState)) {
      return err(
        reviewError(
          'invalid_transition',
          'Only provider-pending or uncertain replies need publication reconciliation',
        ),
      )
    }
    if (reply.publicationCycle < 1 || reply.publicationAttempts < 1) {
      return err(
        reviewError(
          'invalid_transition',
          'Publication reconciliation requires an exact provider attempt',
        ),
      )
    }

    const review = await deps.reviewRepo.findById(reply.reviewId, input.organizationId)
    if (!review) {
      return err(reviewError('review_not_found', 'Review not found for reply'))
    }
    if (!review.googleConnectionId || !review.externalLocationId || !review.externalId) {
      return ok({ outcome: 'provider_review_missing' })
    }

    let result
    try {
      result = await translatedGoogleReviewApi(deps.googleReviewApi).getReview({
        organizationId: input.organizationId,
        propertyId: review.propertyId,
        connectionId: review.googleConnectionId,
        sourceEpoch: review.sourceEpoch,
        locationName: review.externalLocationId,
        reviewName: `${review.externalLocationId}/reviews/${review.externalId}`,
        lane: PRIORITY_REVIEW_READ,
      })
    } catch (cause: unknown) {
      return err(
        reviewError('sync_failed', 'Failed to re-read provider reply state', {
          cause: cause instanceof Error ? cause.message : String(cause),
        }),
      )
    }
    // A 404 for the Review is source-lifecycle evidence, not proof that the
    // reply alone is absent. Do not synthesize a deletion observation here.
    if (result.status === 'not_found') {
      return ok({ outcome: 'provider_review_missing' })
    }
    // Google's moderation of the reply is recorded in the log only: nothing
    // below reads it, so a PENDING or REJECTED reply is decided exactly as it
    // was before the field was parsed.
    reportReplyReadback(deps.logger, {
      source: 'reconcile_sweep',
      reply,
      observedText: result.review.replyText,
      moderation: result.review.replyModeration,
    })
    // Google shows a reply whose original text could not be recovered (a
    // translation-only envelope, google-review-comment.ts). Recording it would
    // write `absent` - a false provider fact that the observation authority
    // treats as a deletion and that ends a legacy uncertain send
    // (google-reply-observation-store.server.ts settleLegacyUnattributedAttempt). Record
    // nothing, so the attempt stays exactly as uncertain as it was.
    if (result.review.replyUnreadable === true) {
      return ok({ outcome: 'unreadable', reason: 'reply_unreadable' })
    }

    // Generations order acquired provider responses, not request starts. A
    // slower earlier request must therefore allocate only after its response
    // arrives, so it cannot overwrite truth acquired by a later request.
    const readGeneration = await deps.observationStore.allocateReadGeneration()
    const observedAt = deps.clock()

    const observation = await deps.observationStore.record({
      organizationId: input.organizationId,
      propertyId: review.propertyId,
      reviewId: review.id,
      sourceEpoch: review.sourceEpoch,
      materialReviewRevision: review.sourceRevision,
      observationKey: sha256Hex(
        [
          'targeted-reply-reconciliation-v1',
          `review:${String(review.id)}`,
          `publication-cycle:${String(reply.publicationCycle)}`,
          `source-epoch:${String(review.sourceEpoch)}`,
          `material-review-revision:${String(review.sourceRevision)}`,
          `attempt:${String(reply.publicationAttempts)}`,
          `read-generation:${String(readGeneration)}`,
          `provider-updated-at:${result.review.replyUpdatedAt?.toISOString() ?? 'absent'}`,
          result.review.replyText === null
            ? 'reply-state:absent'
            : `reply-state:live:${googleReplyTextDigest(result.review.replyText)}`,
        ].join('\0'),
      ),
      source: 'targeted_reconciliation',
      publicationTarget: {
        replyId: reply.id,
        publicationCycle: reply.publicationCycle,
        attemptNumber: reply.publicationAttempts,
      },
      readGeneration,
      observedText: result.review.replyText,
      providerUpdatedAt: result.review.replyUpdatedAt,
      observedAt,
      contentExpiresAt: contentExpiresAtFromFetch(observedAt),
    })

    // `diverged` is the observation authority's answer for live text that
    // differs from this in-flight attempt only by whitespace
    // (google-reply-observation.ts): not RepKey's exact write, not another
    // author's reply. The attempt is untouched, so the check decided nothing.
    if (observation.resolution === 'diverged') {
      return ok({ outcome: 'unreadable', reason: 'whitespace_only_difference' })
    }
    // `earlier_publication_live` passes through under its own name: the reply
    // an edit was written over is not `unchanged` live text, which is reported
    // below as another author's reply.
    const outcome =
      observation.resolution === 'unchanged'
        ? result.review.replyText === null
          ? ('absent' as const)
          : ('external_current_live' as const)
        : observation.resolution
    return ok({ outcome })
  }

export type ReconcileReplyPublication = ReturnType<typeof reconcileReplyPublication>
