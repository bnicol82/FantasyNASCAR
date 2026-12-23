import type { TradeRules } from "./settings";

export type TradeSide = { teamId: string; name: string; /** Everyone on the team now. */ roster: number[]; gives: number[] };

/** Why a trade can't go through as things stand, or null when it can. */
export function tradeProblem(a: TradeSide, b: TradeSide, rosterSize: number, nameOf: (id: number) => string): string | null {
  if (a.teamId === b.teamId) return "Pick another team to trade with.";
  for (const [side, other] of [[a, b], [b, a]] as const) {
    if (!side.gives.length) return "Each team has to give up at least one driver.";
    if (new Set(side.gives).size !== side.gives.length) return "Each driver can only be in a trade once.";
    const missing = side.gives.find((d) => !side.roster.includes(d));
    if (missing !== undefined) return `${nameOf(missing)} isn't on ${side.name} anymore.`;
    const after = side.roster.length - side.gives.length + other.gives.length;
    if (after > rosterSize) return `${side.name} would have ${after} drivers, and teams can have ${rosterSize}.`;
  }
  return null;
}

/** Whether teams can still agree to trades. */
export const tradingClosed = (rules: TradeRules, races: { scheduledAt: Date; isPlayoff: boolean }[], now: Date): boolean =>
  rules.deadline === "playoffs" && races.some((r) => r.isPlayoff && r.scheduledAt <= now);
