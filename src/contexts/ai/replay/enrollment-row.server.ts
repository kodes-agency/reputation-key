import type {
  ReviewAnalysisEnrollmentEvidence,
  ReviewAnalysisEnrollmentFence,
} from './contracts'
import { rowValues } from './row-values.server'

/** A raw `ai_review_analysis_enrollments` row, as `SELECT *` returns it. */
export type EnrollmentRow = Readonly<Record<string, unknown>>

export const enrollmentRowValues = rowValues(
  (field) => `Review Analysis enrollment read an invalid ${field}`,
)

const { safeInteger } = enrollmentRowValues

export function enrollmentState(
  value: unknown,
): ReviewAnalysisEnrollmentEvidence['state'] {
  if (
    value !== 'awaiting_assisted_approval' &&
    value !== 'queued' &&
    value !== 'running' &&
    value !== 'caught_up' &&
    value !== 'superseded' &&
    value !== 'stalled'
  ) {
    throw new Error('Review Analysis enrollment read an invalid state')
  }
  return value
}

export function fenceFromRow(row: EnrollmentRow): ReviewAnalysisEnrollmentFence {
  return {
    authorizationLineageId: String(row.authorization_lineage_id),
    authorizationStateVersion: safeInteger(
      row.authorization_state_version,
      'authorization state version',
      1,
    ),
    sourceEpoch: safeInteger(row.source_epoch, 'source epoch'),
    reviewAnalysisEpoch: safeInteger(
      row.review_analysis_epoch,
      'Review Analysis epoch',
      1,
    ),
    analysisStartSequence: safeInteger(
      row.analysis_start_sequence,
      'analysis start sequence',
    ),
  }
}

export function sameFence(
  left: ReviewAnalysisEnrollmentFence,
  right: ReviewAnalysisEnrollmentFence,
) {
  return (
    left.authorizationLineageId === right.authorizationLineageId &&
    left.authorizationStateVersion === right.authorizationStateVersion &&
    left.sourceEpoch === right.sourceEpoch &&
    left.reviewAnalysisEpoch === right.reviewAnalysisEpoch &&
    left.analysisStartSequence === right.analysisStartSequence
  )
}
