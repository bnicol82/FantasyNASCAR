import { outcome, sideOf, type Matchup, type TeamRecord } from "./matchups";
import type { Scored } from "./recap";
import { roundPoints } from "./scoring";

/** One season of a league, with only the races that are final, oldest first. */
export type Season = {
  leagueId: string;
  season: number;
  headToHead: boolean;
  over: boolean;
  /** Who ran each team. The same person can have a different team, and a different team name, every year. */
  managers: Map<string, string>;
  champions: string[];
  races: { id: number; week: number; name: string; scores: { teamId: string; points: number; starters: Scored[] }[]; matchups: Matchup[] }[];
};

export type RaceRef = { leagueId: string; season: number; week: number; name: string };
export type RecordKey = "titles" | "high" | "driver" | "season" | "wins" | "biggest" | "closest" | "streak" | "best" | "low";
/** Teams are the ones people had when they set the record, or their latest for records built up over the years. */
export type LeagueRecord = {
  key: RecordKey;
  teamIds: string[];
  value: number;
  against?: string;
  driverId?: number;
  record?: Pick<TeamRecord, "won" | "lost" | "tied">;
  race?: RaceRef;
  season?: number;
};

const highest = <T>(list: T[], by: (x: T) => number): T | null => list.reduce<T | null>((best, x) => (best === null || by(x) > by(best) ? x : best), null);
/** Matchups count once anyone has scored, the same as in the standings. */
const held = (matchups: Matchup[]) => (matchups.some((m) => m.aPoints || m.bPoints) ? matchups : []);
/** Head-to-head seasons shorter than this say more about luck than about the team. */
const MIN_RACES = 5;

/** Everyone's latest team. `seasons` is oldest first, here and everywhere below. */
export const latestTeams = (seasons: Pick<Season, "managers">[]) => new Map(seasons.flatMap((s) => [...s.managers].map(([teamId, userId]) => [userId, teamId] as const)));

/** The league's records. Whoever got there first keeps one when it's matched, except for totals, which are shared. */
export function leagueRecords(seasons: Season[]): LeagueRecord[] {
  const latest = latestTeams(seasons);
  const totals = (key: RecordKey, counts: Map<string, number>): LeagueRecord[] => {
    const value = Math.max(0, ...counts.values());
    return value ? [{ key, value, teamIds: [...counts].filter(([, n]) => n === value).map(([userId]) => latest.get(userId)!) }] : [];
  };
  const add = (counts: Map<string, number>, userId: string, n = 1) => counts.set(userId, (counts.get(userId) ?? 0) + n);
  const one = (record: LeagueRecord | null) => (record ? [record] : []);

  const titles = new Map<string, number>();
  const wins = new Map<string, number>();
  const scores: LeagueRecord[] = [];
  const picks: LeagueRecord[] = [];
  const margins: LeagueRecord[] = [];
  const totalsBySeason: LeagueRecord[] = [];
  const streaks: LeagueRecord[] = [];
  const running = new Map<string, number>();
  const records: LeagueRecord[] = [];

  for (const s of seasons) {
    for (const id of s.champions) add(titles, s.managers.get(id)!);
    const sums = new Map<string, number>();
    const results = new Map<string, { won: number; lost: number; tied: number }>();
    for (const r of s.races) {
      const race: RaceRef = { leagueId: s.leagueId, season: s.season, week: r.week, name: r.name };
      const top = Math.max(0, ...r.scores.map((x) => x.points));
      for (const { teamId, points, starters } of r.scores) {
        add(sums, teamId, points);
        if (top && points === top) add(wins, s.managers.get(teamId)!);
        // Points handed out by the commissioner don't make a race score without a lineup.
        if (starters.length) scores.push({ key: "high", teamIds: [teamId], value: points, race });
        for (const d of starters) picks.push({ key: "driver", teamIds: [teamId], value: d.points, driverId: d.driverId, race });
      }
      for (const m of held(r.matchups)) {
        if (m.b !== null) {
          const [winner, loser] = m.aPoints >= m.bPoints ? [m.a, m.b] : [m.b, m.a];
          margins.push({ key: "biggest", teamIds: [winner], against: loser, value: roundPoints(Math.abs(m.aPoints - m.bPoints)), race });
        }
        for (const teamId of m.b === null ? [m.a] : [m.a, m.b]) {
          const userId = s.managers.get(teamId)!;
          const how = outcome(sideOf(m, teamId)!);
          const record = results.get(teamId) ?? { won: 0, lost: 0, tied: 0 };
          record[how]++;
          results.set(teamId, record);
          // A streak carries over from one season to the next.
          running.set(userId, how === "won" ? (running.get(userId) ?? 0) + 1 : 0);
          streaks.push({ key: "streak", teamIds: [teamId], value: running.get(userId)!, race });
        }
      }
    }
    for (const [teamId, value] of sums) totalsBySeason.push({ key: "season", teamIds: [teamId], value: roundPoints(value), season: s.season });
    if (s.over) {
      for (const [teamId, record] of results) {
        const raced = record.won + record.lost + record.tied;
        if (raced >= MIN_RACES) records.push({ key: "best", teamIds: [teamId], value: (record.won + record.tied / 2) / raced, record, season: s.season });
      }
    }
  }

  const high = highest(scores, (r) => r.value);
  const low = highest(scores, (r) => -r.value);
  const driver = highest(picks, (r) => r.value);
  const decided = margins.filter((m) => m.value > 0);
  const biggest = highest(decided, (r) => r.value);
  const closest = highest(decided, (r) => -r.value);
  const streak = highest(streaks, (r) => r.value);
  return [
    ...totals("titles", titles),
    ...(high && high.value > 0 ? [high] : []),
    ...(driver && driver.value > 0 ? [driver] : []),
    ...one(highest(totalsBySeason.filter((r) => r.value > 0), (r) => r.value)),
    ...totals("wins", wins),
    ...one(biggest),
    ...(closest && decided.length > 1 ? [{ ...closest, key: "closest" as const }] : []),
    ...(streak && streak.value > 1 ? [streak] : []),
    ...one(highest(records, (r) => r.value)),
    ...(low && scores.length > 1 ? [{ ...low, key: "low" as const }] : []),
  ];
}

/** Two people's history, from the first one's side. */
export type Rivalry = {
  userIds: [string, string];
  won: number; lost: number; tied: number;
  points: number; against: number;
  last: RaceRef & { points: number; against: number };
};

/**
 * Everyone's history with everyone else. In head-to-head seasons that's their matchups. In the others every race counts,
 * and whoever scored more wins it.
 */
export function rivalries(seasons: Season[]): Rivalry[] {
  const pairs = new Map<string, Rivalry>();
  for (const s of seasons) {
    for (const r of s.races) {
      const raced = r.scores.filter((x) => x.starters.length);
      const met = s.headToHead
        ? held(r.matchups).flatMap((m) => (m.b !== null ? [[{ teamId: m.a, points: m.aPoints }, { teamId: m.b, points: m.bPoints }] as const] : []))
        : raced.flatMap((a, i) => raced.slice(i + 1).map((b) => [a, b] as const));
      for (const sides of met) {
        const [a, b] = sides.map((x) => ({ userId: s.managers.get(x.teamId)!, points: x.points })).sort((x, y) => (x.userId < y.userId ? -1 : 1)) as [{ userId: string; points: number }, { userId: string; points: number }];
        const key = `${a.userId} ${b.userId}`;
        let pair = pairs.get(key);
        const last = { leagueId: s.leagueId, season: s.season, week: r.week, name: r.name, points: a.points, against: b.points };
        if (!pair) pairs.set(key, (pair = { userIds: [a.userId, b.userId], won: 0, lost: 0, tied: 0, points: 0, against: 0, last }));
        pair[outcome({ points: a.points, against: b.points })]++;
        pair.points = roundPoints(pair.points + a.points);
        pair.against = roundPoints(pair.against + b.points);
        pair.last = last;
      }
    }
  }
  return [...pairs.values()];
}

const flip = (r: Rivalry): Rivalry => ({
  userIds: [r.userIds[1], r.userIds[0]], won: r.lost, lost: r.won, tied: r.tied, points: r.against, against: r.points,
  last: { ...r.last, points: r.last.against, against: r.last.points },
});
const meetings = (r: Rivalry) => r.won + r.lost + r.tied;

/** One person's rivals, the ones they've met most first, then the closest. */
export const rivalsOf = (all: Rivalry[], userId: string): Rivalry[] =>
  all.filter((r) => r.userIds.includes(userId)).map((r) => (r.userIds[0] === userId ? r : flip(r))).sort((a, b) => meetings(b) - meetings(a) || Math.abs(a.won - a.lost) - Math.abs(b.won - b.lost));

/** The two who keep trading wins, from the side of whoever leads. */
export function fiercest(all: Rivalry[]): Rivalry | null {
  const even = all.filter((r) => Math.min(r.won, r.lost) > 0);
  const best = even.sort((a, b) => Math.min(b.won, b.lost) - Math.min(a.won, a.lost) || Math.abs(a.points - a.against) - Math.abs(b.points - b.against))[0];
  return best ? (best.lost > best.won ? flip(best) : best) : null;
}
