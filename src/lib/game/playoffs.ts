import { roundPoints } from "./scoring";
import { playoffRules, type LeagueSettings, type PlayoffRules } from "./settings";

/** Teams left for the last race, which decides the championship. */
export const FINALISTS = 3;
export const RACES_PER_ROUND = 3;

/**
 * Which races decide who gets in, and which are the playoffs. NASCAR's own postseason sets the line.
 * A league that starts after it has nothing to seed teams by, so every race counts the usual way.
 */
export function splitSeason<R extends { isPlayoff: boolean }>(settings: LeagueSettings, races: R[]): { regular: R[]; playoffs: R[] } {
  const regular = races.filter((r) => !r.isPlayoff);
  if (!playoffRules(settings) || !regular.length) return { regular: races, playoffs: [] };
  return { regular, playoffs: races.filter((r) => r.isPlayoff) };
}

/** `out` teams go home once `after` playoff races are done. */
export type Cut = { after: number; out: number };

/**
 * One cut every three races, leaving three teams for the last race. Six teams over the Cup Series' ten races lose
 * one at a time. Shorter postseasons get an extra cut before the last race if they need it, and bigger fields lose
 * more than one team at a time, with the larger cuts first.
 */
export function playoffCuts(races: number, teams: number): Cut[] {
  let left = Math.max(0, teams - FINALISTS);
  const after: number[] = [];
  for (let n = RACES_PER_ROUND; n < races; n += RACES_PER_ROUND) after.push(n);
  if (after.length < left && races > 1 && after.at(-1) !== races - 1) after.push(races - 1);
  return after.flatMap((at, i) => {
    const out = Math.ceil(left / (after.length - i));
    left -= out;
    return out ? [{ after: at, out }] : [];
  });
}

export type PlayoffTeam = {
  teamId: string;
  rank: number;
  seed: number;
  bonus: number;
  /** Bonus plus everything scored in the playoffs while still in them. */
  points: number;
  /** Score in the championship race, once it's under way. */
  final: number | null;
  state: "alive" | "out" | "champion";
  /** Playoff races done when this team was cut. */
  outAfter: number | null;
};
export type Playoffs = {
  /** Best first. */
  teams: PlayoffTeam[];
  cuts: Cut[];
  /** The next cut still to come, or null when only the championship is left. */
  next: Cut | null;
  /** Who would go if that cut were made on the points so far. */
  atRisk: Set<string>;
  champion: string | null;
};

/**
 * Plays the playoffs out from the results. `season` is the regular season order, best first.
 *
 * Only total points matter: everyone starts from their berth bonus and adds up race after race. Level teams are
 * separated by who finished the regular season higher. Teams that are out stop scoring.
 */
export function runPlayoffs(input: {
  rules: PlayoffRules;
  season: string[];
  races: { id: number; status: "scheduled" | "live" | "final" }[];
  points: (raceId: number, teamId: string) => number;
}): Playoffs {
  const { rules, races, points } = input;
  const teams = input.season.slice(0, rules.teams).map((teamId, i): PlayoffTeam => {
    const bonus = rules.bonus[i] ?? 0;
    return { teamId, rank: i + 1, seed: i + 1, bonus, points: bonus, final: null, state: "alive", outAfter: null };
  });
  const cuts = playoffCuts(races.length, teams.length);
  const pending = [...cuts];
  // A race that has finished but whose results aren't in yet can't send anyone home.
  const done = races.map((r) => r.status === "final" && teams.some((t) => points(r.id, t.teamId) !== 0));
  const alive = () => teams.filter((t) => t.state === "alive");
  const byPoints = (a: PlayoffTeam, b: PlayoffTeam) => b.points - a.points || a.seed - b.seed;

  for (const [i, race] of races.entries()) {
    if (race.status === "scheduled") continue;
    for (const t of alive()) {
      const scored = points(race.id, t.teamId);
      t.points = roundPoints(t.points + scored);
      if (i === races.length - 1) t.final = scored;
    }
    if (pending[0]?.after === i + 1 && done.slice(0, i + 1).every(Boolean)) {
      const { out } = pending.shift()!;
      for (const t of alive().sort(byPoints).slice(-out)) Object.assign(t, { state: "out", outAfter: i + 1 });
    }
  }

  const best = rules.championship === "race"
    ? (a: PlayoffTeam, b: PlayoffTeam) => (b.final ?? 0) - (a.final ?? 0) || byPoints(a, b)
    : (a: PlayoffTeam, b: PlayoffTeam) => b.points - a.points || (b.final ?? 0) - (a.final ?? 0) || a.seed - b.seed;
  const left = alive().sort(best);
  const champion = races.length > 0 && !pending.length && done.every(Boolean) ? (left[0] ?? null) : null;
  if (champion) champion.state = "champion";
  const gone = teams.filter((t) => t.state === "out").sort((a, b) => b.outAfter! - a.outAfter! || byPoints(a, b));
  const order = [...left, ...gone];
  order.forEach((t, i) => { t.rank = i + 1; });
  const next = pending[0] ?? null;
  return { teams: order, cuts, next, atRisk: new Set(next ? left.slice(-next.out).map((t) => t.teamId) : []), champion: champion?.teamId ?? null };
}
