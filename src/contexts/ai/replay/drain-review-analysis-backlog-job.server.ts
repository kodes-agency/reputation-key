import type { Job } from 'bullmq'
import { z } from 'zod/v4'
import { redriveMetadataSchema } from '#/shared/jobs/failure-quarantine'
import type {
  AuthorizeReviewAnalysisScope,
  DrainReviewAnalysisBacklog,
} from './drain-backlog.server'

/**
 * Recurring drain of Review Analysis waiting for the background lane
 * (ADR 0058). A firing runs the pump: it keeps the drain's slots full from the
 * age-staged hand-out for a bounded claim window, then lets the analyses in
 * flight finish, so a long history never fans out into the queue; the
 * admission lanes decide how much actually runs. A firing that lands while a
 * pump is running returns at once. The pump stops claiming when the job's
 * deadline aborts its signal or the worker begins shutting down.
 *
 * The tenant-cross schedule is only the enumeration boundary: each claimed
 * entry's Organization and Property are decided again by `authorizeScope`
 * (capability, suspension, allowlist) before its review is analysed, and job
 * data carries no authority. A policy outage throws from `authorizeScope` and
 * fails the tick for a queue retry.
 */
export const DRAIN_REVIEW_ANALYSIS_BACKLOG_JOB_NAME = 'ai-review-analysis-backlog-drain'

// Empty but for what a quarantine redrive adds. That applies to on-demand or
// legacy dead letters only: a firing of this schedule is never dead-lettered.
const drainJobData = z
  .object({ redriveMetadata: redriveMetadataSchema.optional() })
  .strict()

export type DrainReviewAnalysisBacklogJobDependencies = Readonly<{
  drain: DrainReviewAnalysisBacklog['drain']
  authorizeScope: AuthorizeReviewAnalysisScope
  logger: Readonly<{
    info: (fields: Record<string, unknown>, message: string) => void
  }>
  /** True once the worker has begun shutting down. */
  isClosing?: () => boolean
}>

export const createDrainReviewAnalysisBacklogJobHandler = (
  dependencies: DrainReviewAnalysisBacklogJobDependencies,
): ((job: Job, signal?: AbortSignal) => Promise<void>) => {
  return async (job, signal) => {
    drainJobData.parse(job.data ?? {})
    const outcome = await dependencies.drain({
      authorizeScope: dependencies.authorizeScope,
      ...(signal === undefined ? {} : { signal }),
      ...(dependencies.isClosing === undefined
        ? {}
        : { isClosing: dependencies.isClosing }),
    })
    if (outcome.claimed === 0) return
    dependencies.logger.info(
      { job: DRAIN_REVIEW_ANALYSIS_BACKLOG_JOB_NAME, ...outcome },
      'AI Review Analysis backlog drain completed',
    )
  }
}
