// Unconditional queue seam for exhaustive Review Analysis enrollment recovery.
//
// First enablement records a durable, revision-pinned enrollment intent. The
// owning AI use case rechecks the exact authorization lineage, source epoch,
// capability epoch, and current global/provider/capability controls before it
// can open a replay. Keeping this recovery tick unconditional therefore does
// not turn the scheduler into an activation switch: a dark runtime leaves the
// intent queued and returns a content-free `runtimeBlocked` count.
//
// One tick visits at most the application-owned batch limit. The sweep rotates
// through the actionable enrollments, so a full batch is normal while there are
// more than one page of them: the next one-minute recurrence (`every:60000`)
// continues the rotation, and the tick logs its usual completion line with
// `batchFull` in the fields. Only a failed enrollment raises the line to warn.
// This seam deliberately has no continuation enqueue, so sustained backlog
// cannot create an unbounded queue fan-out.

import type { Job } from 'bullmq'
import type { LoggerPort } from '#/shared/domain/logger.port'
import { trace } from '#/shared/observability/trace'

export const JOB_NAME = 'ai-review-analysis-enrollment-sweep' as const

const COMPLETION_MESSAGE = 'AI Review Analysis enrollment sweep completed'

/**
 * Declared structurally because shared jobs must not import an owning context.
 * Bootstrap supplies the AI use case; the queue seam observes counts only.
 */
type AiReviewAnalysisEnrollmentSweepOutcome = Readonly<{
  enrollmentsVisited: number
  runtimeBlocked: number
  replaysStarted: number
  revisionsPinned: number
  waitingForReplay: number
  enrollmentsCaughtUp: number
  enrollmentsSuperseded: number
  enrollmentsStalled: number
  enrollmentsFailed: number
  batchFull: boolean
  /** Abandoned analyses queued again (ADR 0058). */
  analysesReopened: number
  /** Abandoned analyses that used every reopen and stay unanalysed. */
  analysesLeftUnanalysed: number
}>

type AiReviewAnalysisEnrollmentSweepDependencies = Readonly<{
  sweep: (stop?: {
    signal?: AbortSignal
    isClosing?: () => boolean
  }) => Promise<AiReviewAnalysisEnrollmentSweepOutcome>
  logger: Pick<LoggerPort, 'info' | 'warn'>
  /** True once the worker has begun shutting down; the sweep starts no new enrollment. */
  isClosing?: () => boolean
}>

export const createAiReviewAnalysisEnrollmentSweepHandler =
  (dependencies: AiReviewAnalysisEnrollmentSweepDependencies) =>
  async (_job: Job, signal?: AbortSignal): Promise<void> =>
    trace(`job.${JOB_NAME}`, async () => {
      const outcome = await dependencies.sweep({
        ...(signal === undefined ? {} : { signal }),
        ...(dependencies.isClosing === undefined
          ? {}
          : { isClosing: dependencies.isClosing }),
      })
      const fields = { job: JOB_NAME, ...outcome }

      // A failed enrollment is swallowed so the others and the reopen pass still
      // run, which leaves this line as the only signal that one keeps failing.
      if (outcome.enrollmentsFailed > 0) {
        dependencies.logger.warn(fields, COMPLETION_MESSAGE)
        return
      }

      dependencies.logger.info(fields, COMPLETION_MESSAGE)
    })
