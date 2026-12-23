CREATE TABLE "news_stories" (
	"id" text PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"title" text NOT NULL,
	"url" text NOT NULL,
	"words" text NOT NULL,
	"published_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "page_url" text;--> statement-breakpoint
CREATE INDEX "news_stories_published_idx" ON "news_stories" USING btree ("published_at");