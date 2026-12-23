import { and, inArray } from "drizzle-orm";
import { db, lineups } from "@/lib/db";
import { fullTimeAt } from "@/lib/game/full-time";
import { lineupLocked } from "@/lib/game/race-window";
import { roundPoints, scoreDriver } from "@/lib/game/scoring";
import { countStarts } from "@/lib/game/starts";
import { getFullTime, getStints } from "./full-time";
import type { League } from "./leagues";
import { getRosters } from "./rosters";
import { focusRace, getPointsRaces, getRaceStats } from "./races";

export type StartRow = {
  driverId: number;
  count: number;
  /** Starts left under the league's cap. Null without one, or for a full-time driver. */
  left: number | null;
  fullTime: boolean;
  points: number;
  avgFinish: number | null;
  races: { id: number; week: number; name: string; finish: number | null; points: number }[];
};
export type Period = "regular" | "postseason";

/** What every team has done with every driver so far. Safe to show to the whole league: see countStarts. */
export async function getLeagueStarts(league: League, teamIds: string[], myTeamId: string, wanted?: Period) {
  const now = new Date();
  const { startCap } = league.settings;
  const all = (await getPointsRaces(league.seriesId, league.season)).filter((r) => r.week! >= league.startWeek);
  const resets = startCap.enabled && startCap.resetForPlayoffs && all.some((r) => r.isPlayoff) && all.some((r) => !r.isPlayoff);
  const current: Period = (focusRace(all, now) ?? all.at(-1))?.isPlayoff ? "postseason" : "regular";
  const period = resets ? (wanted ?? current) : null;

  const races = all.filter((r) => lineupLocked(r, now) && (!period || r.isPlayoff === (period === "postseason")));
  const ids = races.map((r) => r.id);
  const [stints, fullTime, rows, stats, roster] = await Promise.all([
    getStints(league.id),
    getFullTime(league, myTeamId),
    ids.length && teamIds.length ? db.select().from(lineups).where(and(inArray(lineups.raceId, ids), inArray(lineups.teamId, teamIds))) : Promise.resolve([]),
    getRaceStats(ids),
    league.format === "season_draft" ? getRosters(league.id) : Promise.resolve([]),
  ]);
  const starts = countStarts(races, rows, now);

  const teams = new Map(teamIds.map((teamId) => {
    const mine = starts.get(teamId) ?? new Map<number, typeof races>();
    // Drivers a team owns or named full-time belong on the list before their first start too.
    // Another team's full-time pick stays out of this until it locks.
    const regulars = new Set(startCap.enabled ? fullTime.active.get(teamId)?.map((p) => p.driverId) : []);
    const drivers = new Set([...mine.keys(), ...regulars, ...roster.filter((r) => r.teamId === teamId).map((r) => r.driverId)]);
    const theirs = stints.filter((s) => s.teamId === teamId);
    const list = [...drivers].map((driverId): StartRow => {
      const counted = (mine.get(driverId) ?? []).filter((race) => !fullTimeAt(theirs, driverId, race.scheduledAt)).length;
      const run = (mine.get(driverId) ?? []).map((race) => {
        const s = stats.get(race.id)?.get(driverId);
        return { id: race.id, week: race.week!, name: race.name, finish: race.status === "final" ? (s?.finish ?? null) : null, points: s ? scoreDriver(s, league.scoring).total : 0 };
      });
      const finishes = run.flatMap((r) => r.finish ?? []);
      return {
        driverId, count: run.length, races: run,
        left: startCap.enabled && !regulars.has(driverId) ? Math.max(0, startCap.max - counted) : null,
        fullTime: regulars.has(driverId),
        points: roundPoints(run.reduce((sum, r) => sum + r.points, 0)),
        avgFinish: finishes.length ? finishes.reduce((a, b) => a + b, 0) / finishes.length : null,
      };
    });
    return [teamId, list.sort((a, b) => b.count - a.count || b.points - a.points)] as const;
  }));
  return { teams, cap: startCap.enabled ? startCap.max : null, period, current, races: races.length };
}
export type LeagueStarts = Awaited<ReturnType<typeof getLeagueStarts>>;
