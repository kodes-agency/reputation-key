-- migrate:nontransactional
CREATE UNIQUE INDEX CONCURRENTLY "reply_input_version_scope_unique" ON "review_source_contents" ("organization_id", "property_id", "review_id", "reply_input_version");
