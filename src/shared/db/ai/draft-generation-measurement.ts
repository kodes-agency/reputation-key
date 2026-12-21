import {
  attempted,
  repairJoin,
  liveWriter,
  successfulWriter,
} from './draft-measurement-authority'
import { sql, type SQL } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import type {
  DraftAction,
  DraftGenerationMeasurement,
  DraftWriterMeasurement,
} from '#/shared/domain/draft-measurement'

type Executor = Parameters<Parameters<Database['transaction']>[0]>[0]

/** Advisory telemetry must not wait behind erasure or Property row locks. */
async function withMeasurementLock(
  db: Database,
  organizationId: string,
  write: (tx: Executor) => Promise<string | null>,
): Promise<string | null> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL lock_timeout = '50ms'`)
    await tx.execute(sql`SET LOCAL statement_timeout = '250ms'`)
    const lock = await tx.execute<{ acquired: boolean }>(
      sql`SELECT pg_try_advisory_xact_lock(hashtext('ai-draft-measurement'), hashtext(${organizationId})) AS acquired`,
    )
    return lock.rows[0]?.acquired ? write(tx) : null
  })
}

const flags = ({ intent, trigger }: DraftAction) =>
  sql`${intent === 'explicit' && trigger === 'draft'}, ${intent === 'explicit' && trigger === 'try_again'}, ${intent === 'explicit' && trigger === 'shorter'}, ${intent === 'explicit' && trigger === 'tone'}`

const COLUMNS = sql`
  operation_id, organization_id, property_id, review_id, actor_user_id, request_key,
  contract, intent, trigger, tone, language, rating_band, "case", provider_attempts,
  outcome, refusal_code, latency_ms, base_reply_revision, created_at, draft_pressed, try_again_pressed, shorter_pressed, tone_pressed`

/** The operation `root` must still be authorised exactly as it was admitted. */
const authority = (other: SQL = sql``) => sql`
  FROM ai_operations root
  ${other}
  JOIN reviews review ON review.id = root.review_id AND review.organization_id = root.organization_id
  JOIN review_source_contents content ON content.review_id = review.id AND content.organization_id = review.organization_id AND content.property_id = review.property_id
  JOIN ai_property_processing_profiles profile ON profile.organization_id = root.organization_id AND profile.property_id = root.property_id
  JOIN properties property ON property.organization_id = root.organization_id AND property.id = root.property_id
  JOIN ai_execution_control_heads global_control ON global_control.control_id = root.global_control_id
  JOIN ai_execution_control_heads provider_control ON provider_control.control_id = root.provider_control_id
  JOIN ai_execution_control_heads capability_control ON capability_control.control_id = root.capability_control_id
  JOIN merchant_ai_enablement merchant ON merchant.property_id = root.property_id
    AND merchant.organization_id = root.organization_id
  WHERE root.command = 'reply' AND root.execution_attempt > 0
    AND profile.profile_version = root.property_profile_version AND profile.lifecycle_state = 'active'
    AND property.lifecycle_state = 'active' AND review.source_content_state = 'active'
    AND review.source_epoch = root.source_epoch AND review.source_revision = root.source_revision
    AND global_control.generation = root.global_control_generation AND global_control.execution_state = 'enabled'
    AND provider_control.generation = root.provider_control_generation AND provider_control.execution_state = 'enabled'
    AND capability_control.generation = root.capability_control_generation AND capability_control.execution_state = 'enabled'
    AND merchant.state = 'enabled' AND merchant.capabilities @> ARRAY['reply_drafting']::text[]
    AND root.authorization_lineage_id = merchant.authorization_lineage_id
    AND root.capability_fences->>'replyDraftingEpoch' = merchant.reply_drafting_epoch::text`

const scope = (input: DraftWriterMeasurement | DraftGenerationMeasurement): SQL => sql`
  AND root.organization_id = ${input.organizationId} AND root.property_id = ${input.propertyId}::uuid
  AND root.review_id = ${input.reviewId}::uuid AND root.actor_user_id = ${input.actorUserId}`

const returnedId = (rows: readonly unknown[]) =>
  (rows[0] as { id: string } | undefined)?.id ?? null

/**
 * v1/v2 only. Only separately admitted operations count as attempts; the
 * rewrite shares its root. A v3 stage operation never takes this path.
 */
export async function recordDraftGeneration(
  db: Database,
  input: DraftGenerationMeasurement,
): Promise<string | null> {
  return withMeasurementLock(db, input.organizationId, async (tx) => {
    const result = await tx.execute(sql`
    INSERT INTO ai_draft_measurements (${COLUMNS})
    SELECT root.id, root.organization_id, root.property_id, root.review_id,
      root.actor_user_id, root.idempotency_key, ${input.contract}, ${input.intent},
      ${input.trigger}, root.tone, root.concrete_reply_language_tag,
      CASE WHEN content.rating <= 2 THEN 'low' WHEN content.rating = 3 THEN 'middle' ELSE 'high' END,
      ${input.case}, 1 + (SELECT count(*)::int FROM ai_operations child
        WHERE child.rewrite_parent_operation_id = root.id AND child.execution_attempt > 0),
      ${input.outcome}, CASE WHEN ${input.outcome} = 'ready' THEN NULL ELSE coalesce((SELECT child.failure_code FROM ai_operations child
        WHERE child.rewrite_parent_operation_id = root.id), root.failure_code, ${input.refusalCode}) END,
      ${input.latencyMs}, root.base_reply_state_revision, root.created_at, ${flags(input)}
    ${authority()} ${scope(input)}
      AND root.idempotency_key = ${input.requestKey}
      AND root.rewrite_parent_operation_id IS NULL AND root.draft_stage IS NULL
    ON CONFLICT (organization_id, actor_user_id, request_key) DO UPDATE
      SET outcome = CASE WHEN ai_draft_measurements.outcome = 'ready' THEN 'ready' ELSE excluded.outcome END,
          provider_attempts = greatest(ai_draft_measurements.provider_attempts, excluded.provider_attempts),
          refusal_code = CASE WHEN ai_draft_measurements.outcome = 'ready' THEN ai_draft_measurements.refusal_code ELSE excluded.refusal_code END,
          "case" = CASE WHEN ai_draft_measurements.outcome = 'ready' THEN ai_draft_measurements."case" ELSE excluded."case" END,
          latency_ms = CASE WHEN ai_draft_measurements.outcome = 'ready' THEN ai_draft_measurements.latency_ms ELSE excluded.latency_ms END
      WHERE ai_draft_measurements.contract <> 'v3'
    RETURNING id
  `)
    return returnedId(result.rows)
  })
}

/**
 * v3: one generation per original `write` operation, keyed by its
 * `draft_request_key`. Scope, request key, base revision, tone and language are
 * the operation's; a repair is the writer's second attempt. The rating is never
 * read: `rating_band` is the constant `unrecorded` and `case` is null. A
 * duplicate updates only the same operation under the same full scope, and a
 * late failure never overwrites `ready`.
 */
export async function recordDraftWriterGeneration(
  db: Database,
  input: DraftWriterMeasurement,
): Promise<string | null> {
  return withMeasurementLock(db, input.organizationId, async (tx) => {
    const { outcome } = input
    const result = await tx.execute(sql`
    INSERT INTO ai_draft_measurements (${COLUMNS})
    SELECT root.id, root.organization_id, root.property_id, root.review_id,
      root.actor_user_id, root.draft_request_key::text, 'v3', ${input.action.intent},
      ${input.action.trigger}, root.tone, root.concrete_reply_language_tag, 'unrecorded', NULL,
      CASE WHEN ${attempted('repair')} THEN 2 ELSE 1 END,
      ${outcome}, CASE WHEN ${outcome} = 'ready' THEN NULL ELSE coalesce(
        CASE WHEN ${attempted('repair')} THEN repair.failure_code END,
        root.failure_code, ${input.refusalCode}) END,
      ${input.latencyMs}, root.base_reply_state_revision, root.created_at, ${flags(input.action)}
    ${authority(repairJoin)} ${scope(input)}
      AND review.property_id = root.property_id AND ${liveWriter}
      AND root.id = ${input.writerOperationId}::uuid
      AND (${outcome} <> 'ready' OR ${successfulWriter})
    ON CONFLICT (organization_id, actor_user_id, request_key) DO UPDATE
      SET outcome = CASE WHEN ai_draft_measurements.outcome = 'ready' THEN 'ready' ELSE excluded.outcome END,
          provider_attempts = greatest(ai_draft_measurements.provider_attempts, excluded.provider_attempts),
          refusal_code = CASE WHEN ai_draft_measurements.outcome = 'ready' THEN ai_draft_measurements.refusal_code ELSE excluded.refusal_code END,
          latency_ms = CASE WHEN ai_draft_measurements.outcome = 'ready' THEN ai_draft_measurements.latency_ms ELSE excluded.latency_ms END
      WHERE ai_draft_measurements.contract = 'v3'
        AND ai_draft_measurements.operation_id = excluded.operation_id
        AND ai_draft_measurements.property_id = excluded.property_id
        AND ai_draft_measurements.review_id = excluded.review_id
        AND ai_draft_measurements.base_reply_revision = excluded.base_reply_revision
    RETURNING id
  `)
    return returnedId(result.rows)
  })
}
