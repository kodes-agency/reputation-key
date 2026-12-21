-- Rehearsal of the protected selection-source checkpoint in an isolated
-- database. It follows the concurrent build in reply-selection-source-index.sql
-- and the rotation trigger in rotate-reply-input-version.sql.
ALTER TABLE public.review_source_contents
  ADD CONSTRAINT "reply_input_version_scope_unique"
  UNIQUE USING INDEX "reply_input_version_scope_unique";
--> statement-breakpoint
-- A version change must find no selection left on the old input: the trigger
-- below removes it first, and RESTRICT fails closed if that ever stops.
ALTER TABLE public.reply_local_selections
  ADD CONSTRAINT "reply_local_selections_input_fk"
  FOREIGN KEY ("organization_id", "property_id", "review_id", "input_version")
  REFERENCES public.review_source_contents
    ("organization_id", "property_id", "review_id", "reply_input_version")
  ON UPDATE RESTRICT ON DELETE CASCADE NOT VALID;
--> statement-breakpoint
ALTER TABLE public.reply_local_selections
  VALIDATE CONSTRAINT "reply_local_selections_input_fk";
--> statement-breakpoint
CREATE FUNCTION public.follow_reply_selection_source_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  checked_at timestamptz := clock_timestamp();
BEGIN
  -- Runs after rotate_reply_input_version_v1 has settled NEW's version.
  -- Touches only selections: never the reply, its text or any counter.
  IF NEW.reply_input_version IS DISTINCT FROM OLD.reply_input_version
    OR OLD.content_expires_at <= checked_at
    OR NEW.content_expires_at <= checked_at
    OR ROW(NEW.organization_id, NEW.property_id, NEW.review_id)
       IS DISTINCT FROM ROW(OLD.organization_id, OLD.property_id, OLD.review_id)
  THEN
    DELETE FROM public.reply_local_selections s
     WHERE s.organization_id = OLD.organization_id
       AND s.property_id = OLD.property_id
       AND s.review_id = OLD.review_id;
    RETURN NEW;
  END IF;
  DELETE FROM public.reply_local_selections s
   WHERE s.organization_id = OLD.organization_id
     AND s.property_id = OLD.property_id
     AND s.review_id = OLD.review_id
     AND s.expires_at <= checked_at;
  -- A shorter source deadline shortens the selection. A renewal never
  -- extends it here; the owning writer may do so under the guard below.
  IF NEW.content_expires_at < OLD.content_expires_at THEN
    UPDATE public.reply_local_selections s
       SET expires_at = NEW.content_expires_at
     WHERE s.organization_id = OLD.organization_id
       AND s.property_id = OLD.property_id
       AND s.review_id = OLD.review_id
       AND s.expires_at > NEW.content_expires_at;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Same timing as review_source_contents_reply_input_version; PostgreSQL fires
-- row triggers by name, so this one sees the settled version.
CREATE TRIGGER review_source_contents_reply_selection
BEFORE UPDATE ON public.review_source_contents
FOR EACH ROW EXECUTE FUNCTION public.follow_reply_selection_source_v1();
--> statement-breakpoint
CREATE FUNCTION public.guard_reply_local_selection_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  checked_at timestamptz := clock_timestamp();
  source_version uuid;
  source_deadline timestamptz;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF ROW(NEW.selection_id, NEW.organization_id, NEW.property_id, NEW.review_id,
           NEW.reply_id, NEW.input_version, NEW.route, NEW.choice)
       IS DISTINCT FROM
       ROW(OLD.selection_id, OLD.organization_id, OLD.property_id, OLD.review_id,
           OLD.reply_id, OLD.input_version, OLD.route, OLD.choice)
    THEN
      RAISE EXCEPTION 'A reply selection is replaced, never rewritten';
    END IF;
    IF NEW.expires_at <= OLD.expires_at THEN
      RETURN NEW;
    END IF;
    IF OLD.expires_at <= checked_at THEN
      RAISE EXCEPTION 'An expired reply selection cannot be renewed';
    END IF;
  END IF;
  IF NEW.expires_at <= checked_at THEN
    RAISE EXCEPTION 'A reply selection must end in the future';
  END IF;
  SELECT c.reply_input_version, c.content_expires_at
    INTO source_version, source_deadline
    FROM public.review_source_contents c
   WHERE c.review_id = NEW.review_id
     AND c.organization_id = NEW.organization_id
     AND c.property_id = NEW.property_id
     FOR SHARE;
  IF NOT FOUND OR source_version IS DISTINCT FROM NEW.input_version THEN
    RAISE EXCEPTION 'A reply selection needs its current review input';
  END IF;
  IF source_deadline <= checked_at THEN
    RAISE EXCEPTION 'A reply selection needs a live review input';
  END IF;
  IF NEW.expires_at > source_deadline THEN
    RAISE EXCEPTION 'A reply selection cannot outlive its review input';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER reply_local_selections_guard
BEFORE INSERT OR UPDATE ON public.reply_local_selections
FOR EACH ROW EXECUTE FUNCTION public.guard_reply_local_selection_v1();
