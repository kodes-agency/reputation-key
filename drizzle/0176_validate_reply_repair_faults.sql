-- Scan older operations after the replacement has released its DDL lock.
ALTER TABLE "ai_operations" VALIDATE CONSTRAINT "ai_operations_draft_stage_valid";
--> statement-breakpoint
ALTER TABLE "ai_operations" VALIDATE CONSTRAINT "ai_operations_draft_settlement_valid";
