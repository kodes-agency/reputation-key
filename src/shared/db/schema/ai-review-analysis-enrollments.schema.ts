import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core'
import { merchantAiConsentEvidence } from './merchant-ai-authorization.schema'
import { propertyTenantForeignKey, timestamptz } from './ai-schema-helpers'
/**
 * Enrollment head retained because the live sweep exposes first-enablement
 * readiness. Snapshot membership and replay machinery live in process now.
 */
export const aiReviewAnalysisEnrollments = pgTable(
  'ai_review_analysis_enrollments',
  {
    id: uuid('id').primaryKey(),
    organizationId: varchar('organization_id', { length: 255 }).notNull(),
    propertyId: uuid('property_id').notNull(),
    authorizationLineageId: uuid('authorization_lineage_id').notNull(),
    authorizationStateVersion: integer('authorization_state_version').notNull(),
    sourceEpoch: integer('source_epoch').notNull(),
    reviewAnalysisEpoch: integer('review_analysis_epoch').notNull(),
    analysisStartSequence: bigint('analysis_start_sequence', {
      mode: 'number',
    }).notNull(),
    providerDeploymentProfileVersion: varchar('provider_deployment_profile_version', {
      length: 100,
    }).notNull(),
    triggerEventEnvelopeId: uuid('trigger_event_envelope_id').notNull(),
    state: varchar('state', { length: 32 }).notNull(),
    snapshotRevisionCount: bigint('snapshot_revision_count', {
      mode: 'number',
    }).notNull(),
    snapshotRevisionSetDigest: varchar('snapshot_revision_set_digest', {
      length: 64,
    }).notNull(),
    snapshotCapturedAt: timestamptz('snapshot_captured_at').notNull(),
    safetyCeiling: integer('safety_ceiling').default(10_000).notNull(),
    assistedApprovalRequired: boolean('assisted_approval_required')
      .default(false)
      .notNull(),
    assistedApprovedAt: timestamptz('assisted_approved_at'),
    assistedApprovedBy: varchar('assisted_approved_by', { length: 255 }),
    assistedApprovalEvidenceDigest: varchar('assisted_approval_evidence_digest', {
      length: 64,
    }),
    assistedApprovalCorrelationId: uuid('assisted_approval_correlation_id'),
    enrolledRevisionCount: bigint('enrolled_revision_count', { mode: 'number' })
      .default(0)
      .notNull(),
    caughtUpEligibleRevisionCount: bigint('caught_up_eligible_revision_count', {
      mode: 'number',
    }),
    caughtUpAnalysisSequence: bigint('caught_up_analysis_sequence', {
      mode: 'number',
    }),
    caughtUpRevisionSetDigest: varchar('caught_up_revision_set_digest', {
      length: 64,
    }),
    caughtUpAt: timestamptz('caught_up_at'),
    terminalReason: varchar('terminal_reason', { length: 64 }),
    terminalAt: timestamptz('terminal_at'),
    createdAt: timestamptz('created_at').defaultNow().notNull(),
    updatedAt: timestamptz('updated_at').defaultNow().notNull(),
  },
  (t) => [
    propertyTenantForeignKey(t, 'ai_review_analysis_enrollments_tenant_fk'),
    foreignKey({
      columns: [
        t.authorizationLineageId,
        t.authorizationStateVersion,
        t.organizationId,
        t.propertyId,
      ],
      foreignColumns: [
        merchantAiConsentEvidence.authorizationLineageId,
        merchantAiConsentEvidence.stateVersion,
        merchantAiConsentEvidence.organizationId,
        merchantAiConsentEvidence.propertyId,
      ],
      name: 'ai_review_analysis_enrollments_authorization_fk',
    }).onDelete('restrict'),
    uniqueIndex('ai_review_analysis_enrollments_scope_unique').on(
      t.id,
      t.organizationId,
      t.propertyId,
    ),
    uniqueIndex('ai_review_analysis_enrollments_fence_unique').on(
      t.organizationId,
      t.propertyId,
      t.authorizationLineageId,
      t.authorizationStateVersion,
      t.sourceEpoch,
      t.reviewAnalysisEpoch,
      t.analysisStartSequence,
    ),
    uniqueIndex('ai_review_analysis_enrollments_trigger_unique').on(
      t.triggerEventEnvelopeId,
    ),
    uniqueIndex('ai_review_analysis_enrollments_one_active')
      .on(t.organizationId, t.propertyId)
      .where(sql`${t.state} IN ('awaiting_assisted_approval', 'queued', 'running')`),
    index('ai_review_analysis_enrollments_actionable_idx')
      .on(t.createdAt, t.id)
      .where(sql`${t.state} IN ('queued', 'running')`),
    index('ai_review_analysis_enrollments_property_idx').on(
      t.organizationId,
      t.propertyId,
      t.createdAt.desc(),
    ),
    check(
      'ai_review_analysis_enrollments_state_valid',
      sql`${t.state} IN ('awaiting_assisted_approval', 'queued', 'running', 'caught_up', 'superseded', 'stalled')`,
    ),
    check(
      'ai_review_analysis_enrollments_fence_safe',
      sql`${t.authorizationStateVersion} BETWEEN 1 AND 2147483647
        AND ${t.sourceEpoch} BETWEEN 0 AND 2147483647
        AND ${t.reviewAnalysisEpoch} BETWEEN 1 AND 2147483647
        AND ${t.analysisStartSequence} BETWEEN 0 AND '9007199254740991'::bigint`,
    ),
    check(
      'ai_review_analysis_enrollments_snapshot_valid',
      sql`${t.snapshotRevisionCount} BETWEEN 0 AND '9007199254740991'::bigint
        AND ${t.snapshotRevisionSetDigest} ~ '^[0-9a-f]{64}$'
        AND (
          (${t.snapshotRevisionCount} = 0 AND ${t.snapshotRevisionSetDigest} = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
          OR (${t.snapshotRevisionCount} > 0 AND ${t.snapshotRevisionSetDigest} <> 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
        )
        AND ${t.enrolledRevisionCount} BETWEEN 0 AND ${t.snapshotRevisionCount}`,
    ),
    check(
      'ai_review_analysis_enrollments_assisted_approval_valid',
      sql`${t.safetyCeiling} = 10000
        AND ${t.assistedApprovalRequired} = (${t.snapshotRevisionCount} > ${t.safetyCeiling})
        AND (
          (${t.assistedApprovedAt} IS NULL
            AND ${t.assistedApprovedBy} IS NULL
            AND ${t.assistedApprovalEvidenceDigest} IS NULL
            AND ${t.assistedApprovalCorrelationId} IS NULL)
          OR (${t.assistedApprovalRequired}
            AND ${t.assistedApprovedAt} IS NOT NULL
            AND length(${t.assistedApprovedBy}) BETWEEN 1 AND 255
            AND btrim(${t.assistedApprovedBy}) = ${t.assistedApprovedBy}
            AND ${t.assistedApprovalEvidenceDigest} ~ '^[0-9a-f]{64}$'
            AND ${t.assistedApprovalCorrelationId} IS NOT NULL)
        )
        AND (
          (${t.state} = 'awaiting_assisted_approval'
            AND ${t.assistedApprovalRequired}
            AND ${t.assistedApprovedAt} IS NULL)
          OR (${t.state} IN ('queued', 'running', 'caught_up')
            AND (NOT ${t.assistedApprovalRequired} OR ${t.assistedApprovedAt} IS NOT NULL))
          OR ${t.state} IN ('superseded', 'stalled')
        )`,
    ),
    check(
      'ai_review_analysis_enrollments_terminal_valid',
      sql`(
        ${t.state} IN ('awaiting_assisted_approval', 'queued', 'running')
        AND ${t.caughtUpEligibleRevisionCount} IS NULL
        AND ${t.caughtUpAnalysisSequence} IS NULL
        AND ${t.caughtUpRevisionSetDigest} IS NULL
        AND ${t.caughtUpAt} IS NULL
        AND ${t.terminalReason} IS NULL
        AND ${t.terminalAt} IS NULL
      ) OR (
        ${t.state} = 'caught_up'
        AND ${t.caughtUpEligibleRevisionCount} BETWEEN 0 AND '9007199254740991'::bigint
        AND ${t.caughtUpAnalysisSequence} BETWEEN ${t.analysisStartSequence} AND '9007199254740991'::bigint
        AND ${t.caughtUpRevisionSetDigest} ~ '^[0-9a-f]{64}$'
        AND (
          (${t.caughtUpEligibleRevisionCount} = 0 AND ${t.caughtUpRevisionSetDigest} = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
          OR (${t.caughtUpEligibleRevisionCount} > 0 AND ${t.caughtUpRevisionSetDigest} <> 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
        )
        AND ${t.caughtUpAt} IS NOT NULL
        AND ${t.terminalReason} = 'eligible_revision_set_caught_up'
        AND ${t.terminalAt} = ${t.caughtUpAt}
      ) OR (
        ${t.state} IN ('superseded', 'stalled')
        AND ${t.caughtUpEligibleRevisionCount} IS NULL
        AND ${t.caughtUpAnalysisSequence} IS NULL
        AND ${t.caughtUpRevisionSetDigest} IS NULL
        AND ${t.caughtUpAt} IS NULL
        AND ${t.terminalReason} ~ '^[a-z][a-z0-9_]{2,63}$'
        AND ${t.terminalAt} IS NOT NULL
      )`,
    ),
    check(
      'ai_review_analysis_enrollments_time_valid',
      sql`${t.snapshotCapturedAt} >= ${t.createdAt}
        AND ${t.updatedAt} >= ${t.createdAt}
        AND (${t.caughtUpAt} IS NULL OR ${t.caughtUpAt} >= ${t.snapshotCapturedAt})
        AND (${t.assistedApprovedAt} IS NULL OR ${t.assistedApprovedAt} >= ${t.snapshotCapturedAt})
        AND (${t.terminalAt} IS NULL OR ${t.terminalAt} >= ${t.snapshotCapturedAt})`,
    ),
  ],
)
