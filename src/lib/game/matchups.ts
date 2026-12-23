import { roundPoints } from "./scoring";

/** Two teams facing each other for one race. Without an opponent, a team faces the average of everyone else. */
export type Pairing = [string, string | null];
export type Matchup = { a: string; b: string | null; aPoints: number; bPoints: number };
export type TeamRecord = { won: number; lost: number; tied: number; /** Points scored by opponents. */ against: number };

/**
 * Who faces whom in a given round. Everyone meets everyone else once before anyone meets twice, and with an odd
 * number of teams the one left over is a different team each round.
 */
export function pairTeams(teamIds: string[], round: number): Pairing[] {
  if (teamIds.length < 2) return [];
  // The circle method: one seat stays put while the rest move around it.
  const [fixed, ...others] = teamIds.length % 2 ? [null, ...teamIds] : teamIds;
  const shift = round % others.length;
  const line = [fixed!, ...others.slice(shift), ...others.slice(0, shift)];
  return Array.from({ length: line.length / 2 }, (_, i): Pairing => {
    const [a, b] = [line[i] ?? null, line[line.length - 1 - i] ?? null];
    return a ? [a, b] : [b!, null];
  });
}

/** Drops teams that have since left. Whoever faced them gets the league average instead. */
export function withoutDeparted(pairs: Pairing[], here: Set<string>): Pairing[] {
  return pairs.flatMap(([a, b]): Pairing[] => {
    const left = [a, b].filter((id) => id != null && here.has(id)) as string[];
    return left.length ? [[left[0]!, left[1] ?? null]] : [];
  });
}

/** A team without a lineup scores zero. */
export function scoreMatchups(pairs: Pairing[], points: (teamId: string) => number): Matchup[] {
  const field = pairs.flat().filter((id) => id != null);
  return pairs.flatMap(([a, b]) => {
    if (b) return [{ a, b, aPoints: points(a), bPoints: points(b) }];
    const others = field.filter((id) => id !== a);
    if (!others.length) return [];
    return [{ a, b, aPoints: points(a), bPoints: roundPoints(others.reduce((sum, id) => sum + points(id), 0) / others.length) }];
  });
}

/** The same matchup from one team's side, or null if they weren't in it. */
export function sideOf(m: Matchup, teamId: string) {
  if (m.a === teamId) return { opponent: m.b, points: m.aPoints, against: m.bPoints };
  if (m.b === teamId) return { opponent: m.a as string | null, points: m.bPoints, against: m.aPoints };
  return null;
}
export type Outcome = "won" | "lost" | "tied";
export const outcome = (s: { points: number; against: number }): Outcome => (s.points > s.against ? "won" : s.points < s.against ? "lost" : "tied");

/** Adds up finished rounds. A round where nobody has a score yet, because results aren't in, counts for nothing. */
export function tally(teamIds: string[], rounds: Matchup[][]): Map<string, TeamRecord> {
  const records = new Map(teamIds.map((id) => [id, { won: 0, lost: 0, tied: 0, against: 0 }]));
  for (const round of rounds) {
    if (!round.some((m) => m.aPoints || m.bPoints)) continue;
    for (const m of round) {
      for (const id of [m.a, m.b]) {
        const record = id && records.get(id);
        if (!record) continue;
        const side = sideOf(m, id)!;
        record[outcome(side)]++;
        record.against = roundPoints(record.against + side.against);
      }
    }
  }
  return records;
}

/** Best record first. Teams can join late, so more wins beats a better percentage over fewer races. */
export const compareRecords = (a: TeamRecord, b: TeamRecord) => b.won + b.tied / 2 - (a.won + a.tied / 2) || a.lost - b.lost;
