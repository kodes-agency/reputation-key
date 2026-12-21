-- Compatible reads precede the protected trigger and v3 check replacement.
ALTER TABLE "replies"
  ADD COLUMN "submitted_input_version" uuid,
  ADD COLUMN "origin_kind" varchar(10),
  ADD COLUMN "origin_input_version" uuid,
  ADD COLUMN "origin_selection_id" uuid,
  ADD COLUMN "origin_writer" jsonb,
  ADD COLUMN "detail_blocks" jsonb;
--> statement-breakpoint
ALTER TABLE "reply_publication_authorizations" ADD COLUMN "reviewed_input_version" uuid;
--> statement-breakpoint
ALTER TABLE "ai_draft_measurements" ADD COLUMN "undone_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "ai_draft_measurement_links" ADD COLUMN "ends_before_revision" bigint;
--> statement-breakpoint
DO $selection$
BEGIN
IF to_regclass('public.reply_local_selections') IS NULL THEN
CREATE TABLE "reply_local_selections" (
  "selection_id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id" varchar(255) NOT NULL,
  "property_id" uuid NOT NULL,
  "review_id" uuid NOT NULL,
  "reply_id" uuid NOT NULL,
  "input_version" uuid NOT NULL,
  "route" varchar(24) NOT NULL,
  "choice" jsonb NOT NULL,
  "expires_at" timestamptz NOT NULL,
  CONSTRAINT "reply_local_selections_reply_unique" UNIQUE ("organization_id", "review_id", "reply_id"),
  CONSTRAINT "reply_local_selections_review_fk" FOREIGN KEY ("organization_id", "property_id", "review_id")
    REFERENCES "reviews" ("organization_id", "property_id", "id") ON DELETE CASCADE,
  CONSTRAINT "reply_local_selections_reply_fk" FOREIGN KEY ("organization_id", "review_id", "reply_id")
    REFERENCES "replies" ("organization_id", "review_id", "id") ON DELETE CASCADE,
  CONSTRAINT "reply_local_selections_source_fk" FOREIGN KEY ("review_id")
    REFERENCES "review_source_contents" ("review_id") ON DELETE CASCADE,
  CONSTRAINT "reply_local_selections_route_valid" CHECK (route IN ('rating','short_phrase','explicit_template','library_load')),
  CONSTRAINT "reply_local_selections_choice_valid" CHECK ((jsonb_typeof(choice) = 'object' AND choice->>'version' = '1'
  AND octet_length(choice::text) BETWEEN 16 AND 8192
  AND NOT choice ?| ARRAY['text','body','rating','star','contact','signature','actor','operationId','token','requestKey','preparation']) IS TRUE)
);
CREATE INDEX "reply_local_selections_expiry_idx" ON "reply_local_selections" ("expires_at", "selection_id");
ELSIF to_regclass('public.reply_local_selections') IS NOT NULL THEN
  RAISE EXCEPTION 'A reply selection table already exists before its migration';
END IF;
END
$selection$;
--> statement-breakpoint
ALTER TABLE "replies" ADD CONSTRAINT "replies_submission_input_valid" CHECK (submitted_input_version IS NULL OR (source = 'internal' AND status = 'pending_approval')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "replies" ADD CONSTRAINT "replies_delivery_origin_valid" CHECK ((
  (origin_kind IS NULL AND origin_input_version IS NULL AND origin_selection_id IS NULL AND origin_writer IS NULL AND origin_ai_profile_version IS DISTINCT FROM 'reply-draft-v5')
  OR (source = 'internal' AND template_layer IS NULL AND template_ref IS NULL
      AND template_revision IS NULL AND template_wording_key IS NULL AND (
    (origin_kind = 'manual' AND authorship = 'human' AND origin_input_version IS NULL AND origin_selection_id IS NULL AND origin_writer IS NULL)
    OR (origin_kind = 'local' AND authorship = 'human' AND origin_input_version IS NOT NULL AND origin_selection_id IS NOT NULL AND origin_writer IS NULL AND reply_language_tag IS NOT NULL)
    OR (origin_kind = 'provider' AND authorship = 'ai_assisted' AND origin_input_version IS NOT NULL
      AND origin_selection_id IS NULL AND origin_operation_id IS NOT NULL AND origin_ai_profile_version = 'reply-draft-v5'
      AND reply_language_tag IS NOT NULL AND origin_concrete_language_tag = reply_language_tag
      AND origin_writer IS NOT NULL AND jsonb_typeof(origin_writer) = 'object'
      AND origin_writer->>'version' = '5' AND octet_length(origin_writer::text) BETWEEN 16 AND 8192)
  ))
) IS TRUE) NOT VALID;
--> statement-breakpoint
ALTER TABLE "replies" ADD CONSTRAINT "replies_detail_blocks_valid" CHECK (detail_blocks IS NULL OR (origin_kind IS NOT NULL AND
  CASE WHEN jsonb_typeof(detail_blocks) = 'array' THEN
    jsonb_array_length(detail_blocks) BETWEEN 1 AND 4 AND octet_length(detail_blocks::text) <= 8192
  ELSE false END)) NOT VALID;
--> statement-breakpoint
ALTER TABLE "ai_draft_measurements" ADD CONSTRAINT "ai_draft_measurements_undo_valid" CHECK (undone_at IS NULL OR (contract = 'v3' AND outcome = 'ready')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "ai_draft_measurement_links" ADD CONSTRAINT "ai_draft_measurement_links_end_valid" CHECK (ends_before_revision IS NULL OR (generation_id IS NOT NULL AND ends_before_revision > reply_revision AND ends_before_revision <= '9007199254740991'::bigint)) NOT VALID;
