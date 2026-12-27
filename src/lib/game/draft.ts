/** Snake order: 1→n, then n→1, and so on. `pick` is 1-based. */
export function teamOnClock(order: string[], pick: number): { teamId: string; round: number } {
  const n = order.length;
  const round = Math.floor((pick - 1) / n);
  const i = (pick - 1) % n;
  return { teamId: order[round % 2 === 0 ? i : n - 1 - i]!, round: round + 1 };
}

export const totalPicks = (teams: number, rounds: number) => teams * rounds;

export function shuffle<T>(items: T[], random: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * Draft order for one week.
 * - reverse_standings: last place picks first. Before any race has been scored the order is random.
 * - rotate: the first pick moves down one team each week.
 */
export function weeklyOrder(
  mode: "random" | "reverse_standings" | "rotate",
  input: { teamsByJoinDate: string[]; standingsBestFirst: string[]; anyScored: boolean; draftNumber: number },
  random: () => number = Math.random,
): string[] {
  const { teamsByJoinDate: teams, standingsBestFirst, anyScored, draftNumber } = input;
  if (mode === "rotate" && teams.length) {
    const shift = draftNumber % teams.length;
    return [...teams.slice(shift), ...teams.slice(0, shift)];
  }
  if (mode === "reverse_standings" && anyScored) return [...standingsBestFirst].reverse();
  return shuffle(teams, random);
}

/** First available driver from the team's own queue, otherwise the best-ranked driver left. */
export function autoPick(queue: number[], rankedPool: number[], taken: Set<number>): number | null {
  const pool = new Set(rankedPool);
  return queue.find((d) => pool.has(d) && !taken.has(d)) ?? rankedPool.find((d) => !taken.has(d)) ?? null;
}

/**
 * Whether a draft room should ask the server to play out the clock: a scheduled start or a pick deadline has passed.
 * `nowMs` is the server's time as the room sees it (the device clock plus the measured skew).
 */
export function clockRanOut(draft: { status: string; scheduledAt: string | null; deadline: string | null }, nowMs: number): boolean {
  const at = draft.status === "scheduled" ? draft.scheduledAt : draft.status === "live" ? draft.deadline : null;
  return at != null && new Date(at).getTime() <= nowMs;
}
