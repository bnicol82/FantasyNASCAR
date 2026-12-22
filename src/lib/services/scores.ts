import { and, eq, inArray } from "drizzle-orm";
import { cache } from "react";
import { db, lineups } from "@/lib/db";
import { roundPoints, scoreDriver, type DriverScore } from "@/lib/game/scoring";
import { getLeague, getTeams } from "./leagues";
import { getPointsRaces, getRaceStats, type Race } from "./races";

export type LineupRow = typeof lineups.$inferSelect;
export type TeamRaceScore = {
  points: number;
  starters: { driverId: number; score: DriverScore }[];
  /** Garage drivers' scores, shown for comparison. They don't count. */
  garage: { driverId: number; score: DriverScore }[];
  auto: boolean;
};
export type StandingRow = { teamId: string; rank: number; points: number; wins: number; best: number; behind: number; lastWeek: number | null };

const EMPTY: DriverScore = { total: 0, lines: [] };

/**
 * Scores every started race for a league from the stored results. Nothing is cached in the database, so a
 * penalty NASCAR hands out on Tuesday shows up in the standings the next time they are opened.
 */
export const getLeagueScores = cache(async (leagueId: string) => {
  const league = (await getLeague(leagueId))!;
  const teams = await getTeams(leagueId);
  const all = await getPointsRaces(league.seriesId, league.season);
  const races = all.filter((r) => r.week! >= league.startWeek && r.status !== "scheduled");
  const raceIds = races.map((r) => r.id);

  const [stats, rows] = await Promise.all([
    getRaceStats(raceIds),
    raceIds.length && teams.length
      ? db.select().from(lineups).where(and(inArray(lineups.raceId, raceIds), inArray(lineups.teamId, teams.map((t) => t.id))))
      : Promise.resolve([] as LineupRow[]),
  ]);

  const byRace = new Map<number, Map<string, TeamRaceScore>>();
  for (const race of races) {
    const field = stats.get(race.id);
    const score = (driverId: number) => {
      const s = field?.get(driverId);
      return { driverId, score: s ? scoreDriver(s, league.scoring) : EMPTY };
    };
    const scored = new Map<string, TeamRaceScore>();
    for (const l of rows.filter((r) => r.raceId === race.id)) {
      const starters = l.starters.map(score);
      scored.set(l.teamId, {
        points: roundPoints(starters.reduce((sum, d) => sum + d.score.total, 0)),
        starters,
        garage: l.garage.map(score),
        auto: l.auto,
      });
    }
    byRace.set(race.id, scored);
  }
  return { races, byRace, standings: rankTeams(teams.map((t) => t.id), races, byRace) };
});

export function rankTeams(teamIds: string[], races: Pick<Race, "id" | "status">[], byRace: Map<number, Map<string, Pick<TeamRaceScore, "points">>>): StandingRow[] {
  const rows = teamIds.map((teamId) => ({ teamId, points: 0, wins: 0, best: 0, lastWeek: null as number | null }));
  for (const race of races) {
    const scored = byRace.get(race.id);
    if (!scored?.size) continue;
    const high = Math.max(...[...scored.values()].map((s) => s.points));
    for (const row of rows) {
      const points = scored.get(row.teamId)?.points ?? 0;
      row.points = roundPoints(row.points + points);
      row.best = Math.max(row.best, points);
      row.lastWeek = points;
      if (race.status === "final" && high > 0 && points === high) row.wins++;
    }
  }
  // Ties go to weekly wins, then the best single race.
  rows.sort((a, b) => b.points - a.points || b.wins - a.wins || b.best - a.best);
  const leader = rows[0]?.points ?? 0;
  let rank = 0;
  return rows.map((row, i) => {
    const prev = rows[i - 1];
    if (!prev || prev.points !== row.points || prev.wins !== row.wins || prev.best !== row.best) rank = i + 1;
    return { ...row, rank, behind: roundPoints(leader - row.points) };
  });
}
