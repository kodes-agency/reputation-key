-- migrate:contract fafd14e5dc0b0443cffdaf1922e74f0f4ebd9957
-- Keep the historical provenance arms and add a complete origin for v5.
ALTER TABLE "replies" DROP CONSTRAINT "replies_ai_provenance_valid";
--> statement-breakpoint
ALTER TABLE "replies" ADD CONSTRAINT "replies_ai_provenance_valid" CHECK ((
        (
          "replies"."authorship" = 'ai_assisted'
          AND "replies"."origin_operation_id" IS NOT NULL
          AND "replies"."origin_source_epoch" >= 0
          AND "replies"."origin_source_revision" >= 1
          AND "replies"."origin_base_reply_state_revision" BETWEEN 0 AND '9007199254740991'::bigint
          AND "replies"."origin_reply_drafting_epoch" >= 1
          AND "replies"."origin_property_profile_version" >= 1
          AND (
            (
              "replies"."origin_ai_profile_version" = 'reply-suggestion-v1'
              AND "replies"."origin_reply_template_id" IN (
                'appreciation_positive',
                'appreciation_neutral',
                'recovery_service',
                'acknowledge_concern'
              )
              AND "replies"."origin_reply_template_catalogue_version" = 'gbp-reply-template-catalogue-v1'
              AND "replies"."origin_reply_template_catalogue_digest" = 'ff5f572e9c8ce06fc384bdc4cdd911457510fdd0daed571a53d2348faa8bd89f'
            )
            OR (
              "replies"."origin_ai_profile_version" IN ('reply-draft-v1', 'reply-draft-v2', 'reply-draft-v3')
              AND "replies"."origin_reply_template_id" IS NULL
              AND "replies"."origin_reply_template_catalogue_version" IS NULL
              AND "replies"."origin_reply_template_catalogue_digest" IS NULL
              AND "replies"."origin_template_group" IN ('en-Latn', 'bg-Cyrl')
            )
            OR (
              "replies"."origin_ai_profile_version" = 'reply-draft-v4'
              AND "replies"."origin_reply_template_id" IS NULL
              AND "replies"."origin_reply_template_catalogue_version" IS NULL
              AND "replies"."origin_reply_template_catalogue_digest" IS NULL
              AND "replies"."origin_template_group" IN ('en-Latn', 'es-Latn', 'bg-Cyrl')
            )
            OR (
              "replies"."origin_ai_profile_version" = 'reply-draft-v5'
              AND "replies"."origin_reply_template_id" IS NULL
              AND "replies"."origin_reply_template_catalogue_version" IS NULL
              AND "replies"."origin_reply_template_catalogue_digest" IS NULL
              AND num_nonnulls("replies"."origin_source_epoch", "replies"."origin_source_revision",
                "replies"."origin_base_reply_state_revision", "replies"."origin_reply_drafting_epoch",
                "replies"."origin_property_profile_version", "replies"."origin_template_group") = 6
              AND "replies"."origin_template_group" IN ('en-Latn', 'es-Latn', 'bg-Cyrl')
            )
          )
          AND "replies"."origin_template_group" IN (
            'en-Latn', 'es-Latn', 'fr-Latn', 'de-Latn', 'pt-Latn',
            'it-Latn', 'nl-Latn', 'pl-Latn', 'tr-Latn', 'uk-Cyrl',
            'ru-Cyrl', 'ar-Arab', 'he-Hebr', 'hi-Deva', 'bn-Beng',
            'ta-Taml', 'th-Thai', 'vi-Latn', 'id-Latn', 'zh-Hans',
            'zh-Hant', 'ja-Jpan', 'ko-Kore', 'bg-Cyrl'
          )
          AND (
            "replies"."origin_concrete_language_tag" = "replies"."origin_template_group"
            OR "replies"."origin_concrete_language_tag" ~~ ("replies"."origin_template_group" || '-%')
          )
          AND "replies"."ai_draft_expires_at" IS NOT NULL
        )
        OR (
          "replies"."origin_operation_id" IS NULL
          AND "replies"."origin_source_epoch" IS NULL
          AND "replies"."origin_source_revision" IS NULL
          AND "replies"."origin_base_reply_state_revision" IS NULL
          AND "replies"."origin_reply_drafting_epoch" IS NULL
          AND "replies"."origin_property_profile_version" IS NULL
          AND "replies"."origin_ai_profile_version" IS NULL
          AND "replies"."origin_reply_template_id" IS NULL
          AND "replies"."origin_reply_template_catalogue_version" IS NULL
          AND "replies"."origin_reply_template_catalogue_digest" IS NULL
          AND "replies"."origin_concrete_language_tag" IS NULL
          AND "replies"."origin_template_group" IS NULL
          AND "replies"."ai_draft_expires_at" IS NULL
        )
      )) NOT VALID;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.increment_reply_state_revision()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path = pg_catalog, public
AS $function$
DECLARE
  material_change boolean;
  authorship_changed boolean;
  legacy_changed boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."source" = 'google_sync' THEN
      IF NEW."authorship" IS NOT NULL OR NEW."ai_generated" THEN
        RAISE EXCEPTION 'Google reply mirrors cannot claim authorship';
      END IF;
      NEW."authorship" := NULL;
      NEW."ai_generated" := false;
    ELSE
      IF NEW."authorship" IS NULL THEN
        NEW."authorship" := CASE
          WHEN NEW."ai_generated" THEN 'ai_assisted'::"reply_authorship"
          ELSE 'human'::"reply_authorship"
        END;
      ELSE
        NEW."ai_generated" := NEW."authorship" = 'ai_assisted';
      END IF;
      IF NEW."state_revision" <> 1 THEN
        RAISE EXCEPTION 'new Reply state revision must be 1';
      END IF;
      PERFORM "advance_review_reply_state_revision_v1"(
        NEW."review_id",
        NEW."organization_id"
      );
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."review_id" IS DISTINCT FROM OLD."review_id"
    OR NEW."organization_id" IS DISTINCT FROM OLD."organization_id"
    OR NEW."source" IS DISTINCT FROM OLD."source"
  THEN
    RAISE EXCEPTION 'Reply ownership and source are immutable';
  END IF;

  IF OLD.origin_kind = 'provider' AND NEW.origin_kind = 'provider'
    AND ((NEW.origin_operation_id IS NOT DISTINCT FROM OLD.origin_operation_id
          AND (NEW.adoption_id IS DISTINCT FROM OLD.adoption_id
               OR NEW.ai_draft_expires_at IS DISTINCT FROM OLD.ai_draft_expires_at
               OR NEW.origin_writer IS DISTINCT FROM OLD.origin_writer))
         OR (NEW.origin_operation_id IS DISTINCT FROM OLD.origin_operation_id
             AND NEW.adoption_id IS NOT DISTINCT FROM OLD.adoption_id)) THEN
    RAISE EXCEPTION 'Provider adoption is immutable';
  END IF;

  IF OLD.status = 'pending_approval' THEN
    IF NEW.status <> 'pending_approval' THEN
      NEW.submitted_input_version := NULL;
    ELSIF NEW.submitted_input_version IS DISTINCT FROM OLD.submitted_input_version
      AND NOT (NEW.submitted_input_version IS NULL AND NEW.text = ''
        AND NEW.origin_kind IS NULL AND NEW.submitted_by IS NULL) THEN
      RAISE EXCEPTION 'Reviewed submission input is immutable';
    END IF;
  END IF;

  -- A body edit ends the previous proof. A new approved selection can have
  -- identical public text. Its identity, never an RPC nonce, distinguishes it.
  IF NEW.text IS DISTINCT FROM OLD.text AND (
    (OLD.origin_kind = 'local' AND NEW.origin_kind = 'local' AND NEW.origin_selection_id IS NOT DISTINCT FROM OLD.origin_selection_id)
    OR (OLD.origin_kind = 'provider' AND NEW.origin_kind = 'provider' AND NEW.origin_operation_id IS NOT DISTINCT FROM OLD.origin_operation_id)
  ) THEN
    NEW.origin_kind := 'manual';
    NEW.origin_input_version := NULL;
    NEW.origin_selection_id := NULL;
    NEW.adoption_id := NULL;
    NEW.origin_writer := NULL;
    NEW.authorship := 'human';
    NEW.ai_generated := false;
  END IF;

  IF NEW."source" = 'google_sync' THEN
    IF NEW."authorship" IS NOT NULL OR NEW."ai_generated" THEN
      RAISE EXCEPTION 'Google reply mirrors cannot claim authorship';
    END IF;
    NEW."authorship" := NULL;
    NEW."ai_generated" := false;
  ELSE
    authorship_changed := NEW."authorship" IS DISTINCT FROM OLD."authorship";
    legacy_changed := NEW."ai_generated" IS DISTINCT FROM OLD."ai_generated";

    IF authorship_changed AND legacy_changed THEN
      IF NEW."authorship" IS NULL
        OR NEW."ai_generated" IS DISTINCT FROM
          (NEW."authorship" = 'ai_assisted')
      THEN
        RAISE EXCEPTION 'contradictory Reply authorship fields';
      END IF;
    ELSIF authorship_changed THEN
      IF NEW."authorship" IS NULL THEN
        RAISE EXCEPTION 'internal Reply authorship is required';
      END IF;
      NEW."ai_generated" := NEW."authorship" = 'ai_assisted';
    ELSIF legacy_changed THEN
      NEW."authorship" := CASE
        WHEN NEW."ai_generated" THEN 'ai_assisted'::"reply_authorship"
        ELSE 'human'::"reply_authorship"
      END;
    END IF;

    IF NEW."authorship" IS NULL THEN
      RAISE EXCEPTION 'internal Reply authorship is required';
    END IF;
  END IF;

  IF NEW."authorship" IS DISTINCT FROM 'ai_assisted'::"reply_authorship" THEN
    NEW."origin_operation_id" := NULL;
    NEW."origin_source_epoch" := NULL;
    NEW."origin_source_revision" := NULL;
    NEW."origin_base_reply_state_revision" := NULL;
    NEW."origin_reply_drafting_epoch" := NULL;
    NEW."origin_property_profile_version" := NULL;
    NEW."origin_ai_profile_version" := NULL;
    NEW."origin_reply_template_id" := NULL;
    NEW."origin_reply_template_catalogue_version" := NULL;
    NEW."origin_reply_template_catalogue_digest" := NULL;
    NEW."origin_concrete_language_tag" := NULL;
    NEW."origin_template_group" := NULL;
    NEW."ai_draft_expires_at" := NULL;
    NEW.adoption_id := NULL;
    NEW.origin_writer := NULL;
    IF NEW.origin_kind = 'provider' THEN
      NEW.origin_kind := 'manual';
      NEW.origin_input_version := NULL;
    END IF;
    IF NEW.text = '' THEN
      NEW.origin_input_version := NULL;
      NEW.origin_selection_id := NULL;
      NEW.origin_kind := NULL;
      NEW.detail_blocks := NULL;
    END IF;
  END IF;

  material_change := NEW."source" = 'internal' AND (
    NEW."text" IS DISTINCT FROM OLD."text"
    OR NEW."status" IS DISTINCT FROM OLD."status"
    OR NEW."origin_kind" IS DISTINCT FROM OLD."origin_kind"
    OR NEW."origin_input_version" IS DISTINCT FROM OLD."origin_input_version"
    OR NEW."origin_selection_id" IS DISTINCT FROM OLD."origin_selection_id"
    OR NEW."adoption_id" IS DISTINCT FROM OLD."adoption_id"
    OR NEW."origin_writer" IS DISTINCT FROM OLD."origin_writer"
    OR NEW."detail_blocks" IS DISTINCT FROM OLD."detail_blocks"
    OR ((OLD.origin_kind IS NOT NULL OR NEW.origin_kind IS NOT NULL)
      AND NEW."reply_language_tag" IS DISTINCT FROM OLD."reply_language_tag")
    OR NEW."submitted_input_version" IS DISTINCT FROM OLD."submitted_input_version"
    OR NEW."authorship" IS DISTINCT FROM OLD."authorship"
    OR NEW."origin_operation_id" IS DISTINCT FROM OLD."origin_operation_id"
    OR NEW."origin_source_epoch" IS DISTINCT FROM OLD."origin_source_epoch"
    OR NEW."origin_source_revision" IS DISTINCT FROM OLD."origin_source_revision"
    OR NEW."origin_base_reply_state_revision" IS DISTINCT FROM OLD."origin_base_reply_state_revision"
    OR NEW."origin_reply_drafting_epoch" IS DISTINCT FROM OLD."origin_reply_drafting_epoch"
    OR NEW."origin_property_profile_version" IS DISTINCT FROM OLD."origin_property_profile_version"
    OR NEW."origin_ai_profile_version" IS DISTINCT FROM OLD."origin_ai_profile_version"
    OR NEW."origin_reply_template_id" IS DISTINCT FROM OLD."origin_reply_template_id"
    OR NEW."origin_reply_template_catalogue_version" IS DISTINCT FROM OLD."origin_reply_template_catalogue_version"
    OR NEW."origin_reply_template_catalogue_digest" IS DISTINCT FROM OLD."origin_reply_template_catalogue_digest"
    OR NEW."origin_concrete_language_tag" IS DISTINCT FROM OLD."origin_concrete_language_tag"
    OR NEW."origin_template_group" IS DISTINCT FROM OLD."origin_template_group"
    OR NEW."ai_draft_expires_at" IS DISTINCT FROM OLD."ai_draft_expires_at"
  );

  IF material_change THEN
    IF NEW."state_revision" = OLD."state_revision" THEN
      NEW."state_revision" := OLD."state_revision" + 1;
    ELSIF NEW."state_revision" <> OLD."state_revision" + 1 THEN
      RAISE EXCEPTION 'invalid Reply state revision transition';
    END IF;
    PERFORM "advance_review_reply_state_revision_v1"(
      NEW."review_id",
      NEW."organization_id"
    );
  ELSIF NEW."state_revision" IS DISTINCT FROM OLD."state_revision" THEN
    RAISE EXCEPTION 'Reply state revision changed without a material transition';
  END IF;

  RETURN NEW;
END;
$function$
;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.invalidate_ai_reply_adoption_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path = pg_catalog, public
AS $function$
DECLARE
  origin_operation_id_value uuid;
  invalidated boolean;
BEGIN
  origin_operation_id_value := OLD."origin_operation_id";
  IF origin_operation_id_value IS NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  invalidated := TG_OP = 'DELETE';
  IF TG_OP = 'UPDATE' THEN
    invalidated :=
      NEW."text" IS DISTINCT FROM OLD."text"
      OR NEW."authorship" IS DISTINCT FROM OLD."authorship"
      OR NEW."origin_kind" IS DISTINCT FROM OLD."origin_kind"
      OR NEW."origin_input_version" IS DISTINCT FROM OLD."origin_input_version"
      OR NEW."origin_selection_id" IS DISTINCT FROM OLD."origin_selection_id"
      OR NEW."adoption_id" IS DISTINCT FROM OLD."adoption_id"
      OR NEW."origin_writer" IS DISTINCT FROM OLD."origin_writer"
      OR NEW."detail_blocks" IS DISTINCT FROM OLD."detail_blocks"
      OR ((OLD.origin_kind IS NOT NULL OR NEW.origin_kind IS NOT NULL)
        AND NEW."reply_language_tag" IS DISTINCT FROM OLD."reply_language_tag")
      OR NEW."origin_operation_id" IS DISTINCT FROM OLD."origin_operation_id"
      OR NEW."origin_source_epoch" IS DISTINCT FROM OLD."origin_source_epoch"
      OR NEW."origin_source_revision" IS DISTINCT FROM OLD."origin_source_revision"
      OR NEW."origin_base_reply_state_revision" IS DISTINCT FROM OLD."origin_base_reply_state_revision"
      OR NEW."origin_reply_drafting_epoch" IS DISTINCT FROM OLD."origin_reply_drafting_epoch"
      OR NEW."origin_property_profile_version" IS DISTINCT FROM OLD."origin_property_profile_version"
      OR NEW."origin_ai_profile_version" IS DISTINCT FROM OLD."origin_ai_profile_version"
      OR NEW."origin_reply_template_id" IS DISTINCT FROM OLD."origin_reply_template_id"
      OR NEW."origin_reply_template_catalogue_version" IS DISTINCT FROM OLD."origin_reply_template_catalogue_version"
      OR NEW."origin_reply_template_catalogue_digest" IS DISTINCT FROM OLD."origin_reply_template_catalogue_digest"
      OR NEW."origin_concrete_language_tag" IS DISTINCT FROM OLD."origin_concrete_language_tag"
      OR NEW."origin_template_group" IS DISTINCT FROM OLD."origin_template_group"
      OR NEW."ai_draft_expires_at" IS DISTINCT FROM OLD."ai_draft_expires_at";
  END IF;

  IF invalidated THEN
    UPDATE "ai_operations"
    SET
      "reply_adoption_disposition" = 'invalidated',
      "updated_at" = transaction_timestamp()
    WHERE "id" = origin_operation_id_value
      AND "command" = 'reply'
      AND "reply_adoption_disposition" = 'adopted';
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$
;
