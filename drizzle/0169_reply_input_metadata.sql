-- Leave old sources untouched until the protected default and source trigger
-- are installed. A missing version never grants drafting authority.
ALTER TABLE "review_source_contents"
  ADD COLUMN "reply_input_version" uuid,
  ADD COLUMN "reply_input_recovery_run_id" uuid;
