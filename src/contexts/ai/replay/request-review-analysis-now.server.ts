import type { OrganizationId, PropertyId, ReviewId } from '#/shared/domain/ids'
import {
  resolveAiReadGate,
  type AiReadGateDependencies,
} from '../consent/ai-read-gate.server'
import type { AiControlPort } from '../application/ports/ai-control.port'
import type {
  AiReviewAnalysisBacklogPort,
  ReviewAnalysisEnrollmentStorePort,
} from './contracts'
import {
  acceptsReviewAnalysisWork,
  isFeedableEnrollment,
  resolveEnrollmentFeedGate,
} from './enrollment-feed-gate.server'

export type RequestReviewAnalysisNowResult = Readonly<{
  status: 'queued' | 'not_pending' | 'disabled'
}>

export type RequestReviewAnalysisNowDependencies = AiReadGateDependencies &
  Readonly<{
    control: AiControlPort
    backlog: Pick<AiReviewAnalysisBacklogPort, 'hasPendingForReview'>
    enrollments: Pick<
      ReviewAnalysisEnrollmentStorePort,
      'pinRequestedReview' | 'readCurrent'
    >
    /** Hands the review to the worker, which analyses it on the interactive lane. */
    enqueueReviewAnalysisNow: (
      input: Readonly<{
        organizationId: OrganizationId
        propertyId: PropertyId
        reviewId: ReviewId
      }>,
    ) => Promise<void>
    nowEpochMillis: () => number
  }>

/**
 * A manager opened a review whose analysis is still waiting. Ask the worker
 * to analyse that one review ahead of the queue. A review the history replay
 * has not reached yet is pinned first, as stage 0 (ADR 0058): the feed pins
 * a large Property's history newest first and only while its queue is short,
 * so an older review may have nothing in the backlog for hours. The pin makes
 * the feed's own checks first (the enrollment is queued or running, its
 * authorization still matches its fence, provider execution accepts work),
 * and when one refuses nothing is written and the answer is `not_pending`:
 * the review waits for the feed, which pins it once the checks pass. Nothing
 * runs in the request: analysis is worker-only, and the answer only says
 * whether there was anything to hurry. A review already waiting in the
 * backlog is handed over only while the execution controls accept work.
 */
export function createRequestReviewAnalysisNow(
  dependencies: RequestReviewAnalysisNowDependencies,
) {
  return async (
    input: Readonly<{
      organizationId: OrganizationId
      propertyId: PropertyId
      reviewId: ReviewId
    }>,
  ): Promise<RequestReviewAnalysisNowResult> => {
    const gate = await resolveAiReadGate(dependencies, input, 'review_analysis')
    if (gate.status === 'disabled') return { status: 'disabled' }
    if (!(await dependencies.backlog.hasPendingForReview(input))) {
      const current = await dependencies.enrollments.readCurrent(input)
      if (current === null || !isFeedableEnrollment(current)) {
        return { status: 'not_pending' }
      }
      const feed = await resolveEnrollmentFeedGate(
        dependencies.control,
        gate.authorization,
        current.fence,
      )
      if (feed.status !== 'open') return { status: 'not_pending' }
      const pinned = await dependencies.enrollments.pinRequestedReview({
        ...input,
        expectedFence: current.fence,
        occurredAt: new Date(dependencies.nowEpochMillis()),
      })
      if (pinned.status !== 'pinned') return { status: 'not_pending' }
    } else if (!(await acceptsReviewAnalysisWork(dependencies.control))) {
      // The drain does not claim work while a control is stopped, so queueing
      // would only keep the Inbox polling for an analysis that cannot start.
      return { status: 'not_pending' }
    }
    await dependencies.enqueueReviewAnalysisNow(input)
    return { status: 'queued' }
  }
}
