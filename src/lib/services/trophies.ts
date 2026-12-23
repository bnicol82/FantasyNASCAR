import { inArray } from "drizzle-orm";
import { cache } from "react";
import { db, drivers } from "@/lib/db";
import { isHeadToHead } from "@/lib/game/settings";
import { fiercest, latestTeams, leagueRecords, rivalries, type Season } from "@/lib/game/trophies";
import { getLeague, getTeams, type League, type Team } from "./leagues";
import { getPointsRaces, seasonOver } from "./races";
import { championsOf, countedRaces, getLeagueScores } from "./scores";

/** This league and the seasons it was brought back from, oldest first. Later seasons aren't included. */
async function seasonsUpTo(league: League): Promise<League[]> {
  const list = [league];
  // A league can't lead back to itself, but a loop here would never end, so it's checked anyway.
  for (let at: League | null = league; at?.previousId && !list.some((l) => l.id === at!.previousId); ) {
    at = await getLeague(at.previousId);
    if (at) list.unshift(at);
  }
  return list;
}

/** One season's results as the trophy room needs them. */
async function readSeason(league: League) {
  const [scores, teams, all] = await Promise.all([getLeagueScores(league.id), getTeams(league.id), getPointsRaces(league.seriesId, league.season)]);
  const schedule = all.filter((r) => r.week! >= league.startWeek);
  const over = seasonOver(schedule);
  const champions = championsOf(scores, over);
  const season: Season = {
    leagueId: league.id, season: league.season, headToHead: isHeadToHead(league.settings), over,
    managers: new Map(teams.map((t) => [t.id, t.userId])),
    champions,
    races: countedRaces(scores).map((r) => ({
      id: r.id, week: r.week!, name: r.name, matchups: scores.matchups.get(r.id) ?? [],
      scores: [...(scores.byRace.get(r.id) ?? [])].map(([teamId, s]) => ({ teamId, points: s.points, starters: s.starters.map((d) => ({ driverId: d.driverId, points: d.score.total })) })),
    })),
  };
  return { league, teams, season, total: schedule.length, standings: scores.standings.map((s) => ({ teamId: s.teamId, rank: s.rank, points: s.points, record: s.record })) };
}

/** Everything in the trophy room. */
export const getTrophies = cache(async (leagueId: string) => {
  const chain = await seasonsUpTo((await getLeague(leagueId))!);
  const read = await Promise.all(chain.map(readSeason));
  const seasons = read.map((r) => r.season);
  const teams = new Map<string, Team>(read.flatMap((r) => r.teams.map((t) => [t.id, t] as const)));
  const latest = latestTeams(seasons);
  const records = leagueRecords(seasons);
  const all = rivalries(seasons);
  const driverIds = records.flatMap((r) => r.driverId ?? []);
  const named = driverIds.length ? await db.select({ id: drivers.id, name: drivers.fullName }).from(drivers).where(inArray(drivers.id, driverIds)) : [];
  return {
    /** Newest first. */
    seasons: read.toReversed(),
    records, rivalries: all, fiercest: fiercest(all),
    team: (id: string) => teams.get(id)!,
    /** Someone's latest team. */
    teamOf: (userId: string) => teams.get(latest.get(userId)!)!,
    driverName: (id: number) => named.find((d) => d.id === id)?.name ?? "A driver",
  };
});
