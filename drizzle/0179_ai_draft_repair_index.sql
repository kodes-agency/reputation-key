-- migrate:nontransactional
-- migrate:contract d1b161412e766132ebf99f155acfbc16f86a874a
-- A settled writer operation can have only one repair child.
CREATE UNIQUE INDEX CONCURRENTLY "ai_draft_repair_unique" ON "ai_operations" ("repair_parent_operation_id") WHERE "repair_parent_operation_id" IS NOT NULL;
