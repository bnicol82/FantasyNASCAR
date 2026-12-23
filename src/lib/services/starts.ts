import { and, inArray } from "drizzle-orm";
import { db, lineups } from "@/lib/db";
import { lineupLocked } from "@/lib/game/race-window";
import { roundPoints, scoreDriver } from "@/lib/game/scoring";
import { countStarts } from "@/lib/game/starts";
import type { League } from "./leagues";
import { getRosters } from "./lineups";
import { focusRace, getPointsRaces, getRaceStats } from "./races";

export type StartRow = {
  driverId: number;
  count: number;
  /** Starts left under the league's cap, or null without one. */
  left: number | null;
  points: number;
  avgFinish: number | null;
  races: { id: number; week: number; name: string; finish: number | null; points: number }[];
};
export type Period = "regular" | "postseason";

/** What every team has done with every driver so far. Safe to show to the whole league: see countStarts. */
export async function getLeagueStarts(league: League, teamIds: string[], wanted?: Period) {
  const now = new Date();
  const { startCap } = league.settings;
  const all = (await getPointsRaces(league.seriesId, league.season)).filter((r) => r.week! >= league.startWeek);
  const resets = startCap.enabled && startCap.resetForPlayoffs && all.some((r) => r.isPlayoff) && all.some((r) => !r.isPlayoff);
  const current: Period = (focusRace(all, now) ?? all.at(-1))?.isPlayoff ? "postseason" : "regular";
  const period = resets ? (wanted ?? current) : null;

  const races = all.filter((r) => lineupLocked(r, now) && (!period || r.isPlayoff === (period === "postseason")));
  const ids = races.map((r) => r.id);
  const [rows, stats, roster] = await Promise.all([
    ids.length && teamIds.length ? db.select().from(lineups).where(and(inArray(lineups.raceId, ids), inArray(lineups.teamId, teamIds))) : Promise.resolve([]),
    getRaceStats(ids),
    league.format === "season_draft" ? getRosters(league.id) : Promise.resolve([]),
  ]);
  const starts = countStarts(races, rows, now);

  const teams = new Map(teamIds.map((teamId) => {
    const mine = starts.get(teamId) ?? new Map<number, typeof races>();
    // Drivers a team owns but hasn't started yet belong on the list too.
    const drivers = new Set([...mine.keys(), ...roster.filter((r) => r.teamId === teamId).map((r) => r.driverId)]);
    const list = [...drivers].map((driverId): StartRow => {
      const run = (mine.get(driverId) ?? []).map((race) => {
        const s = stats.get(race.id)?.get(driverId);
        return { id: race.id, week: race.week!, name: race.name, finish: race.status === "final" ? (s?.finish ?? null) : null, points: s ? scoreDriver(s, league.scoring).total : 0 };
      });
      const finishes = run.flatMap((r) => r.finish ?? []);
      return {
        driverId, count: run.length, races: run,
        left: startCap.enabled ? Math.max(0, startCap.max - run.length) : null,
        points: roundPoints(run.reduce((sum, r) => sum + r.points, 0)),
        avgFinish: finishes.length ? finishes.reduce((a, b) => a + b, 0) / finishes.length : null,
      };
    });
    return [teamId, list.sort((a, b) => b.count - a.count || b.points - a.points)] as const;
  }));
  return { teams, cap: startCap.enabled ? startCap.max : null, period, current, races: races.length };
}
export type LeagueStarts = Awaited<ReturnType<typeof getLeagueStarts>>;
