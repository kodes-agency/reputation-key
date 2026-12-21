import { sql } from 'drizzle-orm'

/** A permit can be claimed before a cancelled request loses its last
 * subscriber. A terminal refusal without a reservation never reached the
 * connector. A released reservation is explicit proof of no dispatch. */
export function attempted(alias: 'root' | 'repair') {
  const op = sql.identifier(alias)
  return sql`(${op}.execution_attempt > 0
    AND ${op}.draft_settlement IS DISTINCT FROM 'released'
    AND NOT (${op}.state IN ('failed','cancelled') AND ${op}.cost_window_id IS NULL
      AND ${op}.draft_settlement IS NULL))`
}

export const repairJoin = sql`LEFT JOIN ai_operations repair ON repair.repair_parent_operation_id = root.id`
const matchesWriter = sql`(repair.id IS NULL OR (
  repair.draft_stage = 'repair'
  AND repair.operation_profile_version = root.operation_profile_version
  AND repair.draft_classifier_operation_id IS NOT DISTINCT FROM root.draft_classifier_operation_id
  AND repair.draft_request_key = root.draft_request_key
  AND repair.draft_decision_id = root.draft_decision_id
  AND repair.draft_intent_digest = root.draft_intent_digest
  AND repair.draft_style_digest = root.draft_style_digest
  AND repair.reply_input_version = root.reply_input_version
  AND repair.authorization_lineage_id = root.authorization_lineage_id
  AND repair.organization_id = root.organization_id
  AND repair.property_id = root.property_id
  AND repair.actor_user_id = root.actor_user_id
  AND repair.review_id = root.review_id
  AND repair.source_epoch = root.source_epoch AND repair.source_revision = root.source_revision
  AND repair.base_reply_state_revision = root.base_reply_state_revision
))`

/** Bind every write to the original operation, including the repair if present.
 * A request key is browser input. It cannot identify a generation on its own. */
export const liveWriter = sql`(
  root.command = 'reply' AND root.capability = 'reply_drafting'
  AND root.operation_profile_version = 'reply-suggestion-v3'
  AND root.capability_runtime_profile_version = 'reply-drafting-runtime-v3'
  AND root.draft_stage = 'write' AND root.draft_request_key IS NOT NULL
  AND root.repair_parent_operation_id IS NULL AND root.base_reply_state_revision IS NOT NULL
  AND root.expires_at > clock_timestamp() AND ${attempted('root')} AND ${matchesWriter}
)`

/** Keep the cost of an ambiguous send, without reporting a ready draft. */
export const successfulWriter = sql`(
  (repair.id IS NULL AND root.state = 'succeeded' AND root.draft_settlement = 'known_success')
  OR (repair.id IS NOT NULL AND root.state = 'failed' AND root.draft_settlement = 'known_output_invalid'
    AND repair.state = 'succeeded' AND repair.draft_settlement = 'known_success'
    AND repair.expires_at > clock_timestamp())
)`

/** Events and adoption can refer only to that same ready generation. */
export const readyMeasurement = sql`
  FROM ai_operations root ${repairJoin}
  WHERE m.contract = 'v3' AND m.outcome = 'ready'
    AND m.operation_id = root.id AND m.request_key = root.draft_request_key::text
    AND m.organization_id = root.organization_id AND m.property_id = root.property_id
    AND m.review_id = root.review_id AND m.actor_user_id = root.actor_user_id
    AND m.base_reply_revision = root.base_reply_state_revision
    AND m.provider_attempts = CASE WHEN repair.id IS NULL THEN 1 ELSE 2 END
    AND ${liveWriter} AND ${successfulWriter}`
