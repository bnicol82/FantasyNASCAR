CREATE TABLE "chat_pictures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"league_id" uuid NOT NULL,
	"team_id" uuid,
	"message_id" integer,
	"position" integer DEFAULT 0 NOT NULL,
	"image" "bytea" NOT NULL,
	"bytes" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_reactions" (
	"message_id" integer NOT NULL,
	"team_id" uuid NOT NULL,
	"emoji" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_reactions_message_id_team_id_emoji_pk" PRIMARY KEY("message_id","team_id","emoji")
);
--> statement-breakpoint
CREATE TABLE "chat_votes" (
	"message_id" integer NOT NULL,
	"team_id" uuid NOT NULL,
	"choice" integer NOT NULL,
	CONSTRAINT "chat_votes_message_id_team_id_pk" PRIMARY KEY("message_id","team_id")
);
--> statement-breakpoint
ALTER TABLE "league_messages" ADD COLUMN "key" uuid;--> statement-breakpoint
ALTER TABLE "league_messages" ADD COLUMN "reply_to" integer;--> statement-breakpoint
ALTER TABLE "league_messages" ADD COLUMN "media" jsonb;--> statement-breakpoint
ALTER TABLE "league_messages" ADD COLUMN "poll" jsonb;--> statement-breakpoint
ALTER TABLE "league_messages" ADD COLUMN "edited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "chat_alerts" text DEFAULT 'mentions' NOT NULL;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "typing_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chat_pictures" ADD CONSTRAINT "chat_pictures_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_pictures" ADD CONSTRAINT "chat_pictures_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_pictures" ADD CONSTRAINT "chat_pictures_message_id_league_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."league_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_reactions" ADD CONSTRAINT "chat_reactions_message_id_league_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."league_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_reactions" ADD CONSTRAINT "chat_reactions_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_votes" ADD CONSTRAINT "chat_votes_message_id_league_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."league_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_votes" ADD CONSTRAINT "chat_votes_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_pictures_message_idx" ON "chat_pictures" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "chat_pictures_team_idx" ON "chat_pictures" USING btree ("team_id","created_at");--> statement-breakpoint
ALTER TABLE "league_messages" ADD CONSTRAINT "league_messages_key_unique" UNIQUE("key");