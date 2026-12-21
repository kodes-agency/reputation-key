-- migrate:contract fafd14e5dc0b0443cffdaf1922e74f0f4ebd9957
-- Keep all historical v1/v2 records valid and store no v3 rating band or case.
ALTER TABLE "ai_draft_measurements" DROP CONSTRAINT "ai_draft_measurements_contract_valid";
--> statement-breakpoint
ALTER TABLE "ai_draft_measurements" ADD CONSTRAINT "ai_draft_measurements_contract_valid" CHECK (
  "contract" IN ('v1','v2')
  OR ("contract" = 'v3' AND "rating_band" = 'unrecorded' AND "case" IS NULL)
) NOT VALID;
