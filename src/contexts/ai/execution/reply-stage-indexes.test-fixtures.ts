/** Transactional equivalents for catalogue tests on temporary tables. */
export const STAGE = `CREATE UNIQUE INDEX "ai_draft_stage_unique" ON "ai_operations"
  ("organization_id", "actor_user_id", "draft_request_key", "draft_stage")
  WHERE draft_stage IS NOT NULL`
export const FIRST = `CREATE UNIQUE INDEX "ai_draft_first_unique" ON "ai_operations"
  ("organization_id", "actor_user_id", "draft_request_key")
  WHERE draft_is_first = true`
export const REPAIR = `CREATE UNIQUE INDEX "ai_draft_repair_unique" ON "ai_operations"
  ("repair_parent_operation_id")
  WHERE repair_parent_operation_id IS NOT NULL`
