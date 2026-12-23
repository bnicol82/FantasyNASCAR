import { garageSlots, isOpenPool, type LateRules, type LeagueFormat, type LeagueSettings } from "./settings";

export type Lineup = { starters: number[]; garage: number[] };

export type LineupContext = {
  settings: LeagueSettings;
  /** Drivers this team may use for the race. */
  eligible: Set<number>;
  /** Starts already used by this team in the current cap period, not counting this race. */
  startsUsed: Map<number, number>;
  /** Drivers whose starts are free for this race. */
  fullTime?: Set<number>;
};

/** Null means no limit. */
export function startsLeft(ctx: Pick<LineupContext, "settings" | "startsUsed" | "fullTime">, driverId: number): number | null {
  const { startCap } = ctx.settings;
  if (!startCap.enabled || ctx.fullTime?.has(driverId)) return null;
  return Math.max(0, startCap.max - (ctx.startsUsed.get(driverId) ?? 0));
}

/** Returns a message for the first problem found, or null when the lineup is legal. */
export function validateLineup(
  lineup: Lineup,
  ctx: LineupContext,
  nameOf: (driverId: number) => string = (id) => `Driver ${id}`,
): string | null {
  const { settings } = ctx;
  const all = [...lineup.starters, ...lineup.garage];
  if (lineup.starters.length > settings.starters) return `You can start ${settings.starters} driver${settings.starters === 1 ? "" : "s"}.`;
  const slots = garageSlots(settings);
  if (lineup.garage.length > slots) {
    return slots ? `Your garage holds ${slots} driver${slots === 1 ? "" : "s"}.` : "This league doesn't use a garage.";
  }
  if (new Set(all).size !== all.length) return "Each driver can only be in your lineup once.";
  for (const id of all) {
    if (!ctx.eligible.has(id)) return `${nameOf(id)} isn't available to your team for this race.`;
    // Garage drivers need a start in reserve too, because a swap spends one.
    if (startsLeft(ctx, id) === 0) return `${nameOf(id)} has no starts left.`;
  }
  return null;
}

/**
 * Compares a lineup with the one a team had when qualifying started. A change is a driver who wasn't starting then, or
 * one who wasn't in the lineup at all being parked in the garage. Trading places counts once, and undoing a change gives it back.
 */
export function lateChanges(before: Lineup, next: Lineup, rules: LateRules): { used: number; problem: string | null } {
  const parked = rules.garageOpen ? [] : next.garage.filter((d) => !before.garage.includes(d) && !before.starters.includes(d));
  const started = next.starters.filter((d) => !before.starters.includes(d));
  const used = started.length + parked.length;
  let problem: string | null = null;
  if (used > 0 && rules.changes === 0) {
    problem = rules.garageOpen ? "Only the garage can change now that qualifying has started." : "Lineups locked when qualifying started.";
  } else if (rules.from === "garage" && (parked.length || started.some((d) => !before.garage.includes(d)))) {
    problem = "New starters can only come from the garage you had when qualifying started.";
  } else if (used > rules.changes) {
    problem = `You can only change ${rules.changes} driver${rules.changes === 1 ? "" : "s"} after qualifying starts. This lineup changes ${used}.`;
  }
  return { used, problem };
}

/** Trade a starter for a garage driver. The rest of the lineup keeps its order. */
export function swapGarage(lineup: Lineup, starterId: number, garageId: number): Lineup {
  if (!lineup.starters.includes(starterId)) throw new Error("That driver isn't one of your starters.");
  if (!lineup.garage.includes(garageId)) throw new Error("That driver isn't in your garage.");
  return {
    starters: lineup.starters.map((d) => (d === starterId ? garageId : d)),
    garage: lineup.garage.map((d) => (d === garageId ? starterId : d)),
  };
}

/**
 * Lineup for a team that never set one.
 * Drafted leagues fill from the drivers the team owns, since those are theirs anyway.
 * Leagues where anyone can be picked only reuse last week's picks, and only when the league allows it, because choosing
 * drivers for someone would spend their limited starts.
 */
export function defaultLineup(input: {
  format: LeagueFormat;
  ctx: LineupContext;
  previous: Lineup | null;
  /** Drivers to fill from, best first. For drafts this is pick order or season rank. */
  owned: number[];
}): Lineup | null {
  const { format, ctx, previous, owned } = input;
  const usable = (id: number) => ctx.eligible.has(id) && startsLeft(ctx, id) !== 0;
  const slots = garageSlots(ctx.settings);

  if (isOpenPool(format)) {
    if (!ctx.settings.carryOver || !previous) return null;
    const starters = previous.starters.filter(usable).slice(0, ctx.settings.starters);
    const garage = previous.garage.filter((d) => usable(d) && !starters.includes(d)).slice(0, slots);
    return starters.length || garage.length ? { starters, garage } : null;
  }

  const keep = ctx.settings.carryOver && previous ? previous : { starters: [], garage: [] };
  const starters = keep.starters.filter(usable).slice(0, ctx.settings.starters);
  const garage = keep.garage.filter((d) => usable(d) && !starters.includes(d)).slice(0, slots);
  for (const id of owned.filter(usable)) {
    if (starters.includes(id) || garage.includes(id)) continue;
    if (starters.length < ctx.settings.starters) starters.push(id);
    else if (garage.length < slots) garage.push(id);
  }
  return starters.length || garage.length ? { starters, garage } : null;
}
