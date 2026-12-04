-- The review's own publication time on each Review Analysis backlog entry, so
-- the hand-out can stage history by age without a join per claimed row.
-- Nullable with no default: older processes neither read nor write the column,
-- and an entry written without it is handed out as the newest stage. A nullable
-- column without a default rewrites nothing and holds its lock only for the
-- catalogue change.
ALTER TABLE "ai_review_analysis_backlog" ADD COLUMN "reviewed_at" timestamp with time zone;
