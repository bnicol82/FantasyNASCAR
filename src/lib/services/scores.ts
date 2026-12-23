import { and, asc, inArray } from "drizzle-orm";
import { cache } from "react";
import { db, lineups, scoreAdjustments } from "@/lib/db";
import { runChops, type Chopped, type ChopTeam } from "@/lib/game/chopped";
import { compareRecords, scoreMatchups, tally, type Matchup, type TeamRecord } from "@/lib/game/matchups";
import { runPlayoffs, splitSeason, type Playoffs, type PlayoffTeam } from "@/lib/game/playoffs";
import { lineupLocked } from "@/lib/game/race-window";
import { roundPoints, scoreDriver, type DriverScore } from "@/lib/game/scoring";
import { chopRules, isHeadToHead, playoffRules } from "@/lib/game/settings";
import { getLeague, getTeams, type League } from "./leagues";
import { getPairings } from "./matchups";
import { getPointsRaces, getRaceStats, type Race } from "./races";

export type LineupRow = typeof lineups.$inferSelect;
export type TeamRaceScore = {
  points: number;
  starters: { driverId: number; score: DriverScore }[];
  /** Garage drivers' scores, shown for comparison. They don't count. */
  garage: { driverId: number; score: DriverScore }[];
  auto: boolean;
  /** Changes the commissioner made, already included in `points`. */
  adjustments: { points: number; reason: string }[];
};
export type StandingRow = {
  teamId: string; rank: number; points: number; wins: number; best: number; behind: number; lastWeek: number | null;
  /** Only in head-to-head leagues. */
  record: TeamRecord | null;
  /** Once the playoffs begin, `rank` is the place in them and the rest of the row stays as the regular season left it. */
  playoff: PlayoffTeam | "missed" | null;
  /** Only in chopped leagues, where `rank` is the place among the teams left. */
  chop: ChopTeam | null;
};

const EMPTY: DriverScore = { total: 0, lines: [] };

/**
 * Scores every race that has locked for a league from the stored results. Nothing is cached in the database, so a
 * penalty NASCAR hands out on Tuesday shows up in the standings the next time they are opened.
 */
export const getLeagueScores = cache(async (leagueId: string) => computeLeagueScores((await getLeague(leagueId))!));

/** Unlike getLeagueScores, sees what changed earlier in the same request. */
export async function computeLeagueScores(league: League) {
  const teams = await getTeams(league.id);
  const all = await getPointsRaces(league.seriesId, league.season);
  // Lineups are a secret until they lock, so nothing about a later race may be read here.
  const now = new Date();
  const season = all.filter((r) => r.week! >= league.startWeek);
  const locked = season.filter((r) => lineupLocked(r, now));
  const raceIds = locked.map((r) => r.id);

  const [stats, pairings, rows, adjusted] = await Promise.all([
    getRaceStats(raceIds),
    getPairings(league.id),
    raceIds.length && teams.length
      ? db.select().from(lineups).where(and(inArray(lineups.raceId, raceIds), inArray(lineups.teamId, teams.map((t) => t.id))))
      : Promise.resolve([] as LineupRow[]),
    teams.length ? db.select().from(scoreAdjustments).where(inArray(scoreAdjustments.teamId, teams.map((t) => t.id))).orderBy(asc(scoreAdjustments.createdAt)) : [],
  ]);

  const byRace = new Map<number, Map<string, TeamRaceScore>>();
  for (const race of locked) {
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
        adjustments: [],
      });
    }
    // A team without a lineup can still be given points.
    for (const a of adjusted.filter((x) => x.raceId === race.id)) {
      const before = scored.get(a.teamId) ?? { points: 0, starters: [], garage: [], auto: false, adjustments: [] };
      scored.set(a.teamId, { ...before, points: roundPoints(before.points + a.points), adjustments: [...before.adjustments, { points: a.points, reason: a.reason }] });
    }
    byRace.set(race.id, scored);
  }
  const matchups = new Map<number, Matchup[]>(
    locked.map((race) => [race.id, scoreMatchups(pairings.get(race.id) ?? [], (id) => byRace.get(race.id)?.get(id)?.points ?? 0)]),
  );
  // Between the scheduled start and the green flag lineups can be seen, but there's nothing to add up.
  const races = locked.filter((r) => r.status !== "scheduled");
  const ids = teams.map((t) => t.id);
  const { regular, playoffs: postseason } = splitSeason(league.settings, season);
  const counting = races.filter((r) => regular.includes(r));
  const records = isHeadToHead(league.settings) ? tally(ids, counting.filter((r) => r.status === "final").map((r) => matchups.get(r.id)!)) : null;
  const regularStandings = rankTeams(ids, counting, byRace, records);

  // They begin when the regular season is in the books. A race that never got run can't hold them up forever.
  const begun = postseason.length > 0 && (regular.every((r) => r.status === "final") || locked.some((r) => postseason.includes(r)));
  const playoffs = begun
    ? runPlayoffs({
        rules: playoffRules(league.settings)!, season: regularStandings.map((s) => s.teamId), races: postseason,
        points: (raceId, teamId) => byRace.get(raceId)?.get(teamId)?.points ?? 0,
      })
    : null;
  const chopping = chopRules(league.settings);
  const chopped = chopping
    ? runChops({ rules: chopping, teamIds: ids, races: season, points: (raceId, teamId) => byRace.get(raceId)?.get(teamId)?.points ?? 0, settled: league.chops, now })
    : null;
  const standings = chopped ? choppedOrder(regularStandings, chopped) : playoffs ? playoffOrder(regularStandings, playoffs) : regularStandings;
  return { races, byRace, matchups, regular, postseason, regularStandings, playoffs, chopped, standings };
}

export type LeagueScores = Awaited<ReturnType<typeof computeLeagueScores>>;

/** The regular season order as it stood once this many of its races were done. */
export function orderAfter(league: League, scores: LeagueScores, races: number): Map<string, number> {
  const ids = scores.regularStandings.map((s) => s.teamId);
  const done = scores.races.filter((r) => r.status === "final" && scores.regular.includes(r)).slice(0, races);
  const records = isHeadToHead(league.settings) ? tally(ids, done.map((r) => scores.matchups.get(r.id)!)) : null;
  return new Map(done.length ? rankTeams(ids, done, scores.byRace, records).map((s) => [s.teamId, s.rank]) : []);
}

/** Whoever has won the league, which can be more than one team when a season for total points ends level. `over` is whether every race has been run. */
export function championsOf({ chopped, playoffs, regularStandings }: Pick<LeagueScores, "chopped" | "playoffs" | "regularStandings">, over: boolean): string[] {
  const decided = chopped ?? playoffs;
  if (decided) return decided.champion ? [decided.champion] : [];
  return over ? regularStandings.filter((s) => s.rank === 1 && s.points > 0).map((s) => s.teamId) : [];
}

/** Finished races that meant something, oldest first. Once a chopped league has a winner the rest of its season doesn't count. */
export function countedRaces({ races, byRace, chopped }: LeagueScores): Race[] {
  const lastChop = chopped?.champion ? Math.max(0, ...chopped.teams.map((t) => t.outAfter ?? 0)) : 0;
  // If the season ran out first, every race mattered.
  const until = lastChop && chopped!.teams.filter((t) => t.state !== "out").length === 1 ? lastChop : Infinity;
  return races.filter((r) => r.status === "final" && r.week! <= until && [...(byRace.get(r.id)?.values() ?? [])].some((s) => s.points !== 0));
}

/** Teams still in first, then the chopped. */
function choppedOrder(season: StandingRow[], chopped: Chopped): StandingRow[] {
  const rows = new Map(season.map((s) => [s.teamId, s]));
  return chopped.teams.map((t) => ({ ...rows.get(t.teamId)!, rank: t.rank, points: t.total, chop: t }));
}

/** Playoff teams first, in playoff order, then everyone who missed out. */
function playoffOrder(season: StandingRow[], playoffs: Playoffs): StandingRow[] {
  const rows = new Map(season.map((s) => [s.teamId, s]));
  const inside = playoffs.teams.map((t): StandingRow => ({ ...rows.get(t.teamId)!, rank: t.rank, playoff: t }));
  const outside = season.filter((s) => !playoffs.teams.some((t) => t.teamId === s.teamId));
  return [...inside, ...outside.map((s, i): StandingRow => ({ ...s, rank: inside.length + i + 1, playoff: "missed" }))];
}

/** By record when there is one, then by points. */
export function rankTeams(
  teamIds: string[],
  races: Pick<Race, "id" | "status">[],
  byRace: Map<number, Map<string, Pick<TeamRaceScore, "points">>>,
  records: Map<string, TeamRecord> | null = null,
): StandingRow[] {
  const rows = teamIds.map((teamId) => ({ teamId, points: 0, wins: 0, best: 0, lastWeek: null as number | null, record: records?.get(teamId) ?? null, playoff: null, chop: null }));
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
  const compare = (a: (typeof rows)[number], b: (typeof rows)[number]) =>
    (a.record && b.record ? compareRecords(a.record, b.record) : 0) || b.points - a.points || b.wins - a.wins || b.best - a.best;
  rows.sort(compare);
  const leader = rows[0]?.points ?? 0;
  let rank = 0;
  return rows.map((row, i) => {
    const prev = rows[i - 1];
    if (!prev || compare(prev, row) !== 0) rank = i + 1;
    return { ...row, rank, behind: roundPoints(leader - row.points) };
  });
}
