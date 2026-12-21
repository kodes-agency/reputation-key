ALTER TABLE "replies" VALIDATE CONSTRAINT "replies_submission_input_valid";
--> statement-breakpoint
ALTER TABLE "replies" VALIDATE CONSTRAINT "replies_delivery_origin_valid";
--> statement-breakpoint
ALTER TABLE "replies" VALIDATE CONSTRAINT "replies_detail_blocks_valid";
--> statement-breakpoint
ALTER TABLE "ai_draft_measurements" VALIDATE CONSTRAINT "ai_draft_measurements_undo_valid";
--> statement-breakpoint
ALTER TABLE "ai_draft_measurement_links" VALIDATE CONSTRAINT "ai_draft_measurement_links_end_valid";
