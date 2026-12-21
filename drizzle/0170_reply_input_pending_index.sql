-- migrate:nontransactional
CREATE INDEX CONCURRENTLY "reply_input_pending_idx" ON "review_source_contents" ("organization_id", "property_id", "review_id") WHERE "reply_input_version" IS NULL;
