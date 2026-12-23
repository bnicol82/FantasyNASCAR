ALTER TYPE "public"."league_format" ADD VALUE 'one_and_done';--> statement-breakpoint
ALTER TABLE "leagues" ADD COLUMN "chops" jsonb DEFAULT '[]'::jsonb NOT NULL;