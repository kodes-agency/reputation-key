-- migrate:nontransactional
-- Serves the lapsed-lease check: claimed entries whose lease has run out are
-- found by lease time instead of by scanning the queue. Built concurrently
-- because the queue is written while the build runs.
CREATE INDEX CONCURRENTLY "ai_review_analysis_backlog_claimed_idx" ON "ai_review_analysis_backlog" ("claimed_until") WHERE "state" = 'claimed';
