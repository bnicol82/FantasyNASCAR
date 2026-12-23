import { roundPoints } from "./scoring";
import type { ChopRules } from "./settings";

/** Teams sent home after a race. Written down once official, so a penalty weeks later can't bring anyone back. */
export type Chop = { raceId: number; teams: string[] };

export type ChopTeam = {
  teamId: string;
  rank: number;
  /** Points since the last chop. For a team that's out, the score that sent it home. */
  round: number;
  /** Everything scored while still in. */
  total: number;
  state: "alive" | "out" | "champion";
  /** The race a team was chopped after. */
  outAfter: number | null;
  /** False for the first day after a chop, while NASCAR can still change the results. */
  official: boolean;
  /** Would go home if the next chop were made on the points so far. */
  atRisk: boolean;
  /** Teams still in. */
  left: number;
};
export type Chopped = {
  /** Still in first, then the chopped, latest first. */
  teams: ChopTeam[];
  /** Null once it's decided, or when the season ends before another chop. */
  next: { raceId: number; out: number } | null;
  /** Whether anyone has scored since the last chop. */
  scoring: boolean;
  /** When the latest chop becomes official, if it isn't yet. */
  pendingUntil: Date | null;
  /** Official chops that aren't written down yet. */
  due: Chop[];
  champion: string | null;
};

type ChopRace = { id: number; week: number | null; status: "scheduled" | "live" | "final"; scheduledAt: Date };

/** Races with a chop after them. */
export const chopRaces = <R>(races: R[], rules: ChopRules): R[] => races.filter((_, i) => (i + 1) % rules.every === 0);

/** NASCAR's inspection can throw out a result, so chops wait a day, but never past the next race. */
export function chopOfficialAt(race: ChopRace, races: ChopRace[]): Date {
  const next = races[races.indexOf(race) + 1];
  const day = race.scheduledAt.getTime() + 24 * 3600_000;
  return new Date(next ? Math.min(day, next.scheduledAt.getTime()) : day);
}

/** Races it takes a full league to get down to one team. */
export const racesToWin = (teams: number, rules: ChopRules) => Math.ceil((teams - 1) / rules.out) * rules.every;

/**
 * Plays the season out: after every so many races, the lowest score since the last chop goes home. Level teams are
 * separated by their season total, then by who joined first. If the season runs out with more than one team left, the
 * highest season total wins.
 */
export function runChops(input: {
  rules: ChopRules;
  /** In the order they joined. */
  teamIds: string[];
  races: ChopRace[];
  points: (raceId: number, teamId: string) => number;
  settled: Chop[];
  now: Date;
}): Chopped {
  const { rules, races, points, settled, now } = input;
  const teams = input.teamIds.map((teamId): ChopTeam => ({ teamId, rank: 0, round: 0, total: 0, state: "alive", outAfter: null, official: true, atRisk: false, left: 0 }));
  const joined = new Map(input.teamIds.map((id, i) => [id, i]));
  const best = (a: ChopTeam, b: ChopTeam) => b.round - a.round || b.total - a.total || joined.get(a.teamId)! - joined.get(b.teamId)!;
  const alive = () => teams.filter((t) => t.state === "alive").sort(best);
  const scored = (race: ChopRace) => alive().some((t) => points(race.id, t.teamId) !== 0);

  const due: Chop[] = [];
  let next: Chopped["next"] = null;
  let pendingUntil: Date | null = null;
  let round: ChopRace[] = [];
  for (const [i, race] of races.entries()) {
    round.push(race);
    if (race.status !== "scheduled") {
      for (const t of alive()) {
        const p = points(race.id, t.teamId);
        t.round = roundPoints(t.round + p);
        t.total = roundPoints(t.total + p);
      }
    }
    if ((i + 1) % rules.every !== 0) continue;

    const stored = settled.find((c) => c.raceId === race.id);
    // A finished race whose results aren't in yet can't send anyone home.
    const ready = round.every((r) => r.status === "final") && round.some(scored);
    const out = Math.min(rules.out, alive().length - 1);
    if (!stored && !ready) {
      // Everything ran and nobody scored, so there's nothing to judge.
      if (round.every((r) => r.status === "final")) { round = []; continue; }
      if (out > 0) next = { raceId: race.id, out };
      break;
    }
    const gone = stored ? alive().filter((t) => stored.teams.includes(t.teamId)) : alive().slice(alive().length - out);
    const at = chopOfficialAt(race, races);
    const official = stored != null || now >= at;
    if (!stored && official && gone.length) due.push({ raceId: race.id, teams: gone.map((t) => t.teamId) });
    if (!official && gone.length) pendingUntil = at;
    for (const t of gone) Object.assign(t, { state: "out", outAfter: race.week, official });
    if (gone.length && alive().length === 1) break;
    for (const t of alive()) t.round = 0;
    round = [];
  }

  // One team left because the others were chopped, not because nobody else has joined yet.
  let decided = alive().length === 1 && (settled.length > 0 || teams.some((t) => t.state === "out"));
  const scoring = round.some((r) => r.status !== "scheduled") && round.some(scored);
  let left = alive();
  if (!decided && races.length > 0 && races.every((r) => r.status === "final") && left.some((t) => t.total !== 0)) {
    left = left.sort((a, b) => b.total - a.total || best(a, b));
    decided = true;
  }
  const champion = decided && !pendingUntil ? (left[0] ?? null) : null;
  if (champion) champion.state = "champion";
  if (next && scoring) for (const t of left.slice(-next.out)) t.atRisk = true;
  const chopped = teams.filter((t) => t.state === "out").sort((a, b) => b.outAfter! - a.outAfter! || best(a, b));
  const order = [...left, ...chopped];
  order.forEach((t, i) => { t.rank = i + 1; t.left = left.length; });
  return { teams: order, next, scoring: scoring && !decided, pendingUntil, due, champion: champion?.teamId ?? null };
}
