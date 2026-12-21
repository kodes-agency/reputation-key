-- migrate:contract d1b161412e766132ebf99f155acfbc16f86a874a
-- New sources get a version, and updates rotate it when the reviewed input
-- changes. Leave existing rows for the bounded backfill; this file does not scan them.
ALTER TABLE public.review_source_contents
  ALTER COLUMN reply_input_version SET DEFAULT gen_random_uuid();
--> statement-breakpoint
CREATE FUNCTION public.rotate_reply_input_version_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.reply_input_recovery_run_id IS NOT NULL AND NEW.reply_input_recovery_run_id IS NULL THEN
    RAISE EXCEPTION 'A reply recovery marker cannot be cleared';
  END IF;
  IF OLD.reply_input_version IS NULL
    OR NEW.reply_input_version IS DISTINCT FROM OLD.reply_input_version
    OR NEW.reply_input_recovery_run_id IS DISTINCT FROM OLD.reply_input_recovery_run_id
    OR (NEW.content_expires_at > OLD.content_expires_at AND
        OLD.content_expires_at <= GREATEST(NEW.last_fetched_at, clock_timestamp()))
    OR ROW(NEW.organization_id, NEW.property_id, NEW.review_id, NEW.platform,
           NEW.external_location_id, NEW.external_id, NEW.google_connection_id,
           NEW.source_epoch, NEW.source_revision, NEW.ai_source_digest,
           NEW.ai_source_byte_length, NEW.text, NEW.translated_text, NEW.rating,
           NEW.language_code, NEW.reviewer_name, NEW.reviewed_at)
       IS DISTINCT FROM
       ROW(OLD.organization_id, OLD.property_id, OLD.review_id, OLD.platform,
           OLD.external_location_id, OLD.external_id, OLD.google_connection_id,
           OLD.source_epoch, OLD.source_revision, OLD.ai_source_digest,
           OLD.ai_source_byte_length, OLD.text, OLD.translated_text, OLD.rating,
           OLD.language_code, OLD.reviewer_name, OLD.reviewed_at)
  THEN
    NEW.reply_input_version := gen_random_uuid();
  ELSE
    NEW.reply_input_version := OLD.reply_input_version;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER review_source_contents_reply_input_version
BEFORE UPDATE ON public.review_source_contents
FOR EACH ROW EXECUTE FUNCTION public.rotate_reply_input_version_v1();
--> statement-breakpoint
ALTER TABLE public.review_source_contents
  ADD CONSTRAINT reply_input_version_present CHECK (reply_input_version IS NOT NULL) NOT VALID;
