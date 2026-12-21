-- migrate:nontransactional
-- migrate:contract d1b161412e766132ebf99f155acfbc16f86a874a
-- The compatibility release still serves v2 and writes no staged attempts.
CREATE UNIQUE INDEX CONCURRENTLY "ai_draft_stage_unique" ON "ai_operations" ("organization_id", "actor_user_id", "draft_request_key", "draft_stage") WHERE "draft_stage" IS NOT NULL;
