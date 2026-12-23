import { lineupLocked, type RaceClock } from "./race-window";

/**
 * Which races each team started each driver in: team id → driver id → races, oldest first.
 *
 * Only races whose lineups have locked are counted. A lineup set for an upcoming race is that team's secret until
 * the green flag, so it must never show up here.
 */
export function countStarts<R extends RaceClock & { id: number }>(
  races: R[],
  lineups: { teamId: string; raceId: number; starters: number[] }[],
  now: Date,
): Map<string, Map<number, R[]>> {
  const out = new Map<string, Map<number, R[]>>();
  for (const race of races.filter((r) => lineupLocked(r, now)).sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime())) {
    for (const lineup of lineups.filter((l) => l.raceId === race.id)) {
      const team = out.get(lineup.teamId) ?? new Map<number, R[]>();
      out.set(lineup.teamId, team);
      for (const driverId of lineup.starters) team.set(driverId, [...(team.get(driverId) ?? []), race]);
    }
  }
  return out;
}
