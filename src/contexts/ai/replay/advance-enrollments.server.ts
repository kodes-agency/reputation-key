import { getAiRuntimeCapability } from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'
import type { OrganizationId, PropertyId } from '#/shared/domain/ids'
import type { LoggerPort } from '#/shared/domain/logger.port'
import { AI_PROVIDER_DEPLOYMENT_PROFILE } from '#/shared/ai-operation/ai-operation-profiles'
import type { AiAuthorizationPort } from '../consent/ai-authorization.port.server'
import type { AiControlPort } from '../application/ports/ai-control.port'
import type {
  ReviewAnalysisEnrollmentFence,
  ReviewAnalysisEnrollmentHead,
  ReviewAnalysisEnrollmentReconcileResult,
  ReviewAnalysisEnrollmentStorePort,
} from './contracts'
import type {
  AiReviewAnalysisReopenPort,
  AiReviewAnalysisReopenResult,
} from './contracts'
import {
  AI_REVIEW_ANALYSIS_ENROLLMENT_PAGES_PER_ADVANCE,
  AI_REVIEW_ANALYSIS_REPLAY_PAGE_SIZE,
} from './contracts'
import { resolveAiExecutionStopFence } from '../application/ai-workflow-support'
import { createEnrollmentSweepCursor } from './enrollment-sweep-cursor.server'

/** Enrollment heads visited per recovery tick. */
export const AI_REVIEW_ANALYSIS_ENROLLMENT_SWEEP_BATCH_SIZE = 50
/** Abandoned analyses reopened per recovery tick; the rest wait for the next. */
const AI_REVIEW_ANALYSIS_REOPEN_BATCH_SIZE = 50

export type AdvanceReviewAnalysisEnrollmentSweepResult = Readonly<{
  enrollmentsVisited: number
  runtimeBlocked: number
  replaysStarted: number
  revisionsPinned: number
  waitingForReplay: number
  enrollmentsCaughtUp: number
  enrollmentsSuperseded: number
  enrollmentsStalled: number
  /** Enrollments whose advance threw; each is visited again by the next tick. */
  enrollmentsFailed: number
  batchFull: boolean
  /** Reviews queued again after their analysis was abandoned by a transient failure. */
  analysesReopened: number
  /** Reviews abandoned again after every reopen: settled as not analysable. */
  analysesLeftUnanalysed: number
}>

/** What advancing one enrollment did. */
export type ReviewAnalysisEnrollmentAdvance =
  /** The authorization moved past the enrollment's fence; `marked` when this call retired it. */
  | Readonly<{ status: 'fence_moved'; marked: boolean }>
  /** Provider execution is dark, so the intent stays queued. */
  | Readonly<{ status: 'runtime_blocked' }>
  /** The Property has no queued or running enrollment. */
  | Readonly<{ status: 'not_actionable' }>
  /** The worker began closing before the first page, so nothing was done. */
  | Readonly<{ status: 'stopped' }>
  | ReviewAnalysisEnrollmentReconcileResult

/**
 * How a caller tells the loops the worker is shutting down. Either one stops
 * new work: the enrollment or page in progress finishes and commits, and the
 * next waits for a later tick.
 */
export type AdvanceReviewAnalysisEnrollmentStop = Readonly<{
  signal?: AbortSignal
  isClosing?: () => boolean
}>

function isStopping(stop: AdvanceReviewAnalysisEnrollmentStop | undefined): boolean {
  return stop?.signal?.aborted === true || stop?.isClosing?.() === true
}

export type AdvanceReviewAnalysisEnrollments = Readonly<{
  sweep: (
    stop?: AdvanceReviewAnalysisEnrollmentStop,
  ) => Promise<AdvanceReviewAnalysisEnrollmentSweepResult>
  /**
   * Advance one Property's current enrollment now rather than at the next
   * sweep: open its replay as soon as the intent is committed, and record it
   * caught up as soon as its last replayed review settles. The checks are the
   * sweep's own; the sweep stays the recovery path.
   */
  advanceProperty: (
    input: Readonly<{ organizationId: OrganizationId; propertyId: PropertyId }>,
    stop?: AdvanceReviewAnalysisEnrollmentStop,
  ) => Promise<ReviewAnalysisEnrollmentAdvance>
}>

export type AdvanceReviewAnalysisEnrollmentDependencies = Readonly<{
  authorization: AiAuthorizationPort
  control: AiControlPort
  enrollments: ReviewAnalysisEnrollmentStorePort
  reopen: AiReviewAnalysisReopenPort
  nowEpochMillis: () => number
  rebuildProfiles?: () => Promise<void>
  /**
   * Records an enrollment whose advance threw. Optional so existing
   * constructions keep working; without it the failure is only counted.
   */
  logger?: Pick<LoggerPort, 'warn'>
}>

type EnrollmentTarget = Pick<
  ReviewAnalysisEnrollmentHead,
  'id' | 'organizationId' | 'propertyId' | 'fence'
>

function matchesFence(
  authorization: NonNullable<
    Awaited<ReturnType<AiAuthorizationPort['readMerchantAuthorization']>>
  >,
  fence: ReviewAnalysisEnrollmentFence,
): boolean {
  return (
    authorization.state === 'enabled' &&
    authorization.capabilities.includes('review_analysis') &&
    authorization.authorizationLineageId === fence.authorizationLineageId &&
    authorization.stateVersion === fence.authorizationStateVersion &&
    authorization.authorizedSourceEpoch === fence.sourceEpoch &&
    authorization.capabilityEpochs.review_analysis.epoch === fence.reviewAnalysisEpoch &&
    authorization.reviewAnalysisStartSequence === fence.analysisStartSequence
  )
}

function supersessionReason(
  authorization: Awaited<ReturnType<AiAuthorizationPort['readMerchantAuthorization']>>,
  target: EnrollmentTarget,
): 'authorization_changed' | 'source_epoch_changed' | null {
  if (authorization === null) return 'authorization_changed'
  if (authorization.authorizedSourceEpoch !== target.fence.sourceEpoch) {
    return 'source_epoch_changed'
  }
  return matchesFence(authorization, target.fence) ? null : 'authorization_changed'
}

function stoppedSweepResult(): AdvanceReviewAnalysisEnrollmentSweepResult {
  return {
    enrollmentsVisited: 0,
    runtimeBlocked: 0,
    replaysStarted: 0,
    revisionsPinned: 0,
    waitingForReplay: 0,
    enrollmentsCaughtUp: 0,
    enrollmentsSuperseded: 0,
    enrollmentsStalled: 0,
    enrollmentsFailed: 0,
    batchFull: false,
    analysesReopened: 0,
    analysesLeftUnanalysed: 0,
  }
}

/**
 * Advance durable first-enablement intents without making the intent itself an
 * activation switch. The exact global/provider/capability control triple must
 * already be accepting before a replay run can open. A dark runtime therefore
 * leaves the durable intent queued and produces no provider-bound event.
 */
export function createAdvanceReviewAnalysisEnrollments(
  dependencies: AdvanceReviewAnalysisEnrollmentDependencies,
): AdvanceReviewAnalysisEnrollments {
  async function advance(
    target: EnrollmentTarget,
    stop?: AdvanceReviewAnalysisEnrollmentStop,
  ): Promise<ReviewAnalysisEnrollmentAdvance> {
    const authorization = await dependencies.authorization.readMerchantAuthorization({
      organizationId: target.organizationId,
      propertyId: target.propertyId,
    })
    // The lifecycle event will carry an unchanged analysis epoch's enrollment
    // forward to the new state-version fence. Until then, refuse replay without
    // retiring its progress; a sweep can race that event after re-consent.
    if (
      authorization !== null &&
      authorization.stateVersion > target.fence.authorizationStateVersion &&
      matchesFence(authorization, {
        ...target.fence,
        authorizationStateVersion: authorization.stateVersion,
      })
    ) {
      return { status: 'runtime_blocked' }
    }
    const moved = supersessionReason(authorization, target)
    if (moved !== null) {
      const marked = await dependencies.enrollments.markSuperseded({
        enrollmentId: target.id,
        organizationId: target.organizationId,
        expectedFence: target.fence,
        reason: moved,
        occurredAt: new Date(dependencies.nowEpochMillis()),
      })
      return { status: 'fence_moved', marked }
    }

    const stopFence = await resolveAiExecutionStopFence(dependencies.control, {
      providerDeploymentProfileVersion:
        getAiRuntimeCapability('review_analysis').providerDeploymentProfileVersion,
      capability: 'review_analysis',
    })
    if (stopFence === null) return { status: 'runtime_blocked' }

    return feed(target, stop)
  }

  /**
   * Pin history page after page, each in its own transaction, so the drain
   * is fed faster than one page a call. It stops at a short page (nothing is
   * left to pin), when the store answers anything but a pinned page (the
   * Property's queue reached the low-water mark, or the enrollment moved on),
   * or at the per-advance cap, which bounds a call however far the queue is
   * from the mark. The next advance carries on. Once the worker is closing no
   * new page starts; a page in progress has committed by then.
   */
  async function feed(
    target: EnrollmentTarget,
    stop?: AdvanceReviewAnalysisEnrollmentStop,
  ): Promise<ReviewAnalysisEnrollmentAdvance> {
    let runId: string | null = null
    let pinnedRevisionCount = 0
    for (
      let page = 0;
      page < AI_REVIEW_ANALYSIS_ENROLLMENT_PAGES_PER_ADVANCE;
      page += 1
    ) {
      if (isStopping(stop)) break
      const result = await dependencies.enrollments.reconcile({
        enrollmentId: target.id,
        organizationId: target.organizationId,
        expectedFence: target.fence,
        // Enrollment ids are UUIDs and are content-free. Reusing the durable
        // authority id makes every replay generation traceable without
        // introducing a non-recoverable random correlation in the sweep.
        correlationId: target.id,
        occurredAt: new Date(dependencies.nowEpochMillis()),
        alreadyPinnedRevisionCount: pinnedRevisionCount,
      })
      if (result.status !== 'replay_started') {
        // Pages already pinned are the outcome; the next advance sees the rest.
        if (runId === null) return result
        break
      }
      runId = result.runId
      pinnedRevisionCount += result.pinnedRevisionCount
      if (result.pinnedRevisionCount < AI_REVIEW_ANALYSIS_REPLAY_PAGE_SIZE) break
    }
    if (runId === null) return { status: 'stopped' }
    return { status: 'replay_started', runId, pinnedRevisionCount }
  }

  /**
   * Advances one enrollment, or answers null after logging why it could not.
   * Every step is idempotent and the enrollment stays actionable, so the next
   * tick retries it. Identifiers only (AI invariant 12): the shared logger
   * reduces an Error to its name and code, and a thrown value that is not an
   * Error is left out.
   */
  async function advanceIsolated(
    target: EnrollmentTarget,
    stop?: AdvanceReviewAnalysisEnrollmentStop,
  ): Promise<ReviewAnalysisEnrollmentAdvance | null> {
    try {
      return await advance(target, stop)
    } catch (error) {
      dependencies.logger?.warn(
        {
          ...(error instanceof Error ? { err: error } : {}),
          enrollmentId: target.id,
          organizationId: target.organizationId,
          propertyId: target.propertyId,
        },
        'AI review analysis enrollment advance failed',
      )
      return null
    }
  }

  /**
   * The safety net under exhaustive coverage (ADR 0058): a review settled
   * without an analysis because its operation gave up on a transient failure
   * is queued again. Only while provider execution accepts work: under a dark
   * runtime the reopened review could only wait in the backlog, so it waits
   * here, without a fresh sequence, until there is something to run it.
   */
  async function reopenAbandoned(): Promise<AiReviewAnalysisReopenResult> {
    const stopFence = await resolveAiExecutionStopFence(dependencies.control, {
      providerDeploymentProfileVersion: AI_PROVIDER_DEPLOYMENT_PROFILE.profileVersion,
      capability: 'review_analysis',
    })
    if (stopFence === null) return { reopened: 0, leftUnanalysed: 0 }
    return dependencies.reopen.reopenAbandoned({
      limit: AI_REVIEW_ANALYSIS_REOPEN_BATCH_SIZE,
      occurredAt: new Date(dependencies.nowEpochMillis()),
    })
  }

  async function rebuildProfilesIsolated(): Promise<void> {
    try {
      await dependencies.rebuildProfiles?.()
    } catch (error) {
      dependencies.logger?.warn(
        error instanceof Error ? { err: error } : {},
        'AI profile rebuild failed',
      )
    }
  }

  // One rotation per sweep instance, which the application builds once.
  const sweepCursor = createEnrollmentSweepCursor(
    (limit, after) => dependencies.enrollments.listActionable(limit, after),
    AI_REVIEW_ANALYSIS_ENROLLMENT_SWEEP_BATCH_SIZE,
  )

  return {
    async sweep(stop) {
      // Closing already: take no page, so the next worker's tick rotates from
      // the same place.
      if (isStopping(stop)) return stoppedSweepResult()
      const heads = await sweepCursor.nextPage()
      const counts = {
        enrollmentsVisited: 0,
        runtimeBlocked: 0,
        replaysStarted: 0,
        revisionsPinned: 0,
        waitingForReplay: 0,
        enrollmentsCaughtUp: 0,
        enrollmentsSuperseded: 0,
        enrollmentsStalled: 0,
        enrollmentsFailed: 0,
        batchFull: heads.length === AI_REVIEW_ANALYSIS_ENROLLMENT_SWEEP_BATCH_SIZE,
      }

      for (const [index, head] of heads.entries()) {
        // Between enrollments only: the one in progress always finishes. The
        // cursor already moved past this page, so hand back what was not visited.
        if (isStopping(stop)) {
          sweepCursor.giveBack(heads, index)
          break
        }
        counts.enrollmentsVisited += 1
        // One that cannot be advanced must not stop the enrollments after it,
        // nor the reopen pass below; the next tick resumes past this page.
        const result = await advanceIsolated(head, stop)
        if (result === null) {
          counts.enrollmentsFailed += 1
          continue
        }
        // The stop landed before this enrollment did any work: it was not
        // visited, so give it back with the rest of the page.
        if (result.status === 'stopped') {
          counts.enrollmentsVisited -= 1
          sweepCursor.giveBack(heads, index)
          break
        }
        switch (result.status) {
          case 'fence_moved':
            if (result.marked) counts.enrollmentsSuperseded += 1
            break
          case 'runtime_blocked':
            counts.runtimeBlocked += 1
            break
          case 'not_actionable':
          case 'awaiting_assisted_approval':
            // `listActionable` excludes both. Preserve the explicit outcome
            // defensively if approval is concurrently invalidated.
            break
          case 'waiting_for_replay':
            counts.waitingForReplay += 1
            break
          case 'replay_started':
            counts.replaysStarted += 1
            counts.revisionsPinned += result.pinnedRevisionCount
            break
          case 'caught_up':
            counts.enrollmentsCaughtUp += 1
            break
          case 'superseded':
            counts.enrollmentsSuperseded += 1
            break
          case 'stalled':
            counts.enrollmentsStalled += 1
            break
        }
      }

      // A closing worker leaves the rebuild and the reopen pass to the next tick.
      if (isStopping(stop))
        return { ...counts, analysesReopened: 0, analysesLeftUnanalysed: 0 }

      // After the enrollments, so a failing or slow rebuild cannot hold them
      // back; a failure waits for the next tick.
      await rebuildProfilesIsolated()

      // After the enrollments, so a failing reopen pass cannot hold them back.
      const reopened = await reopenAbandoned()
      return {
        ...counts,
        analysesReopened: reopened.reopened,
        analysesLeftUnanalysed: reopened.leftUnanalysed,
      }
    },

    async advanceProperty(input, stop) {
      const current = await dependencies.enrollments.readCurrent(input)
      if (
        current === null ||
        (current.state !== 'queued' && current.state !== 'running')
      ) {
        return { status: 'not_actionable' }
      }
      return advance(current, stop)
    },
  }
}
