-- migrate:nontransactional
-- migrate:contract d1b161412e766132ebf99f155acfbc16f86a874a
-- Only one first operation can own a staged request for this actor.
CREATE UNIQUE INDEX CONCURRENTLY "ai_draft_first_unique" ON "ai_operations" ("organization_id", "actor_user_id", "draft_request_key") WHERE "draft_is_first" = true;
