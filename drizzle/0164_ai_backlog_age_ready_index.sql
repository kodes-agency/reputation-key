-- migrate:nontransactional
-- Serves the age-staged hand-out: one Property's queued entries in priority,
-- publication-time and sequence order, scanned backward. Built concurrently
-- because the queue is written while the build runs.
CREATE INDEX CONCURRENTLY "ai_review_analysis_backlog_age_ready_idx" ON "ai_review_analysis_backlog" ("organization_id", "property_id", "priority", "reviewed_at", "analysis_sequence") WHERE "state" = 'queued';
