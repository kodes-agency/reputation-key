-- Scan older operations after the expansion has released its DDL lock.
ALTER TABLE "ai_operations" VALIDATE CONSTRAINT "ai_operations_draft_stage_valid";--> statement-breakpoint
ALTER TABLE "ai_operations" VALIDATE CONSTRAINT "ai_operations_draft_settlement_valid";--> statement-breakpoint
ALTER TABLE "ai_operations" VALIDATE CONSTRAINT "ai_operations_draft_classifier_fk";--> statement-breakpoint
ALTER TABLE "ai_operations" VALIDATE CONSTRAINT "ai_operations_draft_repair_fk";
