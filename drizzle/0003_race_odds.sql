CREATE TABLE "race_odds" (
	"league_id" uuid NOT NULL,
	"race_id" integer NOT NULL,
	"lines" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "race_odds_league_id_race_id_pk" PRIMARY KEY("league_id","race_id")
);
--> statement-breakpoint
ALTER TABLE "race_odds" ADD CONSTRAINT "race_odds_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "race_odds" ADD CONSTRAINT "race_odds_race_id_races_id_fk" FOREIGN KEY ("race_id") REFERENCES "public"."races"("id") ON DELETE cascade ON UPDATE no action;