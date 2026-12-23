ALTER TABLE "lineups" ADD COLUMN "starters_before" jsonb;--> statement-breakpoint
ALTER TABLE "lineups" ADD COLUMN "garage_before" jsonb;--> statement-breakpoint
ALTER TABLE "races" ADD COLUMN "qualifying_at" timestamp with time zone;