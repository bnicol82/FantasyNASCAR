import { eq } from "drizzle-orm";
import { cache } from "react";
import { db, leagueRaces } from "@/lib/db";
import { pairTeams, withoutDeparted, type Pairing } from "@/lib/game/matchups";
import { splitSeason } from "@/lib/game/playoffs";
import { isHeadToHead } from "@/lib/game/settings";
import { getLeague, getTeams, type League } from "./leagues";
import { getPointsRaces, type Race } from "./races";

/** Pairs the teams that were in the league when the race started. Pass teams in the order they joined. */
export const planRound = (league: League, teams: { id: string; createdAt: Date }[], race: Pick<Race, "week" | "scheduledAt">): Pairing[] =>
  pairTeams(teams.filter((t) => t.createdAt <= race.scheduledAt).map((t) => t.id), race.week! - league.startWeek);

/**
 * Every race's matchups for the season, by race id. Empty for leagues that play for total points. The playoffs
 * have none, because they always go by total points.
 *
 * A race's matchups are saved when its lineups lock (see closeRace), so later arrivals can't reshuffle results.
 * Until then they follow from who is in the league.
 */
export const getPairings = cache(async (leagueId: string): Promise<Map<number, Pairing[]>> => {
  const league = (await getLeague(leagueId))!;
  if (!isHeadToHead(league.settings)) return new Map();
  const [teams, races, closed] = await Promise.all([
    getTeams(leagueId),
    getPointsRaces(league.seriesId, league.season),
    db.select({ raceId: leagueRaces.raceId, matchups: leagueRaces.matchups }).from(leagueRaces).where(eq(leagueRaces.leagueId, leagueId)),
  ]);
  const saved = new Map(closed.map((c) => [c.raceId, c.matchups]));
  const here = new Set(teams.map((t) => t.id));
  const { regular } = splitSeason(league.settings, races.filter((r) => r.week! >= league.startWeek));
  return new Map(regular.map((race) => {
    const pairs = saved.get(race.id);
    return [race.id, pairs ? withoutDeparted(pairs, here) : planRound(league, teams, race)];
  }));
});
