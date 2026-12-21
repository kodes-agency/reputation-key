-- Do not infer identity or mint replacement windows for earlier approvals.
ALTER TABLE "replies" ADD COLUMN "adoption_id" uuid;
--> statement-breakpoint
ALTER TABLE "reply_publication_authorizations"
  ADD COLUMN "adoption_id" uuid,
  ADD COLUMN "adoption_expires_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "replies" ADD CONSTRAINT "replies_adoption_identity_valid"
  CHECK ((adoption_id IS NOT NULL) = (origin_kind IS NOT DISTINCT FROM 'provider')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "reply_publication_authorizations"
  ADD CONSTRAINT "reply_publication_adoption_valid"
  CHECK ((adoption_id IS NULL AND adoption_expires_at IS NULL)
    OR (adoption_id IS NOT NULL AND adoption_expires_at IS NOT NULL
      AND reviewed_input_version IS NOT NULL)) NOT VALID;
