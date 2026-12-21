import type { ReplyLibraryRetirementRun } from '#/shared/db/retention/reply-library-retirement'
import type { ReplyLibraryRetirementInspection } from '#/shared/db/retention/reply-library-retirement-inspection'
import type { RestoreLibraryRetirementBinding } from '#/shared/ops/restore-verify'

export type ReviewLifecycleRecoveryExecutionState =
  | 'applying'
  | 'lifecycle_applied'
  | 'completed'

export type ReviewLifecycleRecoveryExecutionIdentity = Readonly<{
  recoveryRunId: string
  recoveryGeneration: number
  approvalId: string
  approvalBundleSha256: string
}>

export type ReviewLifecycleRecoveryExecutionProgress = Readonly<{
  state: Exclude<ReviewLifecycleRecoveryExecutionState, 'completed'>
  reportExpired: number
  checkpoint: Readonly<{ createdAt: Date; reviewId: string }> | null
  pages: number
  scanned: number
  rowsRedacted: number
  legacyGoogleRepliesReconciled: number
}>

export type ReviewLifecycleRecoveryExecutionAuthorityInput =
  ReviewLifecycleRecoveryExecutionIdentity &
    Readonly<{
      state: 'applying'
      approverIdentity: string
      approvalKeyId: string
      approvedAt: Date
      expiresAt: Date
      releaseSha: string
      releaseManifestSha256: string
      restorePointAt: Date
      restoreDatabaseServiceName: string
      railwayProjectId: string | null
      railwayEnvironmentId: string | null
      evaluatedAt: Date
      sourcePolicyVersion: number
      retentionPolicyVersion: number
      policySha256: string
      reportSha256: string
      operatorId: string
      correlationId: string
    }>

export type BeginReviewLifecycleRecoveryExecutionInput =
  ReviewLifecycleRecoveryExecutionAuthorityInput & Readonly<{ reportExpired: number }>

export type ReplyInputRecovery = ReviewLifecycleRecoveryExecutionIdentity &
  Readonly<{ recoveryCompletedAt: Date }>
/** How the restore's library retirement step ended; decides the completion check. */
export type ReplyLibraryRetirementCompletion = 'inactive' | 'certified'

export interface ReviewLifecycleRecoveryExecutionStore {
  /**
   * The shared retirement pass under this recovery's admission: every
   * transaction re-locks and re-checks the exact admitted run first. The clock
   * is the recovery worker's injected one.
   */
  retireLibraryLinks(
    input: ReplyInputRecovery &
      Readonly<{ binding: RestoreLibraryRetirementBinding; clock: () => Date }>,
  ): Promise<ReplyLibraryRetirementRun>
  /** The independent count only, under the same admission. Never writes. */
  inspectLibraryRetirement(
    input: ReplyInputRecovery,
  ): Promise<ReplyLibraryRetirementInspection>
  rotateReplyInputs(
    input: ReplyInputRecovery,
  ): Promise<
    Readonly<{ runId: string; generation: number; scanned: number; rotated: number }>
  >
  /** Load the frozen binding of unfinished work so a new invocation can resume it. */
  loadActive(): Promise<ReviewLifecycleRecoveryExecutionAuthorityInput | null>
  /** Return only an exact resumable recovery receipt; never creates authority. */
  resume(
    input: ReviewLifecycleRecoveryExecutionAuthorityInput,
  ): Promise<ReviewLifecycleRecoveryExecutionProgress | null>
  /** Reserve or resume the exact recovery tuple; completed approvals are refused. */
  begin(
    input: BeginReviewLifecycleRecoveryExecutionInput,
  ): Promise<ReviewLifecycleRecoveryExecutionProgress & Readonly<{ resumed: boolean }>>
  complete(
    input: ReviewLifecycleRecoveryExecutionIdentity &
      Readonly<{
        recoveryCompletedAt: Date
        recoveryReplayed: boolean
        /** `certified` repeats the independent zero count in the completion transaction. */
        libraryRetirement: ReplyLibraryRetirementCompletion
      }>,
  ): Promise<void>
  fail(
    input: ReviewLifecycleRecoveryExecutionIdentity & Readonly<{ errorCode: string }>,
  ): Promise<void>
}
