-- migrate:nontransactional
-- migrate:contract fafd14e5dc0b0443cffdaf1922e74f0f4ebd9957
-- Build online before attaching the tenant and input key used by selections.
CREATE UNIQUE INDEX CONCURRENTLY "reply_input_version_scope_unique" ON "review_source_contents" ("organization_id", "property_id", "review_id", "reply_input_version");
