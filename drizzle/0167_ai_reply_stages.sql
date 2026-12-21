-- Additive, content-free attempt identity for the unserved two-stage reply path.
-- A request keeps its original deadline. A repair can carry only ordered fault codes.
ALTER TABLE "ai_operations" ADD COLUMN "draft_request_key" uuid;--> statement-breakpoint
ALTER TABLE "ai_operations" ADD COLUMN "draft_stage" varchar(10);--> statement-breakpoint
ALTER TABLE "ai_operations" ADD COLUMN "draft_is_first" boolean;--> statement-breakpoint
ALTER TABLE "ai_operations" ADD COLUMN "draft_decision_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_operations" ADD COLUMN "draft_intent_digest" varchar(64);--> statement-breakpoint
ALTER TABLE "ai_operations" ADD COLUMN "reply_input_version" uuid;--> statement-breakpoint
ALTER TABLE "ai_operations" ADD COLUMN "draft_deadline_epoch_millis" bigint;--> statement-breakpoint
ALTER TABLE "ai_operations" ADD COLUMN "draft_classifier_operation_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_operations" ADD COLUMN "repair_parent_operation_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_operations" ADD COLUMN "draft_style_digest" varchar(64);--> statement-breakpoint
ALTER TABLE "ai_operations" ADD COLUMN "draft_repair_faults" text[];--> statement-breakpoint
ALTER TABLE "ai_operations" ADD COLUMN "draft_interactive" boolean;--> statement-breakpoint
ALTER TABLE "ai_operations" ADD COLUMN "draft_settlement" varchar(24);--> statement-breakpoint
ALTER TABLE "ai_operations" ADD COLUMN "draft_eligible_faults" text[];--> statement-breakpoint
ALTER TABLE "ai_operations" ADD CONSTRAINT "ai_operations_draft_stage_valid" CHECK ((
  (operation_profile_version NOT IN ('reply-scenario-v1','reply-suggestion-v3')
    AND capability_runtime_profile_version IS DISTINCT FROM 'reply-drafting-runtime-v3'
    AND draft_request_key IS NULL
    AND draft_stage IS NULL
    AND draft_is_first IS NULL
    AND draft_decision_id IS NULL
    AND draft_intent_digest IS NULL
    AND reply_input_version IS NULL
    AND draft_deadline_epoch_millis IS NULL
    AND draft_classifier_operation_id IS NULL
    AND repair_parent_operation_id IS NULL
    AND draft_style_digest IS NULL
    AND draft_repair_faults IS NULL
    AND draft_interactive IS NULL)
  OR
  (command = 'reply' AND capability = 'reply_drafting' AND actor_user_id IS NOT NULL
    AND route_key = 'reply-suggestion' AND capability_runtime_profile_version = 'reply-drafting-runtime-v3'
    AND provider_deployment_profile_version = 'private-beta-global-v2'
    AND redaction_profile_version = 'reply-input-redaction-v1'
    AND provider_id = 'openai' AND provider_request_profile_version = 'openai-responses-request-profile-v1'
    AND draft_request_key IS NOT NULL AND draft_decision_id IS NOT NULL AND reply_input_version IS NOT NULL
    AND draft_intent_digest ~ '^[0-9a-f]{64}$'
    AND draft_deadline_epoch_millis BETWEEN 1 AND '9007199254740991'::bigint
    AND to_timestamp(0) + draft_deadline_epoch_millis * interval '1 millisecond' <= created_at + interval '70 seconds'
    AND to_timestamp(0) + draft_deadline_epoch_millis * interval '1 millisecond' <= expires_at
    AND ((execution_attempt = 0 AND execution_permit_id IS NULL AND draft_interactive IS NULL)
      OR (execution_attempt = 1 AND execution_permit_id IS NOT NULL AND draft_interactive IS NOT NULL))
    AND (
      (draft_stage = 'classify' AND draft_is_first AND operation_profile_version = 'reply-scenario-v1'
        AND draft_classifier_operation_id IS NULL AND repair_parent_operation_id IS NULL AND draft_style_digest IS NULL
        AND draft_repair_faults IS NULL AND delivered_at IS NULL AND reply_adoption_disposition <> 'adopted')
      OR (operation_profile_version = 'reply-suggestion-v3' AND NOT draft_is_first
        AND draft_classifier_operation_id <> id AND draft_style_digest ~ '^[0-9a-f]{64}$'
        AND ((draft_stage = 'write' AND repair_parent_operation_id IS NULL AND draft_repair_faults IS NULL)
          OR (draft_stage = 'repair' AND repair_parent_operation_id <> id
            AND repair_parent_operation_id <> draft_classifier_operation_id
            AND (draft_repair_faults IS NOT NULL AND cardinality(draft_repair_faults) BETWEEN 1 AND 5 AND draft_repair_faults = array_remove(ARRAY[
          CASE WHEN 'max_words' = ANY(draft_repair_faults) THEN 'max_words' END,
          CASE WHEN 'greeting' = ANY(draft_repair_faults) THEN 'greeting' END,
          CASE WHEN 'sign_off' = ANY(draft_repair_faults) THEN 'sign_off' END,
          CASE WHEN 'singular_voice' = ANY(draft_repair_faults) THEN 'singular_voice' END,
          CASE WHEN 'claim_as_fact' = ANY(draft_repair_faults) THEN 'claim_as_fact' END
        ], NULL)))))
    ))
) IS TRUE) NOT VALID;--> statement-breakpoint
ALTER TABLE "ai_operations" ADD CONSTRAINT "ai_operations_draft_settlement_valid" CHECK ((
   (draft_settlement IS NULL AND draft_eligible_faults IS NULL)
   OR (draft_stage IS NOT NULL AND execution_attempt = 1 AND budget_settled_at IS NOT NULL
      AND draft_settlement IN ('released','ambiguous','known_success','known_output_invalid','known_other')
      AND (draft_settlement <> 'released' OR actual_micros = 0)
      AND (draft_eligible_faults IS NULL OR (
        draft_settlement = 'known_output_invalid' AND draft_stage = 'write'
        AND state = 'failed' AND failure_code = 'output_invalid'
        AND (draft_eligible_faults IS NOT NULL AND cardinality(draft_eligible_faults) BETWEEN 1 AND 5 AND draft_eligible_faults = array_remove(ARRAY[
          CASE WHEN 'max_words' = ANY(draft_eligible_faults) THEN 'max_words' END,
          CASE WHEN 'greeting' = ANY(draft_eligible_faults) THEN 'greeting' END,
          CASE WHEN 'sign_off' = ANY(draft_eligible_faults) THEN 'sign_off' END,
          CASE WHEN 'singular_voice' = ANY(draft_eligible_faults) THEN 'singular_voice' END,
          CASE WHEN 'claim_as_fact' = ANY(draft_eligible_faults) THEN 'claim_as_fact' END
        ], NULL)))))
) IS TRUE) NOT VALID;--> statement-breakpoint
ALTER TABLE "ai_operations" ADD CONSTRAINT "ai_operations_draft_classifier_fk" FOREIGN KEY ("draft_classifier_operation_id") REFERENCES "ai_operations" ("id") NOT VALID;--> statement-breakpoint
ALTER TABLE "ai_operations" ADD CONSTRAINT "ai_operations_draft_repair_fk" FOREIGN KEY ("repair_parent_operation_id") REFERENCES "ai_operations" ("id") NOT VALID;
