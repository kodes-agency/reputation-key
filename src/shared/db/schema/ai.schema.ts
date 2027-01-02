import {
  aiOperationsReplyV2Valid,
  aiReplyStageChecks,
  aiOperationsBudgetValid,
  aiOperationsSafeIntegers,
} from './ai-operation-checks'
import type { ReplyDraftingV2Binding } from '#/shared/domain/reply-drafting-v2'
import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core'
import { AI_PROVIDER_IDS } from '../../ai-provider-profile/ai-provider-ids'
import {
  REVIEW_ANALYSIS_V3_MAX_MENTIONS,
  REVIEW_ATTENTION_LEVELS_V2,
  REVIEW_URGENT_REASONS_V3,
} from '../../analysis/review-analysis-v3'
import { timezoneColumn } from '../columns'
import { NORMALIZATION_FLAGS } from './ai-normalization-flags'
import { materialReviewRevisions, reviews } from './review.schema'
import type {
  ReplyStage,
  ReplyRepairFault,
  ReplyStageSettlement,
} from '#/shared/domain/reply-drafting-v3'
import { propertyTenantForeignKey, sqlStringList, timestamptz } from './ai-schema-helpers'

/** The provider ids as an `IN (...)` list; one place so every check names the same two. */
const PROVIDER_LIST = sqlStringList(AI_PROVIDER_IDS)

export const aiPropertyProcessingProfiles = pgTable(
  'ai_property_processing_profiles',
  {
    propertyId: uuid('property_id').primaryKey(),
    organizationId: varchar('organization_id', { length: 255 }).notNull(),
    countryCode: varchar('country_code', { length: 2 }).notNull(),
    timezone: timezoneColumn('timezone').notNull(),
    processingRegion: varchar('processing_region', { length: 20 }).notNull(),
    routingPolicyVersion: integer('routing_policy_version').notNull(),
    providerDeploymentProfileVersion: varchar('provider_deployment_profile_version', {
      length: 100,
    }).notNull(),
    sourceEpoch: integer('source_epoch').notNull(),
    profileVersion: integer('profile_version').notNull(),
    lifecycleState: varchar('lifecycle_state', { length: 20 }).notNull(),
    updatedAt: timestamptz('updated_at').notNull(),
  },
  (t) => [
    propertyTenantForeignKey(t, 'ai_property_profiles_tenant_fk'),
    check('ai_property_profiles_country_valid', sql`${t.countryCode} ~ '^[A-Z]{2}$'`),
    check(
      'ai_property_profiles_timezone_valid',
      sql`length(${t.timezone}) BETWEEN 1 AND 64`,
    ),
    check('ai_property_profiles_region_valid', sql`${t.processingRegion} = 'global'`),
    check(
      'ai_property_profiles_versions_valid',
      sql`${t.sourceEpoch} >= 0 AND ${t.profileVersion} >= 1`,
    ),
    check(
      'ai_property_profiles_lifecycle_valid',
      sql`${t.lifecycleState} IN ('active', 'deleting')`,
    ),
    index('ai_property_profiles_org_idx').on(t.organizationId, t.updatedAt.desc()),
  ],
)

export const aiExecutionControlTransitions = pgTable(
  'ai_execution_control_transitions',
  {
    controlId: uuid('control_id').notNull(),
    generation: integer('generation').notNull(),
    predecessorGeneration: integer('predecessor_generation'),
    scopeKey: varchar('scope_key', { length: 150 }).notNull(),
    scopeKind: varchar('scope_kind', { length: 40 }).notNull(),
    scopeValue: varchar('scope_value', { length: 100 }),
    executionState: varchar('execution_state', { length: 20 }).notNull(),
    admissionState: varchar('admission_state', { length: 20 }).notNull(),
    reasonCode: varchar('reason_code', { length: 64 }).notNull(),
    actorUserId: varchar('actor_user_id', { length: 255 }),
    ticketReference: varchar('ticket_reference', { length: 255 }).notNull(),
    candidateReleaseSha: varchar('candidate_release_sha', { length: 40 }),
    occurredAt: timestamptz('occurred_at').notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.controlId, t.generation],
      name: 'ai_execution_control_transitions_pk',
    }),
    uniqueIndex('ai_execution_control_transitions_scope_generation_unique').on(
      t.scopeKey,
      t.generation,
    ),
    check(
      'ai_execution_control_transitions_generation_valid',
      sql`${t.generation} >= 1 AND ((${t.generation} = 1 AND ${t.predecessorGeneration} IS NULL) OR (${t.generation} > 1 AND ${t.predecessorGeneration} = ${t.generation} - 1))`,
    ),
    check(
      'ai_execution_control_transitions_scope_valid',
      sql`(
        (${t.scopeKind} = 'global' AND ${t.scopeKey} = 'global' AND ${t.scopeValue} IS NULL)
        OR (${t.scopeKind} = 'provider_deployment_profile' AND ${t.scopeValue} ~ '^[a-z0-9][a-z0-9._-]{0,99}$' AND ${t.scopeValue} NOT IN (${PROVIDER_LIST}) AND ${t.scopeKey} = 'provider:' || ${t.scopeValue})
        OR (${t.scopeKind} = 'provider' AND ${t.scopeValue} IS NOT NULL AND ${t.scopeValue} IN (${PROVIDER_LIST}) AND ${t.scopeKey} = 'provider:' || ${t.scopeValue})
        OR (${t.scopeKind} = 'capability' AND ${t.scopeValue} IN ('review_analysis', 'reply_drafting', 'property_trends') AND ${t.scopeKey} = 'capability:' || ${t.scopeValue})
      )`,
    ),
    check(
      'ai_execution_control_transitions_state_valid',
      sql`${t.executionState} IN ('enabled', 'killed') AND ${t.admissionState} IN ('accepting', 'draining')`,
    ),
    check(
      'ai_execution_control_transitions_reason_valid',
      sql`${t.reasonCode} ~ '^[a-z][a-z0-9_]{2,63}$' AND length(${t.ticketReference}) BETWEEN 1 AND 255`,
    ),
    check(
      'ai_execution_control_transitions_release_valid',
      sql`${t.candidateReleaseSha} IS NULL OR ${t.candidateReleaseSha} ~ '^[0-9a-f]{40}$'`,
    ),
  ],
)

export const aiExecutionControlHeads = pgTable(
  'ai_execution_control_heads',
  {
    scopeKey: varchar('scope_key', { length: 150 }).primaryKey(),
    scopeKind: varchar('scope_kind', { length: 40 }).notNull(),
    scopeValue: varchar('scope_value', { length: 100 }),
    controlId: uuid('control_id').notNull(),
    generation: integer('generation').notNull(),
    executionState: varchar('execution_state', { length: 20 }).notNull(),
    admissionState: varchar('admission_state', { length: 20 }).notNull(),
    updatedAt: timestamptz('updated_at').notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.controlId, t.generation],
      foreignColumns: [
        aiExecutionControlTransitions.controlId,
        aiExecutionControlTransitions.generation,
      ],
      name: 'ai_execution_control_heads_transition_fk',
    }).onDelete('restrict'),
    uniqueIndex('ai_execution_control_heads_control_unique').on(
      t.controlId,
      t.generation,
    ),
    check('ai_execution_control_heads_generation_valid', sql`${t.generation} >= 1`),
    check(
      'ai_execution_control_heads_scope_valid',
      sql`(
        (${t.scopeKind} = 'global' AND ${t.scopeKey} = 'global' AND ${t.scopeValue} IS NULL)
        OR (${t.scopeKind} = 'provider_deployment_profile' AND ${t.scopeValue} ~ '^[a-z0-9][a-z0-9._-]{0,99}$' AND ${t.scopeValue} NOT IN (${PROVIDER_LIST}) AND ${t.scopeKey} = 'provider:' || ${t.scopeValue})
        OR (${t.scopeKind} = 'provider' AND ${t.scopeValue} IS NOT NULL AND ${t.scopeValue} IN (${PROVIDER_LIST}) AND ${t.scopeKey} = 'provider:' || ${t.scopeValue})
        OR (${t.scopeKind} = 'capability' AND ${t.scopeValue} IN ('review_analysis', 'reply_drafting', 'property_trends') AND ${t.scopeKey} = 'capability:' || ${t.scopeValue})
      )`,
    ),
    check(
      'ai_execution_control_heads_state_valid',
      sql`${t.executionState} IN ('enabled', 'killed') AND ${t.admissionState} IN ('accepting', 'draining')`,
    ),
  ],
)

export const aiOperations = pgTable(
  'ai_operations',
  {
    id: uuid('id').primaryKey(),
    idempotencyScope: varchar('idempotency_scope', { length: 255 }).notNull(),
    idempotencyKey: varchar('idempotency_key', { length: 128 }).notNull(),
    requestFingerprint: varchar('request_fingerprint', { length: 64 }).notNull(),
    sourceDigest: varchar('source_digest', { length: 64 }).notNull(),
    sourceByteCount: integer('source_byte_count').notNull(),
    command: varchar('command', { length: 32 }).notNull(),
    capability: varchar('capability', { length: 40 }).notNull(),
    organizationId: varchar('organization_id', { length: 255 }).notNull(),
    propertyId: uuid('property_id').notNull(),
    actorUserId: varchar('actor_user_id', { length: 255 }),
    systemPrincipal: varchar('system_principal', { length: 64 }),
    reviewId: uuid('review_id'),
    originEventId: uuid('origin_event_id'),
    subjectHmac: varchar('subject_hmac', { length: 64 }),
    subjectHmacKeyVersion: varchar('subject_hmac_key_version', { length: 100 }),
    sourceEpoch: integer('source_epoch'),
    sourceRevision: bigint('source_revision', { mode: 'number' }),
    reviewedAtEpochMillis: bigint('reviewed_at_epoch_millis', { mode: 'number' }),
    analysisSequence: bigint('analysis_sequence', { mode: 'number' }),
    tone: varchar('tone', { length: 20 }),
    replyDraftingV2: jsonb('reply_drafting_v2').$type<ReplyDraftingV2Binding>(),
    draftRequestKey: uuid('draft_request_key'),
    draftStage: varchar('draft_stage', { length: 10 }).$type<ReplyStage>(),
    draftIsFirst: boolean('draft_is_first'),
    draftDecisionId: uuid('draft_decision_id'),
    draftIntentDigest: varchar('draft_intent_digest', { length: 64 }),
    replyInputVersion: uuid('reply_input_version'),
    draftDeadlineEpochMillis: bigint('draft_deadline_epoch_millis', { mode: 'number' }),
    draftClassifierOperationId: uuid('draft_classifier_operation_id'),
    repairParentOperationId: uuid('repair_parent_operation_id'),
    draftStyleDigest: varchar('draft_style_digest', { length: 64 }),
    draftRepairFaults: text('draft_repair_faults')
      .array()
      .$type<readonly ReplyRepairFault[]>(),
    draftInteractive: boolean('draft_interactive'),
    draftSettlement: varchar('draft_settlement', {
      length: 24,
    }).$type<ReplyStageSettlement>(),
    draftEligibleFaults: text('draft_eligible_faults')
      .array()
      .$type<readonly ReplyRepairFault[]>(),
    rewriteParentOperationId: uuid('rewrite_parent_operation_id'),
    baseReplyStateRevision: bigint('base_reply_state_revision', { mode: 'number' }),
    dueLocalDate: date('due_local_date', { mode: 'string' }),
    terminalAnalysisSequence: bigint('terminal_analysis_sequence', { mode: 'number' }),
    aggregateRevision: bigint('aggregate_revision', { mode: 'number' }),
    authorizationLineageId: uuid('authorization_lineage_id'),
    noticeVersion: varchar('notice_version', { length: 100 }),
    noticeDigest: varchar('notice_digest', { length: 64 }),
    evaluatedLanguage: varchar('evaluated_language', { length: 35 }),
    concreteReplyLanguageTag: varchar('concrete_reply_language_tag', { length: 35 }),
    concreteReplyTemplateGroup: varchar('concrete_reply_template_group', { length: 64 }),
    languageCatalogueDigest: varchar('language_catalogue_digest', { length: 64 }),
    replyLanguageVerifierDigest: varchar('reply_language_verifier_digest', {
      length: 64,
    }),
    languageScriptConsistencyDigest: varchar('language_script_consistency_digest', {
      length: 64,
    }),
    zhOrthographyVerifierDigest: varchar('zh_orthography_verifier_digest', {
      length: 64,
    }),
    propertyProfileVersion: integer('property_profile_version'),
    replyBrandProfileVersion: integer('reply_brand_profile_version'),
    replyBrandDisplayNameDigest: varchar('reply_brand_display_name_digest', {
      length: 64,
    }),
    routingPolicyVersion: integer('routing_policy_version'),
    providerDeploymentProfileVersion: varchar('provider_deployment_profile_version', {
      length: 100,
    }).notNull(),
    operationProfileVersion: varchar('operation_profile_version', {
      length: 100,
    }).notNull(),
    capabilityRuntimeProfileVersion: varchar('capability_runtime_profile_version', {
      length: 100,
    }),
    sourcePolicyId: varchar('source_policy_id', { length: 150 }),
    sourceCanonicalizerDigest: varchar('source_canonicalizer_digest', { length: 64 }),
    redactionProfileVersion: varchar('redaction_profile_version', { length: 100 }),
    outputLeakageProfileVersion: varchar('output_leakage_profile_version', {
      length: 100,
    }),
    outputLeakageProfileDigest: varchar('output_leakage_profile_digest', { length: 64 }),
    replyTemplateCatalogueVersion: varchar('reply_template_catalogue_version', {
      length: 100,
    }),
    replyTemplateCatalogueDigest: varchar('reply_template_catalogue_digest', {
      length: 64,
    }),
    globalControlId: uuid('global_control_id').notNull(),
    globalControlGeneration: integer('global_control_generation').notNull(),
    providerControlId: uuid('provider_control_id').notNull(),
    providerControlGeneration: integer('provider_control_generation').notNull(),
    capabilityControlId: uuid('capability_control_id').notNull(),
    capabilityControlGeneration: integer('capability_control_generation').notNull(),
    capabilityFences: jsonb('capability_fences').notNull(),
    routeKey: varchar('route_key', { length: 64 }),
    executionPermitId: uuid('execution_permit_id'),
    costWindowId: uuid('cost_window_id'),
    reservedMicros: bigint('reserved_micros', { mode: 'number' }).notNull().default(0),
    actualMicros: bigint('actual_micros', { mode: 'number' }),
    budgetReservedAt: timestamptz('budget_reserved_at'),
    budgetSettledAt: timestamptz('budget_settled_at'),
    state: varchar('state', { length: 40 }).notNull(),
    executionAttempt: integer('execution_attempt').notNull(),
    nextAttemptAt: timestamptz('next_attempt_at'),
    failureCode: varchar('failure_code', { length: 64 }),
    createdAt: timestamptz('created_at').notNull(),
    updatedAt: timestamptz('updated_at').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    deliveredAt: timestamptz('delivered_at'),
    replyAdoptionDisposition: varchar('reply_adoption_disposition', { length: 20 })
      .notNull()
      .default('none'),
    adoptedReplyRevision: bigint('adopted_reply_revision', { mode: 'number' }),
    adoptedReviewReplyStateRevision: bigint('adopted_review_reply_state_revision', {
      mode: 'number',
    }),
    // Review Analysis v3 lineage (migration 0078): what the operation actually
    // used. Null on every operation before v3.
    providerId: varchar('provider_id', { length: 20 }),
    providerModel: varchar('provider_model', { length: 100 }),
    providerRequestProfileVersion: varchar('provider_request_profile_version', {
      length: 100,
    }),
    providerRequestProfileDigest: varchar('provider_request_profile_digest', {
      length: 64,
    }),
    vocabularyHintSetId: varchar('vocabulary_hint_set_id', { length: 100 }),
    vocabularyHintSetVersion: varchar('vocabulary_hint_set_version', { length: 100 }),
    vocabularyHintSetDigest: varchar('vocabulary_hint_set_digest', { length: 64 }),
    normalizationProfileVersion: varchar('normalization_profile_version', {
      length: 100,
    }),
    normalizationProfileDigest: varchar('normalization_profile_digest', { length: 64 }),
    normalizationFlags: text('normalization_flags')
      .array()
      .notNull()
      .default(sql`'{}'`),
    droppedMentionCount: integer('dropped_mention_count').notNull().default(0),
  },
  (t) => [
    uniqueIndex('ai_operations_one_rewrite_unique')
      .on(t.rewriteParentOperationId)
      .where(sql`${t.rewriteParentOperationId} IS NOT NULL`),
    foreignKey({
      columns: [t.rewriteParentOperationId],
      foreignColumns: [t.id],
      name: 'ai_operations_rewrite_parent_fk',
    }).onDelete('restrict'),
    aiOperationsReplyV2Valid(t),
    ...aiReplyStageChecks(t),
    uniqueIndex('ai_draft_stage_unique')
      .on(t.organizationId, t.actorUserId, t.draftRequestKey, t.draftStage)
      .where(sql`${t.draftStage} IS NOT NULL`),
    uniqueIndex('ai_draft_first_unique')
      .on(t.organizationId, t.actorUserId, t.draftRequestKey)
      .where(sql`${t.draftIsFirst} = true`),
    uniqueIndex('ai_draft_repair_unique')
      .on(t.repairParentOperationId)
      .where(sql`${t.repairParentOperationId} IS NOT NULL`),
    foreignKey({
      columns: [t.draftClassifierOperationId],
      foreignColumns: [t.id],
      name: 'ai_operations_draft_classifier_fk',
    }),
    foreignKey({
      columns: [t.repairParentOperationId],
      foreignColumns: [t.id],
      name: 'ai_operations_draft_repair_fk',
    }),
    uniqueIndex('ai_operations_idempotency_unique').on(
      t.idempotencyScope,
      t.idempotencyKey,
    ),
    uniqueIndex('ai_operations_execution_permit_unique')
      .on(t.executionPermitId)
      .where(sql`${t.executionPermitId} IS NOT NULL`),
    propertyTenantForeignKey(t, 'ai_operations_tenant_fk'),
    foreignKey({
      columns: [t.globalControlId, t.globalControlGeneration],
      foreignColumns: [
        aiExecutionControlTransitions.controlId,
        aiExecutionControlTransitions.generation,
      ],
      name: 'ai_operations_global_control_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.providerControlId, t.providerControlGeneration],
      foreignColumns: [
        aiExecutionControlTransitions.controlId,
        aiExecutionControlTransitions.generation,
      ],
      name: 'ai_operations_provider_control_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.capabilityControlId, t.capabilityControlGeneration],
      foreignColumns: [
        aiExecutionControlTransitions.controlId,
        aiExecutionControlTransitions.generation,
      ],
      name: 'ai_operations_capability_control_fk',
    }).onDelete('restrict'),
    check(
      'ai_operations_fingerprint_valid',
      sql`${t.requestFingerprint} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'ai_operations_source_provenance_valid',
      sql`${t.sourceDigest} ~ '^[0-9a-f]{64}$' AND ${t.sourceByteCount} BETWEEN 1 AND 131072`,
    ),
    check(
      'ai_operations_state_valid',
      sql`${t.state} IN ('pending', 'executing', 'succeeded_pending_delivery', 'succeeded', 'failed', 'cancelled')`,
    ),
    check(
      'ai_operations_attempt_valid',
      sql`${t.executionAttempt} >= 0 AND ${t.expiresAt} > ${t.createdAt} AND ${t.updatedAt} >= ${t.createdAt} AND (${t.nextAttemptAt} IS NULL OR ${t.nextAttemptAt} >= ${t.updatedAt})`,
    ),
    aiOperationsBudgetValid(t),
    aiOperationsSafeIntegers(t),
    check(
      'ai_operations_branch_valid',
      sql`(
        (${t.command} = 'analysis' AND ${t.capability} = 'review_analysis' AND ${t.actorUserId} IS NULL AND ${t.systemPrincipal} = 'review_event_consumer' AND ${t.reviewId} IS NOT NULL AND ${t.originEventId} IS NOT NULL AND ${t.subjectHmac} ~ '^[0-9a-f]{64}$' AND ${t.subjectHmacKeyVersion} IS NOT NULL AND ${t.sourceEpoch} >= 0 AND ${t.sourceRevision} >= 1 AND ${t.analysisSequence} >= 1)
        OR (${t.command} = 'reply' AND ${t.capability} = 'reply_drafting' AND ${t.actorUserId} IS NOT NULL AND ${t.systemPrincipal} IS NULL AND ${t.reviewId} IS NOT NULL AND ${t.sourceEpoch} >= 0 AND ${t.sourceRevision} >= 1 AND ${t.tone} IN ('professional', 'friendly', 'casual') AND ${t.baseReplyStateRevision} >= 0)
      )`,
    ),
    check(
      'ai_operations_reply_brand_binding_valid',
      sql`((${t.command} = 'reply' AND ((${t.replyBrandProfileVersion} IS NULL AND ${t.replyBrandDisplayNameDigest} IS NULL) OR (${t.replyBrandProfileVersion} >= 1 AND ${t.replyBrandDisplayNameDigest} ~ '^[0-9a-f]{64}$')))
        OR (${t.command} <> 'reply' AND ${t.replyBrandProfileVersion} IS NULL AND ${t.replyBrandDisplayNameDigest} IS NULL))`,
    ),
    check(
      'ai_operations_reply_adoption_valid',
      sql`((${t.command} = 'reply' AND ${t.replyAdoptionDisposition} IN ('none', 'adopted', 'invalidated')
          AND ((${t.replyAdoptionDisposition} = 'none' AND ${t.adoptedReplyRevision} IS NULL AND ${t.adoptedReviewReplyStateRevision} IS NULL)
            OR (${t.replyAdoptionDisposition} = 'adopted' AND ${t.adoptedReplyRevision} >= 1 AND ${t.adoptedReviewReplyStateRevision} >= 1)
            OR (${t.replyAdoptionDisposition} = 'invalidated' AND ((${t.adoptedReplyRevision} IS NULL AND ${t.adoptedReviewReplyStateRevision} IS NULL) OR (${t.adoptedReplyRevision} >= 1 AND ${t.adoptedReviewReplyStateRevision} >= 1)))))
        OR (${t.command} <> 'reply' AND ${t.replyAdoptionDisposition} = 'none' AND ${t.adoptedReplyRevision} IS NULL AND ${t.adoptedReviewReplyStateRevision} IS NULL))`,
    ),
    check(
      'ai_operations_control_fence_valid',
      sql`${t.globalControlGeneration} >= 1 AND ${t.providerControlGeneration} >= 1
        AND ${t.capabilityControlGeneration} >= 1 AND jsonb_typeof(${t.capabilityFences}) = 'object'`,
    ),
    // Each group is all NULL or fully stated. A comparison against a NULL column is
    // unknown, which a CHECK lets through, so the second arm names every column
    // IS NOT NULL.
    check(
      'ai_operations_provider_lineage_valid',
      sql`(${t.providerId} IS NULL AND ${t.providerModel} IS NULL AND ${t.providerRequestProfileVersion} IS NULL AND ${t.providerRequestProfileDigest} IS NULL)
        OR (${t.providerId} IS NOT NULL AND ${t.providerModel} IS NOT NULL AND ${t.providerRequestProfileVersion} IS NOT NULL AND ${t.providerRequestProfileDigest} IS NOT NULL
          AND ${t.providerId} IN (${PROVIDER_LIST}) AND char_length(${t.providerModel}) BETWEEN 1 AND 100
          AND char_length(${t.providerRequestProfileVersion}) BETWEEN 1 AND 100
          AND ${t.providerRequestProfileDigest} ~ '^[0-9a-f]{64}$')`,
    ),
    check(
      'ai_operations_vocabulary_lineage_valid',
      sql`(${t.vocabularyHintSetId} IS NULL AND ${t.vocabularyHintSetVersion} IS NULL AND ${t.vocabularyHintSetDigest} IS NULL)
        OR (${t.vocabularyHintSetId} IS NOT NULL AND ${t.vocabularyHintSetVersion} IS NOT NULL AND ${t.vocabularyHintSetDigest} IS NOT NULL
          AND ${t.vocabularyHintSetId} ~ '^[a-z0-9][a-z0-9._-]{0,99}$'
          AND char_length(${t.vocabularyHintSetVersion}) BETWEEN 1 AND 100
          AND ${t.vocabularyHintSetDigest} ~ '^[0-9a-f]{64}$')`,
    ),
    check(
      'ai_operations_normalization_lineage_valid',
      sql`(${t.normalizationProfileVersion} IS NULL AND ${t.normalizationProfileDigest} IS NULL
          AND ${t.normalizationFlags} = '{}' AND ${t.droppedMentionCount} = 0)
        OR (${t.normalizationProfileVersion} IS NOT NULL AND ${t.normalizationProfileDigest} IS NOT NULL
          AND char_length(${t.normalizationProfileVersion}) BETWEEN 1 AND 100
          AND ${t.normalizationProfileDigest} ~ '^[0-9a-f]{64}$'
          AND ${t.normalizationFlags} <@ ARRAY[${sqlStringList(NORMALIZATION_FLAGS)}]
          AND ${t.droppedMentionCount} BETWEEN 0 AND ${sql.raw(String(REVIEW_ANALYSIS_V3_MAX_MENTIONS))})`,
    ),
    check(
      'ai_operations_v3_lineage_required',
      sql`${t.operationProfileVersion} <> 'review-analysis-v3'
        OR (${t.command} = 'analysis' AND ${t.providerId} IS NOT NULL
          AND ${t.vocabularyHintSetId} IS NOT NULL AND ${t.normalizationProfileVersion} IS NOT NULL)`,
    ),
    index('ai_operations_due_idx').on(t.state, t.nextAttemptAt),
    index('ai_operations_property_idx').on(
      t.organizationId,
      t.propertyId,
      t.createdAt.desc(),
    ),
    index('ai_operations_expiry_idx').on(t.expiresAt),
    index('ai_operations_stale_reservation_idx')
      .on(t.budgetReservedAt)
      .where(sql`${t.budgetSettledAt} IS NULL AND ${t.reservedMicros} > 0`),
  ],
)

export const aiOrganizationCostWindows = pgTable(
  'ai_organization_cost_windows',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: varchar('organization_id', { length: 255 }).notNull(),
    windowStart: timestamptz('window_start').notNull(),
    reservedMicros: bigint('reserved_micros', { mode: 'number' }).notNull().default(0),
    settledMicros: bigint('settled_micros', { mode: 'number' }).notNull().default(0),
    capMicros: bigint('cap_micros', { mode: 'number' }).notNull().default(50_000_000),
    updatedAt: timestamptz('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('ai_organization_cost_windows_month_unique').on(
      t.organizationId,
      t.windowStart,
    ),
    check(
      'ai_organization_cost_windows_valid',
      sql`${t.reservedMicros} BETWEEN 0 AND ${t.capMicros}
        AND ${t.settledMicros} BETWEEN 0 AND ${t.capMicros}
        AND ${t.reservedMicros} + ${t.settledMicros} <= ${t.capMicros}
        AND ${t.capMicros} BETWEEN 1 AND '9007199254740991'::bigint
        AND ${t.windowStart} = date_trunc('month', ${t.windowStart})`,
    ),
  ],
)

export const aiReviewAnalyses = pgTable(
  'ai_review_analyses',
  {
    organizationId: varchar('organization_id', { length: 255 }).notNull(),
    propertyId: uuid('property_id').notNull(),
    reviewId: uuid('review_id').notNull(),
    sourceEpoch: integer('source_epoch').notNull(),
    sourceRevision: bigint('source_revision', { mode: 'number' }).notNull(),
    analysisSequence: bigint('analysis_sequence', { mode: 'number' }).notNull(),
    operationId: uuid('operation_id')
      .notNull()
      .references(() => aiOperations.id, { onDelete: 'restrict' }),
    authorizationLineageId: uuid('authorization_lineage_id').notNull(),
    reviewAnalysisEpoch: integer('review_analysis_epoch').notNull(),
    propertyProfileVersion: integer('property_profile_version').notNull(),
    analysisProfileVersion: varchar('analysis_profile_version', {
      length: 100,
    }).notNull(),
    status: varchar('status', { length: 20 }).notNull(),
    unavailableReason: varchar('unavailable_reason', { length: 40 }),
    sentiment: varchar('sentiment', { length: 20 }),
    primaryCategory: varchar('primary_category', { length: 40 }),
    issueLabel: varchar('issue_label', { length: 40 }),
    attention: varchar('attention', { length: 20 }),
    // Set exactly when `attention` is 'urgent' under review-analysis-v3: the
    // reason shown in the app and never in a message (ADR 0046). Null in v2.
    urgentReason: varchar('urgent_reason', { length: 30 }),
    generatedAt: timestamptz('generated_at').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
  },
  (t) => [
    primaryKey({
      columns: [
        t.organizationId,
        t.propertyId,
        t.reviewId,
        t.sourceEpoch,
        t.sourceRevision,
        t.analysisSequence,
      ],
      name: 'ai_review_analyses_pk',
    }),
    uniqueIndex('ai_review_analyses_operation_unique').on(t.operationId),
    propertyTenantForeignKey(t, 'ai_review_analyses_tenant_fk'),
    foreignKey({
      columns: [t.organizationId, t.propertyId, t.reviewId],
      foreignColumns: [reviews.organizationId, reviews.propertyId, reviews.id],
      name: 'ai_review_analyses_review_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [
        t.organizationId,
        t.propertyId,
        t.reviewId,
        t.sourceEpoch,
        t.sourceRevision,
      ],
      foreignColumns: [
        materialReviewRevisions.organizationId,
        materialReviewRevisions.propertyId,
        materialReviewRevisions.reviewId,
        materialReviewRevisions.sourceEpoch,
        materialReviewRevisions.revision,
      ],
      name: 'ai_review_analyses_material_review_revision_fk',
    })
      .onDelete('restrict')
      .onUpdate('no action'),
    check(
      'ai_review_analyses_versions_valid',
      sql`${t.sourceEpoch} >= 0 AND ${t.sourceRevision} BETWEEN 1 AND '9007199254740991'::bigint AND ${t.analysisSequence} BETWEEN 1 AND '9007199254740991'::bigint AND ${t.reviewAnalysisEpoch} >= 1 AND ${t.propertyProfileVersion} >= 1`,
    ),
    // Two shapes, told apart by the profile that wrote the row. A v2 row keeps its
    // primary category, issue label and no Urgent reason; a v3 row has no primary
    // topic (zero mentions is a valid answer) and no issue label, and carries an
    // Urgent reason exactly when its attention is urgent.
    check(
      'ai_review_analyses_result_valid',
      sql`(
        (${t.analysisProfileVersion} <> 'review-analysis-v3' AND ${t.urgentReason} IS NULL AND (
          (${t.status} = 'ready' AND ${t.unavailableReason} IS NULL AND ${t.sentiment} IN ('positive', 'neutral', 'negative', 'mixed') AND ${t.primaryCategory} IN ('service', 'staff', 'quality', 'value', 'cleanliness', 'wait_time', 'atmosphere', 'location', 'accessibility', 'other', 'room', 'food_and_drink', 'noise', 'wifi_and_tech', 'check_in_out', 'parking', 'amenities', 'events') AND ${t.attention} IN ('urgent', 'high', 'medium', 'low') AND (${t.issueLabel} IS NULL OR ${t.issueLabel} ~ '^[a-z]+( [a-z]+){0,3}$'))
          OR (${t.status} = 'unavailable' AND ${t.unavailableReason} = 'language_not_supported' AND ${t.sentiment} IS NULL AND ${t.primaryCategory} IS NULL AND ${t.attention} IS NULL AND ${t.issueLabel} IS NULL)
        ))
        OR (${t.analysisProfileVersion} = 'review-analysis-v3' AND (
          (${t.status} = 'ready' AND ${t.unavailableReason} IS NULL AND ${t.sentiment} IS NOT NULL AND ${t.sentiment} IN ('positive', 'neutral', 'negative', 'mixed') AND ${t.primaryCategory} IS NULL AND ${t.issueLabel} IS NULL AND ${t.attention} IS NOT NULL AND ${t.attention} IN (${sqlStringList(REVIEW_ATTENTION_LEVELS_V2)})
            AND ((${t.attention} = 'urgent' AND ${t.urgentReason} IS NOT NULL AND ${t.urgentReason} IN (${sqlStringList(REVIEW_URGENT_REASONS_V3)})) OR (${t.attention} <> 'urgent' AND ${t.urgentReason} IS NULL)))
          OR (${t.status} = 'unavailable' AND ${t.unavailableReason} IS NOT NULL AND ${t.unavailableReason} = 'language_not_supported' AND ${t.sentiment} IS NULL AND ${t.primaryCategory} IS NULL AND ${t.attention} IS NULL AND ${t.issueLabel} IS NULL AND ${t.urgentReason} IS NULL)
        ))
      )`,
    ),
    check('ai_review_analyses_retention_valid', sql`${t.expiresAt} > ${t.generatedAt}`),
    index('ai_review_analyses_current_idx').on(
      t.organizationId,
      t.propertyId,
      t.reviewId,
      t.sourceEpoch,
      t.sourceRevision,
      t.analysisSequence,
    ),
    index('ai_review_analyses_expiry_idx').on(t.expiresAt),
  ],
)

export const aiPropertyAggregateContributions = pgTable(
  'ai_property_aggregate_contributions',
  {
    organizationId: varchar('organization_id', { length: 255 }).notNull(),
    propertyId: uuid('property_id').notNull(),
    reviewId: uuid('review_id').notNull(),
    sourceEpoch: integer('source_epoch').notNull(),
    sourceRevision: bigint('source_revision', { mode: 'number' }).notNull(),
    analysisSequence: bigint('analysis_sequence', { mode: 'number' }).notNull(),
    reviewAnalysisEpoch: integer('review_analysis_epoch').notNull(),
    propertyProfileVersion: integer('property_profile_version').notNull(),
    calendarProfileVersion: varchar('calendar_profile_version', {
      length: 100,
    }).notNull(),
    localDate: date('local_date', { mode: 'string' }).notNull(),
    status: varchar('status', { length: 20 }).notNull(),
    rating: integer('rating').notNull(),
    sentiment: varchar('sentiment', { length: 20 }),
    primaryCategory: varchar('primary_category', { length: 40 }),
    attention: varchar('attention', { length: 20 }),
    appliedAggregateRevision: bigint('applied_aggregate_revision', {
      mode: 'number',
    }).notNull(),
    appliedAt: timestamptz('applied_at').notNull(),
  },
  (t) => [
    primaryKey({
      columns: [
        t.organizationId,
        t.propertyId,
        t.reviewId,
        t.sourceEpoch,
        t.sourceRevision,
        t.analysisSequence,
      ],
      name: 'ai_property_aggregate_contributions_pk',
    }),
    foreignKey({
      columns: [
        t.organizationId,
        t.propertyId,
        t.reviewId,
        t.sourceEpoch,
        t.sourceRevision,
        t.analysisSequence,
      ],
      foreignColumns: [
        aiReviewAnalyses.organizationId,
        aiReviewAnalyses.propertyId,
        aiReviewAnalyses.reviewId,
        aiReviewAnalyses.sourceEpoch,
        aiReviewAnalyses.sourceRevision,
        aiReviewAnalyses.analysisSequence,
      ],
      name: 'ai_property_aggregate_contributions_analysis_fk',
    }).onDelete('cascade'),
    check(
      'ai_property_aggregate_contributions_values_valid',
      sql`${t.sourceEpoch} >= 0 AND ${t.sourceRevision} BETWEEN 1 AND '9007199254740991'::bigint AND ${t.analysisSequence} BETWEEN 1 AND '9007199254740991'::bigint AND ${t.reviewAnalysisEpoch} >= 1 AND ${t.propertyProfileVersion} >= 1 AND ${t.rating} BETWEEN 1 AND 5 AND ${t.appliedAggregateRevision} BETWEEN 1 AND '9007199254740991'::bigint`,
    ),
    // A v3 contribution has no primary category (its topics are mention rows), so a
    // ready row may leave it null; a v2 row still names one of the eighteen.
    check(
      'ai_property_aggregate_contributions_result_valid',
      sql`(
        (${t.status} = 'ready' AND ${t.sentiment} IN ('positive', 'neutral', 'negative', 'mixed') AND (${t.primaryCategory} IS NULL OR ${t.primaryCategory} IN ('service', 'staff', 'quality', 'value', 'cleanliness', 'wait_time', 'atmosphere', 'location', 'accessibility', 'other', 'room', 'food_and_drink', 'noise', 'wifi_and_tech', 'check_in_out', 'parking', 'amenities', 'events')) AND ${t.attention} IN ('urgent', 'high', 'medium', 'low'))
        OR (${t.status} = 'unavailable' AND ${t.sentiment} IS NULL AND ${t.primaryCategory} IS NULL AND ${t.attention} IS NULL)
      )`,
    ),
    index('ai_property_aggregate_contributions_date_idx').on(
      t.organizationId,
      t.propertyId,
      t.localDate,
      t.sourceEpoch,
      t.reviewAnalysisEpoch,
    ),
  ],
)
export const aiPropertyAggregateSettlements = pgTable(
  'ai_property_aggregate_settlements',
  {
    organizationId: varchar('organization_id', { length: 255 }).notNull(),
    propertyId: uuid('property_id').notNull(),
    reviewId: uuid('review_id').notNull(),
    sourceEpoch: integer('source_epoch').notNull(),
    reviewAnalysisEpoch: integer('review_analysis_epoch').notNull(),
    analysisSequence: bigint('analysis_sequence', { mode: 'number' }).notNull(),
    settledAt: timestamptz('settled_at').notNull(),
  },
  (t) => [
    primaryKey({
      columns: [
        t.organizationId,
        t.propertyId,
        t.sourceEpoch,
        t.reviewAnalysisEpoch,
        t.analysisSequence,
      ],
      name: 'ai_property_aggregate_settlements_pk',
    }),
    propertyTenantForeignKey(t, 'ai_property_aggregate_settlements_tenant_fk'),
    foreignKey({
      columns: [t.organizationId, t.propertyId, t.reviewId],
      foreignColumns: [reviews.organizationId, reviews.propertyId, reviews.id],
      name: 'ai_property_aggregate_settlements_review_fk',
    }).onDelete('cascade'),
    check(
      'ai_property_aggregate_settlements_versions_valid',
      sql`${t.sourceEpoch} >= 0 AND ${t.reviewAnalysisEpoch} >= 1 AND ${t.analysisSequence} BETWEEN 1 AND '9007199254740991'::bigint`,
    ),
    index('ai_property_aggregate_settlements_review_idx').on(
      t.organizationId,
      t.propertyId,
      t.reviewId,
      t.sourceEpoch,
      t.reviewAnalysisEpoch,
      t.analysisSequence.desc(),
    ),
  ],
)

export const aiPropertyAggregateHeads = pgTable(
  'ai_property_aggregate_heads',
  {
    organizationId: varchar('organization_id', { length: 255 }).notNull(),
    propertyId: uuid('property_id').notNull(),
    sourceEpoch: integer('source_epoch').notNull(),
    reviewAnalysisEpoch: integer('review_analysis_epoch').notNull(),
    propertyProfileVersion: integer('property_profile_version').notNull(),
    aggregateRevision: bigint('aggregate_revision', { mode: 'number' }).notNull(),
    terminalAnalysisSequence: bigint('terminal_analysis_sequence', {
      mode: 'number',
    }).notNull(),
    // Settlements applied to THIS profile generation. The settlement ledger is
    // deliberately profile-independent so an epoch survives a profile rollover,
    // but the daily aggregates and contributions are profile-scoped: a new
    // property_profile_version starts with no rows behind it. Counting coverage
    // from the ledger would therefore report a freshly rolled profile complete
    // while its window holds nothing. This counter never inherits, so a rollover
    // reports incomplete until the generation is rebuilt.
    settledAnalysisCount: bigint('settled_analysis_count', {
      mode: 'number',
    })
      .notNull()
      .default(0),
    updatedAt: timestamptz('updated_at').notNull(),
  },
  (t) => [
    primaryKey({
      columns: [
        t.organizationId,
        t.propertyId,
        t.sourceEpoch,
        t.reviewAnalysisEpoch,
        t.propertyProfileVersion,
      ],
      name: 'ai_property_aggregate_heads_pk',
    }),
    propertyTenantForeignKey(t, 'ai_property_aggregate_heads_tenant_fk'),
    check(
      'ai_property_aggregate_heads_versions_valid',
      sql`${t.sourceEpoch} >= 0 AND ${t.reviewAnalysisEpoch} >= 1 AND ${t.propertyProfileVersion} >= 1 AND ${t.aggregateRevision} BETWEEN 0 AND '9007199254740991'::bigint AND ${t.terminalAnalysisSequence} BETWEEN 0 AND '9007199254740991'::bigint`,
    ),
    check(
      'ai_property_aggregate_heads_settled_count_valid',
      sql`${t.settledAnalysisCount} >= 0 AND ${t.settledAnalysisCount} <= '9007199254740991'::bigint`,
    ),
    index('ai_property_aggregate_heads_current_idx').on(
      t.organizationId,
      t.propertyId,
      t.sourceEpoch,
      t.reviewAnalysisEpoch,
      t.propertyProfileVersion,
    ),
  ],
)
