import type { OrganizationId, PropertyId, ReviewId } from '#/shared/domain/ids'
import {
  resolveAiReadGate,
  type AiReadGateDependencies,
} from '../consent/ai-read-gate.server'
import type {
  AiReviewAnalysisBacklogPort,
  ReviewAnalysisEnrollmentStorePort,
} from './contracts'

export type RequestReviewAnalysisNowResult = Readonly<{
  status: 'queued' | 'not_pending' | 'disabled'
}>

export type RequestReviewAnalysisNowDependencies = AiReadGateDependencies &
  Readonly<{
    backlog: Pick<AiReviewAnalysisBacklogPort, 'hasPendingForReview'>
    enrollments: Pick<ReviewAnalysisEnrollmentStorePort, 'pinRequestedReview'>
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
 * so an older review may have nothing in the backlog for hours. Nothing runs
 * in the request: analysis is worker-only, and the answer only says whether
 * there was anything to hurry.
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
      const pinned = await dependencies.enrollments.pinRequestedReview({
        ...input,
        occurredAt: new Date(dependencies.nowEpochMillis()),
      })
      if (pinned.status !== 'pinned') return { status: 'not_pending' }
    }
    await dependencies.enqueueReviewAnalysisNow(input)
    return { status: 'queued' }
  }
}
