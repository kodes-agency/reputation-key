-- Where the Inbox of a Property starts. `inbox_starts_at` is that moment; null
-- means no line, so every review counts as new work. `inbox_history` is the
-- answer somebody gave ('30_days', '3_months', '12_months' or 'all'); null
-- means the question is not answered yet and the line of 30 days applies.
ALTER TABLE "properties" ADD COLUMN "inbox_starts_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "inbox_history" character varying(16);
