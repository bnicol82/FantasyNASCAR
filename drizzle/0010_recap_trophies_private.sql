CREATE TABLE "private_chat_members" (
	"chat_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"seen" integer DEFAULT 0 NOT NULL,
	"typing_at" timestamp with time zone,
	CONSTRAINT "private_chat_members_chat_id_team_id_pk" PRIMARY KEY("chat_id","team_id")
);
--> statement-breakpoint
CREATE TABLE "private_chats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"league_id" uuid NOT NULL,
	"first_team_id" uuid NOT NULL,
	"second_team_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "private_chats_pair_key" UNIQUE("first_team_id","second_team_id")
);
--> statement-breakpoint
ALTER TABLE "league_messages" ADD COLUMN "private_chat_id" uuid;--> statement-breakpoint
ALTER TABLE "league_messages" ADD COLUMN "recap_week" integer;--> statement-breakpoint
ALTER TABLE "league_races" ADD COLUMN "rosters" jsonb;--> statement-breakpoint
ALTER TABLE "league_races" ADD COLUMN "recap_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "leagues" ADD COLUMN "previous_id" uuid;--> statement-breakpoint
ALTER TABLE "private_chat_members" ADD CONSTRAINT "private_chat_members_chat_id_private_chats_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."private_chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_chat_members" ADD CONSTRAINT "private_chat_members_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_chats" ADD CONSTRAINT "private_chats_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_chats" ADD CONSTRAINT "private_chats_first_team_id_teams_id_fk" FOREIGN KEY ("first_team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "private_chats" ADD CONSTRAINT "private_chats_second_team_id_teams_id_fk" FOREIGN KEY ("second_team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "private_chat_members_team_idx" ON "private_chat_members" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "private_chats_second_idx" ON "private_chats" USING btree ("second_team_id");--> statement-breakpoint
ALTER TABLE "league_messages" ADD CONSTRAINT "league_messages_private_chat_id_private_chats_id_fk" FOREIGN KEY ("private_chat_id") REFERENCES "public"."private_chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leagues" ADD CONSTRAINT "leagues_previous_id_leagues_id_fk" FOREIGN KEY ("previous_id") REFERENCES "public"."leagues"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "league_messages_private_idx" ON "league_messages" USING btree ("private_chat_id","id");--> statement-breakpoint
ALTER TABLE "leagues" ADD CONSTRAINT "leagues_previous_id_unique" UNIQUE("previous_id");