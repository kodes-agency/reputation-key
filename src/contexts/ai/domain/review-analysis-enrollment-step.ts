/**
 * What one advance of a queued or running first-enablement enrollment does
 * next, decided from plain reads before any lock:
 *
 * - `pin`: pin the next page of history under the Property fence.
 * - `wait`: nothing to do now. The Property's analysis queue is full enough,
 *   or the replayed reviews are still in it.
 * - `verify`: a running replay pinned everything and the queue is empty, so
 *   its evidence may show it caught up.
 * - `settle`: a queued enrollment with nothing to pin. Its population was
 *   empty when last counted; the fenced step counts it again and either
 *   catches it up or pins what has appeared since.
 */
export type ReviewAnalysisEnrollmentStep = 'pin' | 'wait' | 'verify' | 'settle'

export function planReviewAnalysisEnrollmentStep(
  input: Readonly<{
    state: 'queued' | 'running'
    snapshotRevisionCount: number
    enrolledRevisionCount: number
    /** Queued and claimed analyses of the Property, counted up to `lowWater`. */
    queueDepth: number
    /**
     * Revisions this advance pinned already. They reach the queue only after
     * the outbox relay delivers them, so the depth cannot show them yet.
     */
    alreadyPinnedRevisionCount: number
    /** The queue depth from which pinning waits for the queue to drain. */
    lowWater: number
  }>,
): ReviewAnalysisEnrollmentStep {
  if (input.enrolledRevisionCount < input.snapshotRevisionCount) {
    return input.queueDepth + input.alreadyPinnedRevisionCount < input.lowWater
      ? 'pin'
      : 'wait'
  }
  if (input.state === 'queued') return 'settle'
  return input.queueDepth === 0 ? 'verify' : 'wait'
}
