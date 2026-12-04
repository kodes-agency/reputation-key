import { eraseRetiredDerivatives } from './ai-review-analysis-erasure.server'
import { preserveAnalysisEnrollment } from './consent-refresh.server'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { aiReviewAnalysisEnrollments, eventConsumerReceipts } from '#/shared/db/schema'
import { organizationId, propertyId } from '#/shared/domain/ids'
import { AI_PROVIDER_DEPLOYMENT_PROFILE } from '#/shared/ai-operation/ai-operation-profiles'
import type {
  AiAuthorizationLifecycleApplyResult,
  AiAuthorizationLifecycleTrigger,
  ReviewAnalysisEnrollmentEvidence,
  ReviewAnalysisEnrollmentFence,
  ReviewAnalysisEnrollmentStorePort,
} from './contracts'
import { AI_REVIEW_ANALYSIS_ENROLLMENT_SAFETY_CEILING } from './contracts'
import { eligibleRevisionSnapshot } from './enrollment-candidates.server'
import { lockPropertyForAuthorizationChange } from '../analysis/review-analysis-property-fence.server'
import {
  enrollmentRowValues,
  enrollmentState as state,
  fenceFromRow,
  sameFence,
} from './enrollment-row.server'
import { pinRequestedReview, reconcileEnrollment } from './enrollment-reconcile.server'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
type Row = Readonly<Record<string, unknown>>

const CONSUMER_NAME = 'ai.enroll-review-analysis'

const { safeInteger, epochMillis } = enrollmentRowValues

function nullableInteger(value: unknown, field: string): number | null {
  return value === null || value === undefined ? null : safeInteger(value, field)
}

function nullableEpochMillis(value: unknown, field: string): number | null {
  return value === null || value === undefined ? null : epochMillis(value, field)
}

function mapEvidence(row: Row): ReviewAnalysisEnrollmentEvidence {
  const approvalPresent = row.assisted_approved_at !== null
  return {
    id: String(row.id),
    organizationId: organizationId(String(row.organization_id)),
    propertyId: propertyId(String(row.property_id)),
    fence: fenceFromRow(row),
    state: state(row.state),
    triggerEventEnvelopeId: String(row.trigger_event_envelope_id),
    snapshotRevisionCount: safeInteger(
      row.snapshot_revision_count,
      'snapshot revision count',
    ),
    snapshotRevisionSetDigest: String(row.snapshot_revision_set_digest),
    snapshotCapturedAtEpochMillis: epochMillis(
      row.snapshot_captured_at,
      'snapshot capture time',
    ),
    safetyCeiling: safeInteger(row.safety_ceiling, 'safety ceiling', 1),
    assistedApprovalRequired: row.assisted_approval_required === true,
    assistedApproval: approvalPresent
      ? {
          approvedAtEpochMillis: epochMillis(row.assisted_approved_at, 'approval time'),
          approvedByOperatorId: String(row.assisted_approved_by),
          approvalEvidenceDigest: String(row.assisted_approval_evidence_digest),
          correlationId: String(row.assisted_approval_correlation_id),
        }
      : null,
    enrolledRevisionCount: safeInteger(
      row.enrolled_revision_count,
      'enrolled revision count',
    ),
    caughtUpEligibleRevisionCount: nullableInteger(
      row.caught_up_eligible_revision_count,
      'caught-up eligible revision count',
    ),
    caughtUpAnalysisSequence: nullableInteger(
      row.caught_up_analysis_sequence,
      'caught-up analysis sequence',
    ),
    caughtUpRevisionSetDigest:
      row.caught_up_revision_set_digest === null
        ? null
        : String(row.caught_up_revision_set_digest),
    caughtUpAtEpochMillis: nullableEpochMillis(row.caught_up_at, 'caught-up time'),
    terminalReason: row.terminal_reason === null ? null : String(row.terminal_reason),
  }
}

async function insertReceipt(
  tx: Tx,
  input: AiAuthorizationLifecycleTrigger,
  status: 'applied' | 'duplicate' | 'obsolete',
) {
  await tx
    .insert(eventConsumerReceipts)
    .values({ eventId: input.eventEnvelopeId, consumerName: CONSUMER_NAME, status })
    .onConflictDoNothing()
}

function obsoleteReason(
  row: Row,
  input: AiAuthorizationLifecycleTrigger,
): Extract<AiAuthorizationLifecycleApplyResult, { status: 'obsolete' }>['reason'] | null {
  if (String(row.authorization_lineage_id) !== input.fence.authorizationLineageId) {
    return 'authorization_lineage_changed'
  }
  if (String(row.state) !== input.authorizationState) return 'authorization_state_changed'
  if (
    safeInteger(row.state_version, 'state version', 1) !==
    input.fence.authorizationStateVersion
  ) {
    return 'authorization_state_version_changed'
  }
  if (
    safeInteger(row.authorized_source_epoch, 'source epoch') !== input.fence.sourceEpoch
  ) {
    return 'source_epoch_changed'
  }
  if (
    safeInteger(row.review_analysis_epoch, 'Review Analysis epoch', 1) !==
    input.fence.reviewAnalysisEpoch
  ) {
    return 'review_analysis_epoch_changed'
  }
  if (
    safeInteger(row.reply_drafting_epoch, 'Reply Drafting epoch', 1) !==
    input.fence.replyDraftingEpoch
  ) {
    return 'reply_drafting_epoch_changed'
  }
  if (
    safeInteger(row.property_trends_epoch, 'Property Trends epoch', 1) !==
    input.fence.propertyTrendsEpoch
  ) {
    return 'property_trends_epoch_changed'
  }
  if (
    safeInteger(row.analysis_start_sequence, 'analysis start sequence') !==
    input.fence.analysisStartSequence
  ) {
    return 'analysis_start_sequence_changed'
  }
  if (
    row.deleted_at !== null ||
    row.lifecycle_state !== 'active' ||
    safeInteger(row.property_source_epoch, 'Property source epoch') !==
      input.fence.sourceEpoch
  ) {
    return 'property_inactive'
  }
  return null
}

export const createReviewAnalysisEnrollmentAdapter = (
  db: Database,
  idGen: () => string,
): ReviewAnalysisEnrollmentStorePort => ({
  async applyAuthorizationLifecycle(input) {
    return db.transaction(async (tx) => {
      const duplicate = await tx.execute(sql`
        SELECT enrollment.id
        FROM event_consumer_receipts AS receipt
        LEFT JOIN ai_review_analysis_enrollments AS enrollment
          ON enrollment.trigger_event_envelope_id = receipt.event_id
        WHERE receipt.event_id = ${input.eventEnvelopeId}::uuid
          AND receipt.consumer_name = ${CONSUMER_NAME}
        LIMIT 1
      `)
      if (duplicate.rows.length > 0) {
        const row = duplicate.rows[0] as Row
        return {
          status: 'duplicate',
          enrollmentId: row.id === null || row.id === undefined ? null : String(row.id),
        }
      }

      await lockPropertyForAuthorizationChange(tx, input)
      const current = await tx.execute(sql`
        SELECT enablement.*, property.source_epoch AS property_source_epoch,
               property.lifecycle_state, property.deleted_at
        FROM merchant_ai_enablement AS enablement
        INNER JOIN properties AS property
          ON property.organization_id = enablement.organization_id
         AND property.id = enablement.property_id
        WHERE enablement.organization_id = ${input.organizationId}
          AND enablement.property_id = ${input.propertyId}::uuid
        FOR UPDATE OF enablement, property
      `)
      const row = current.rows[0] as Row | undefined
      if (!row) {
        await insertReceipt(tx, input, 'obsolete')
        return { status: 'obsolete', reason: 'authorization_absent' }
      }
      const moved = obsoleteReason(row, input)
      if (moved !== null) {
        await insertReceipt(tx, input, 'obsolete')
        return { status: 'obsolete', reason: moved }
      }

      const capabilities = Array.isArray(row.capabilities)
        ? row.capabilities.map(String)
        : []
      await eraseRetiredDerivatives(tx, input, capabilities)
      if (
        input.authorizationState === 'enabled' &&
        capabilities.includes('review_analysis')
      ) {
        const preserved = await preserveAnalysisEnrollment(tx, input)
        if (preserved !== null) {
          await insertReceipt(tx, input, 'applied')
          return {
            status: 'applied',
            enrollment: { status: 'preserved', enrollmentId: preserved },
          }
        }
      }
      await tx.execute(sql`
        UPDATE ai_review_analysis_enrollments
        SET state = 'superseded', terminal_reason = 'authorization_changed',
            terminal_at = GREATEST(${input.occurredAt}, snapshot_captured_at),
            updated_at = GREATEST(${input.occurredAt}, created_at)
        WHERE organization_id = ${input.organizationId}
          AND property_id = ${input.propertyId}::uuid
          AND state IN ('awaiting_assisted_approval', 'queued', 'running')
          AND (
            authorization_lineage_id <> ${input.fence.authorizationLineageId}::uuid
            OR authorization_state_version <> ${input.fence.authorizationStateVersion}
            OR source_epoch <> ${input.fence.sourceEpoch}
            OR review_analysis_epoch <> ${input.fence.reviewAnalysisEpoch}
            OR analysis_start_sequence <> ${input.fence.analysisStartSequence}
          )
      `)

      if (input.authorizationState !== 'enabled') {
        await insertReceipt(tx, input, 'applied')
        return {
          status: 'applied',
          enrollment: {
            status: 'not_applicable',
            reason: 'authorization_not_enabled',
          },
        }
      }
      if (!capabilities.includes('review_analysis')) {
        await insertReceipt(tx, input, 'applied')
        return {
          status: 'applied',
          enrollment: {
            status: 'not_applicable',
            reason: 'review_analysis_not_authorized',
          },
        }
      }

      const evidence = await eligibleRevisionSnapshot(tx, {
        organizationId: input.organizationId,
        propertyId: input.propertyId,
        sourceEpoch: input.fence.sourceEpoch,
        analysisStartSequence: input.fence.analysisStartSequence,
      })
      const assistedApprovalRequired =
        evidence.count > AI_REVIEW_ANALYSIS_ENROLLMENT_SAFETY_CEILING
      const enrollmentId = idGen()
      const createdAt = new Date(input.occurredAt)
      await tx
        .insert(aiReviewAnalysisEnrollments)
        .values({
          id: enrollmentId,
          organizationId: input.organizationId,
          propertyId: input.propertyId,
          authorizationLineageId: input.fence.authorizationLineageId,
          authorizationStateVersion: input.fence.authorizationStateVersion,
          sourceEpoch: input.fence.sourceEpoch,
          reviewAnalysisEpoch: input.fence.reviewAnalysisEpoch,
          analysisStartSequence: input.fence.analysisStartSequence,
          providerDeploymentProfileVersion: AI_PROVIDER_DEPLOYMENT_PROFILE.profileVersion,
          triggerEventEnvelopeId: input.eventEnvelopeId,
          state: assistedApprovalRequired ? 'awaiting_assisted_approval' : 'queued',
          snapshotRevisionCount: evidence.count,
          snapshotRevisionSetDigest: evidence.digest,
          snapshotCapturedAt: createdAt,
          safetyCeiling: AI_REVIEW_ANALYSIS_ENROLLMENT_SAFETY_CEILING,
          assistedApprovalRequired,
          enrolledRevisionCount: 0,
          createdAt,
          updatedAt: createdAt,
        })
        .onConflictDoNothing()
      await insertReceipt(tx, input, 'applied')
      return {
        status: 'applied',
        enrollment: assistedApprovalRequired
          ? {
              status: 'awaiting_assisted_approval',
              enrollmentId,
              eligibleRevisionCount: evidence.count,
              safetyCeiling: AI_REVIEW_ANALYSIS_ENROLLMENT_SAFETY_CEILING,
            }
          : { status: 'queued', enrollmentId },
      }
    })
  },

  async listActionable(limit, after = null) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
      throw new Error('Review Analysis enrollment list limit is invalid')
    }
    // The resume point is the enrollment's own row, so the comparison keeps the
    // column's full precision rather than a millisecond copy of it.
    const pastResumePoint =
      after === null
        ? undefined
        : sql`(${aiReviewAnalysisEnrollments.createdAt}, ${aiReviewAnalysisEnrollments.id}) > (
            SELECT resume.created_at, resume.id
            FROM ai_review_analysis_enrollments AS resume
            WHERE resume.id = ${after}::uuid
          )`
    const rows = await db
      .select()
      .from(aiReviewAnalysisEnrollments)
      .where(
        and(
          inArray(aiReviewAnalysisEnrollments.state, ['queued', 'running']),
          pastResumePoint,
        ),
      )
      .orderBy(aiReviewAnalysisEnrollments.createdAt, aiReviewAnalysisEnrollments.id)
      .limit(limit)
    return rows.map((row) => ({
      id: row.id,
      organizationId: organizationId(row.organizationId),
      propertyId: propertyId(row.propertyId),
      fence: {
        authorizationLineageId: row.authorizationLineageId,
        authorizationStateVersion: row.authorizationStateVersion,
        sourceEpoch: row.sourceEpoch,
        reviewAnalysisEpoch: row.reviewAnalysisEpoch,
        analysisStartSequence: row.analysisStartSequence,
      },
      providerDeploymentProfileVersion: AI_PROVIDER_DEPLOYMENT_PROFILE.profileVersion,
      state: row.state as 'queued' | 'running',
    }))
  },

  reconcile(input) {
    return reconcileEnrollment(db, input)
  },

  pinRequestedReview(input) {
    return pinRequestedReview(db, input)
  },

  async approveAssistedReplay(input) {
    return db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(aiReviewAnalysisEnrollments)
        .where(
          and(
            eq(aiReviewAnalysisEnrollments.id, input.enrollmentId),
            eq(aiReviewAnalysisEnrollments.organizationId, input.organizationId),
          ),
        )
        .limit(1)
        .for('update')
      if (!row) return { status: 'refused', reason: 'enrollment_not_found' }
      const storedFence: ReviewAnalysisEnrollmentFence = {
        authorizationLineageId: row.authorizationLineageId,
        authorizationStateVersion: row.authorizationStateVersion,
        sourceEpoch: row.sourceEpoch,
        reviewAnalysisEpoch: row.reviewAnalysisEpoch,
        analysisStartSequence: row.analysisStartSequence,
      }
      if (!sameFence(input.expectedFence, storedFence)) {
        return { status: 'refused', reason: 'authorization_changed' }
      }
      if (!row.assistedApprovalRequired) {
        return { status: 'refused', reason: 'approval_not_required' }
      }
      if (row.assistedApprovedAt !== null) {
        return row.assistedApprovalEvidenceDigest === input.approvalEvidenceDigest
          ? { status: 'duplicate', enrollmentId: row.id }
          : { status: 'refused', reason: 'approval_conflict' }
      }
      if (row.state !== 'awaiting_assisted_approval') {
        return { status: 'refused', reason: 'enrollment_terminal' }
      }
      const occurredAt = new Date(
        Math.max(input.occurredAt.getTime(), row.snapshotCapturedAt.getTime()),
      )
      await tx
        .update(aiReviewAnalysisEnrollments)
        .set({
          state: 'queued',
          assistedApprovedAt: occurredAt,
          assistedApprovedBy: input.approvedByOperatorId,
          assistedApprovalEvidenceDigest: input.approvalEvidenceDigest,
          assistedApprovalCorrelationId: input.correlationId,
          updatedAt: occurredAt,
        })
        .where(eq(aiReviewAnalysisEnrollments.id, row.id))
      return { status: 'approved', enrollmentId: row.id }
    })
  },

  async markSuperseded(input) {
    const terminalAt = new Date(input.occurredAt)
    const rows = await db
      .update(aiReviewAnalysisEnrollments)
      .set({
        state: 'superseded',
        terminalReason: input.reason,
        terminalAt,
        updatedAt: terminalAt,
      })
      .where(
        and(
          eq(aiReviewAnalysisEnrollments.id, input.enrollmentId),
          eq(aiReviewAnalysisEnrollments.organizationId, input.organizationId),
          eq(
            aiReviewAnalysisEnrollments.authorizationLineageId,
            input.expectedFence.authorizationLineageId,
          ),
          eq(
            aiReviewAnalysisEnrollments.authorizationStateVersion,
            input.expectedFence.authorizationStateVersion,
          ),
          eq(aiReviewAnalysisEnrollments.sourceEpoch, input.expectedFence.sourceEpoch),
          eq(
            aiReviewAnalysisEnrollments.reviewAnalysisEpoch,
            input.expectedFence.reviewAnalysisEpoch,
          ),
          eq(
            aiReviewAnalysisEnrollments.analysisStartSequence,
            input.expectedFence.analysisStartSequence,
          ),
          inArray(aiReviewAnalysisEnrollments.state, [
            'awaiting_assisted_approval',
            'queued',
            'running',
          ]),
        ),
      )
      .returning({ id: aiReviewAnalysisEnrollments.id })
    return rows.length === 1
  },

  async readCurrent(input) {
    const result = await db.execute(sql`
      SELECT * FROM ai_review_analysis_enrollments
      WHERE organization_id = ${input.organizationId}
        AND property_id = ${input.propertyId}::uuid
      ORDER BY created_at DESC, id DESC
      LIMIT 1
    `)
    const row = result.rows[0] as Row | undefined
    return row ? mapEvidence(row) : null
  },
})
