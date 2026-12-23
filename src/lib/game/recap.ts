import { easternToUtc } from "@/lib/nascar/parse";
import { outcome, type Matchup } from "./matchups";
import { roundPoints } from "./scoring";

export type Scored = { driverId: number; points: number };
export type RecapTeam = {
  teamId: string;
  points: number;
  starters: Scored[];
  /** Drivers the team had and didn't start, who did race. */
  spare: (Scored & { from: "garage" | "bench" })[];
};

export type Recap = {
  /** Best first. */
  scores: { teamId: string; points: number; rank: number }[];
  /** Everyone who had the best score, or nobody when no team scored. */
  top: { teamIds: string[]; points: number } | null;
  /** The swap that would have helped the most. */
  bench: { teamId: string; started: Scored; sat: Scored; from: "garage" | "bench"; lost: number; /** It would have changed who won their matchup. */ cost: boolean } | null;
  /** The worst driver anyone started, for leagues where nobody has a driver to spare. */
  dud: ({ teamId: string } & Scored) | null;
  /** Two teams, higher score first. `matchup` when they were facing each other. */
  close: { teamIds: [string, string | null]; points: [number, number]; margin: number; matchup: boolean } | null;
  /** The most one-sided matchup. */
  blowout: { teamIds: [string, string | null]; points: [number, number]; margin: number } | null;
  /** The best driver anyone started, and who had them. */
  star: ({ teamIds: string[] } & Scored) | null;
  climber: { teamId: string; from: number; to: number } | null;
};

/** The first of the highest. */
const most = <T>(list: T[], by: (x: T) => number): T | null => list.reduce<T | null>((best, x) => (best === null || by(x) > by(best) ? x : best), null);

/** `teams` in standings order, which settles who comes first when two are level. */
export function buildRecap(input: { teams: RecapTeam[]; matchups: Matchup[]; before: Map<string, number>; after: Map<string, number> }): Recap {
  const { teams, matchups, before, after } = input;
  const order = [...teams].sort((a, b) => b.points - a.points);
  const scores = order.map((t) => ({ teamId: t.teamId, points: t.points, rank: order.findIndex((x) => x.points === t.points) + 1 }));
  const best = scores[0];
  const top = best && best.points > 0 ? { teamIds: scores.filter((s) => s.points === best.points).map((s) => s.teamId), points: best.points } : null;

  const swaps = teams.flatMap((t) => {
    const started = most(t.starters, (d) => -d.points);
    const sat = most(t.spare, (d) => d.points);
    if (!started || !sat || sat.points <= started.points) return [];
    const lost = roundPoints(sat.points - started.points);
    const mine = matchups.find((m) => m.a === t.teamId || m.b === t.teamId);
    const against = mine && (mine.a === t.teamId ? mine.bPoints : mine.aPoints);
    return [{ teamId: t.teamId, started, sat: { driverId: sat.driverId, points: sat.points }, from: sat.from, lost, cost: against !== undefined && outcome({ points: t.points, against }) !== "won" && t.points + lost > against }];
  });
  const starts = teams.flatMap((t) => t.starters.map((d) => ({ teamId: t.teamId, ...d })));
  const star = most(starts, (d) => d.points);

  const sides = matchups.filter((m) => m.aPoints || m.bPoints).map((m) => {
    const [teamIds, points] = m.b === null || m.aPoints >= m.bPoints ? [[m.a, m.b] as [string, string | null], [m.aPoints, m.bPoints] as [number, number]] : [[m.b, m.a] as [string, string | null], [m.bPoints, m.aPoints] as [number, number]];
    return { teamIds, points, margin: roundPoints(Math.abs(points[0] - points[1])), matchup: true };
  });
  // Teams with nothing on the board aren't in a close finish with each other.
  const field = order.filter((t) => t.points > 0);
  const gaps = field.slice(1).map((t, i) => ({ teamIds: [field[i]!.teamId, t.teamId] as [string, string], points: [field[i]!.points, t.points] as [number, number], margin: roundPoints(field[i]!.points - t.points), matchup: false }));
  const faced = sides.filter((s) => s.teamIds[1] !== null);
  const blowout = faced.length > 1 ? most(faced, (s) => s.margin) : null;

  const climbs = teams.flatMap((t) => {
    const [from, to] = [before.get(t.teamId), after.get(t.teamId)];
    return from && to && to < from ? [{ teamId: t.teamId, from, to }] : [];
  });
  return {
    scores, top,
    bench: most(swaps, (s) => s.lost),
    dud: teams.some((t) => t.spare.length) ? null : most(starts, (d) => -d.points),
    close: most(faced.length ? faced : gaps, (g) => -g.margin),
    blowout: blowout && { teamIds: blowout.teamIds, points: blowout.points, margin: blowout.margin },
    star: star && star.points > 0 ? { driverId: star.driverId, points: star.points, teamIds: starts.filter((d) => d.driverId === star.driverId).map((d) => d.teamId) } : null,
    climber: most(climbs, (c) => c.from - c.to),
  };
}

/** Nine in the morning in New York, the day after the race. NASCAR has usually finished checking the cars by then. */
export function recapDueAt(race: { scheduledAt: Date }): Date {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(race.scheduledAt);
  const next = new Date(new Date(`${day}T12:00:00Z`).getTime() + 24 * 3600_000).toISOString().slice(0, 10);
  return easternToUtc(`${next}T09:00:00`)!;
}
