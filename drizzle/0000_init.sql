CREATE TYPE "public"."draft_status" AS ENUM('scheduled', 'live', 'paused', 'complete');--> statement-breakpoint
CREATE TYPE "public"."league_format" AS ENUM('season_draft', 'weekly_starts', 'weekly_draft');--> statement-breakpoint
CREATE TYPE "public"."race_status" AS ENUM('scheduled', 'live', 'final');--> statement-breakpoint
CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "draft_picks" (
	"draft_id" uuid NOT NULL,
	"pick" integer NOT NULL,
	"team_id" uuid NOT NULL,
	"driver_id" integer NOT NULL,
	"auto" boolean DEFAULT false NOT NULL,
	CONSTRAINT "draft_picks_draft_id_pick_pk" PRIMARY KEY("draft_id","pick")
);
--> statement-breakpoint
CREATE TABLE "draft_queues" (
	"draft_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"driver_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "draft_queues_draft_id_team_id_pk" PRIMARY KEY("draft_id","team_id")
);
--> statement-breakpoint
CREATE TABLE "drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"league_id" uuid NOT NULL,
	"race_id" integer,
	"status" "draft_status" DEFAULT 'scheduled' NOT NULL,
	"scheduled_at" timestamp with time zone,
	"order" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rounds" integer DEFAULT 0 NOT NULL,
	"current_pick" integer DEFAULT 1 NOT NULL,
	"deadline" timestamp with time zone,
	"completed_at" timestamp with time zone,
	CONSTRAINT "drafts_league_race_key" UNIQUE NULLS NOT DISTINCT("league_id","race_id")
);
--> statement-breakpoint
CREATE TABLE "drivers" (
	"id" integer PRIMARY KEY NOT NULL,
	"full_name" text NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"photo_url" text
);
--> statement-breakpoint
CREATE TABLE "garage_swaps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"race_id" integer NOT NULL,
	"out_driver_id" integer NOT NULL,
	"in_driver_id" integer NOT NULL,
	"lap" integer NOT NULL,
	"stage" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "league_races" (
	"league_id" uuid NOT NULL,
	"race_id" integer NOT NULL,
	"lineups_closed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "league_races_league_id_race_id_pk" PRIMARY KEY("league_id","race_id")
);
--> statement-breakpoint
CREATE TABLE "leagues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"invite_code" text NOT NULL,
	"commissioner_id" text NOT NULL,
	"series_id" integer NOT NULL,
	"season" integer NOT NULL,
	"format" "league_format" NOT NULL,
	"settings" jsonb NOT NULL,
	"scoring" jsonb NOT NULL,
	"max_teams" integer NOT NULL,
	"start_week" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leagues_invite_code_unique" UNIQUE("invite_code")
);
--> statement-breakpoint
CREATE TABLE "lineups" (
	"team_id" uuid NOT NULL,
	"race_id" integer NOT NULL,
	"starters" jsonb NOT NULL,
	"garage" jsonb NOT NULL,
	"auto" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lineups_team_id_race_id_pk" PRIMARY KEY("team_id","race_id")
);
--> statement-breakpoint
CREATE TABLE "race_entries" (
	"race_id" integer NOT NULL,
	"driver_id" integer NOT NULL,
	"car_number" text NOT NULL,
	"team" text,
	"manufacturer" text,
	"start" integer,
	"finish" integer,
	"laps_completed" integer DEFAULT 0 NOT NULL,
	"laps_led" integer DEFAULT 0 NOT NULL,
	"stages" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"pole" boolean DEFAULT false NOT NULL,
	"status" text,
	"disqualified" boolean DEFAULT false NOT NULL,
	"best_lap_time" double precision,
	"official_points" integer,
	CONSTRAINT "race_entries_race_id_driver_id_pk" PRIMARY KEY("race_id","driver_id")
);
--> statement-breakpoint
CREATE TABLE "races" (
	"id" integer PRIMARY KEY NOT NULL,
	"series_id" integer NOT NULL,
	"season" integer NOT NULL,
	"week" integer,
	"name" text NOT NULL,
	"track_name" text NOT NULL,
	"scheduled_at" timestamp with time zone NOT NULL,
	"tv" text,
	"laps" integer DEFAULT 0 NOT NULL,
	"distance" double precision DEFAULT 0 NOT NULL,
	"stage_laps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_playoff" boolean DEFAULT false NOT NULL,
	"status" "race_status" DEFAULT 'scheduled' NOT NULL,
	"winner_driver_id" integer,
	"current_lap" integer DEFAULT 0 NOT NULL,
	"current_stage" integer,
	"flag" integer,
	"live_attempted_at" timestamp with time zone,
	"live_checked_at" timestamp with time zone,
	"results_synced_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "rate_limit" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"count" integer NOT NULL,
	"last_request" bigint NOT NULL,
	CONSTRAINT "rate_limit_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "roster_drivers" (
	"league_id" uuid NOT NULL,
	"driver_id" integer NOT NULL,
	"team_id" uuid NOT NULL,
	"acquired_at" timestamp with time zone DEFAULT now() NOT NULL,
	"via_draft" boolean NOT NULL,
	CONSTRAINT "roster_drivers_league_id_driver_id_pk" PRIMARY KEY("league_id","driver_id")
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "sync_state" (
	"key" text PRIMARY KEY NOT NULL,
	"attempted_at" timestamp with time zone NOT NULL,
	"succeeded_at" timestamp with time zone,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"league_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_picks" ADD CONSTRAINT "draft_picks_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_picks" ADD CONSTRAINT "draft_picks_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_picks" ADD CONSTRAINT "draft_picks_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_queues" ADD CONSTRAINT "draft_queues_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_queues" ADD CONSTRAINT "draft_queues_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_race_id_races_id_fk" FOREIGN KEY ("race_id") REFERENCES "public"."races"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "garage_swaps" ADD CONSTRAINT "garage_swaps_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "garage_swaps" ADD CONSTRAINT "garage_swaps_race_id_races_id_fk" FOREIGN KEY ("race_id") REFERENCES "public"."races"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_races" ADD CONSTRAINT "league_races_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_races" ADD CONSTRAINT "league_races_race_id_races_id_fk" FOREIGN KEY ("race_id") REFERENCES "public"."races"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leagues" ADD CONSTRAINT "leagues_commissioner_id_user_id_fk" FOREIGN KEY ("commissioner_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineups" ADD CONSTRAINT "lineups_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineups" ADD CONSTRAINT "lineups_race_id_races_id_fk" FOREIGN KEY ("race_id") REFERENCES "public"."races"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "race_entries" ADD CONSTRAINT "race_entries_race_id_races_id_fk" FOREIGN KEY ("race_id") REFERENCES "public"."races"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "race_entries" ADD CONSTRAINT "race_entries_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_drivers" ADD CONSTRAINT "roster_drivers_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_drivers" ADD CONSTRAINT "roster_drivers_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_drivers" ADD CONSTRAINT "roster_drivers_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_user_idx" ON "account" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "draft_picks_driver_idx" ON "draft_picks" USING btree ("draft_id","driver_id");--> statement-breakpoint
CREATE INDEX "garage_swaps_race_idx" ON "garage_swaps" USING btree ("race_id","team_id");--> statement-breakpoint
CREATE INDEX "race_entries_driver_idx" ON "race_entries" USING btree ("driver_id");--> statement-breakpoint
CREATE INDEX "races_season_idx" ON "races" USING btree ("series_id","season","scheduled_at");--> statement-breakpoint
CREATE INDEX "roster_team_idx" ON "roster_drivers" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "session_user_idx" ON "session" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "teams_league_user_idx" ON "teams" USING btree ("league_id","user_id");--> statement-breakpoint
CREATE INDEX "teams_user_idx" ON "teams" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "verification" USING btree ("identifier");