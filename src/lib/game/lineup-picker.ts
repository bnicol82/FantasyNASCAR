import { oddsChance } from "./odds";

/**
 * How the lineup editor moves drivers around before a race. Plain functions so the rules can be tested without a browser.
 * An empty spot is null. Nothing here checks the league's rules; validateLineup and lateChanges in ./lineup do that on save.
 */
export type Slots = { starters: (number | null)[]; garage: (number | null)[] };
export type Area = keyof Slots;
export type Spot = { area: Area; index: number };

/** What the picker needs to know about a driver. */
export type PoolDriver = {
  id: number; last: string; name: string; car: string; team: string | null;
  points: number; avgFinish: number | null; odds: number | null;
  /** Null without a limit, and for full-time drivers. */
  startsLeft: number | null;
  fullTime: boolean;
  entered: boolean;
};

export const pad = (ids: number[], size: number) => Array.from({ length: size }, (_, i) => ids[i] ?? null);
export const filled = (ids: (number | null)[]) => ids.filter((d): d is number => d != null);
export const sameSpot = (a: Spot | null, b: Spot | null) => !!a && !!b && a.area === b.area && a.index === b.index;

/** Whether a driver can go in a lineup at all: on the entry list with a start to spend. */
export const usable = (d: PoolDriver) => d.entered && d.startsLeft !== 0;

export type SortKey = "points" | "avg" | "odds" | "starts" | "name";
export type Sort = {
  label: string;
  value: (d: PoolDriver) => number | string | null;
  /** The two ways to run, the usual one first. */
  ways: [{ up: boolean; label: string }, { up: boolean; label: string }];
};
const HIGH = { up: false, label: "High to low" };
const LOW = { up: true, label: "Low to high" };
export const SORTS: Record<SortKey, Sort> = {
  points: { label: "Season points", value: (d) => d.points, ways: [HIGH, LOW] },
  avg: { label: "Average finish", value: (d) => d.avgFinish, ways: [LOW, HIGH] },
  odds: { label: "Vegas odds", value: (d) => (d.odds == null ? null : oddsChance(d.odds)), ways: [{ up: false, label: "Favorites first" }, { up: true, label: "Longshots first" }] },
  starts: { label: "Starts", value: (d) => d.startsLeft ?? Infinity, ways: [HIGH, LOW] },
  name: { label: "Name", value: (d) => d.last, ways: [{ up: true, label: "A to Z" }, { up: false, label: "Z to A" }] },
};

export const compare = ({ value }: Sort, up: boolean) => (a: PoolDriver, b: PoolDriver) => {
  const [x, y] = [value(a), value(b)];
  // Drivers with nothing to sort by go last either way.
  if (x == null || y == null) return Number(x == null) - Number(y == null) || b.points - a.points;
  if (x === y) return b.points - a.points;
  const order = typeof x === "string" ? x.localeCompare(String(y)) : x < Number(y) ? -1 : 1;
  return up ? order : -order;
};

export type PoolFilter = {
  query: string;
  /** Hide drivers who aren't on this race's entry list. */
  inRace: boolean;
  /** Hide drivers with no starts left. */
  hasStarts: boolean;
};

/** Drivers not in the lineup yet that match the search and filters. A search for a number matches the car exactly. */
export function filterPool<D extends PoolDriver>(drivers: D[], used: Set<number>, filter: PoolFilter): D[] {
  const q = filter.query.trim().toLowerCase().replace(/^#/, "");
  return drivers.filter((d) => {
    if (used.has(d.id)) return false;
    if (filter.inRace && !d.entered) return false;
    if (filter.hasStarts && d.startsLeft === 0) return false;
    if (!q) return true;
    if (/^\d+$/.test(q)) return d.car === q;
    return `${d.name} ${d.team ?? ""}`.toLowerCase().includes(q);
  });
}

/** The first empty spot that can take a driver, starters before the garage. */
export function nextOpen(slots: Slots, openTo: (area: Area) => boolean): Spot | null {
  for (const area of ["starters", "garage"] as const) {
    const index = slots[area].indexOf(null);
    if (index >= 0 && openTo(area)) return { area, index };
  }
  return null;
}

/**
 * Where the next driver tapped will go: the spot the manager picked, even one that's filled (the driver there makes way),
 * or else the first open one.
 */
export function targetSpot(slots: Slots, picked: Spot | null, openTo: (area: Area) => boolean): Spot | null {
  if (picked && openTo(picked.area) && picked.index < slots[picked.area].length) return picked;
  return nextOpen(slots, openTo);
}

/** Puts a driver in a spot. Whoever was there goes back to the pool. A driver already elsewhere in the lineup moves. */
export function place(slots: Slots, spot: Spot, id: number): Slots {
  const next: Slots = { starters: slots.starters.map((d) => (d === id ? null : d)), garage: slots.garage.map((d) => (d === id ? null : d)) };
  next[spot.area][spot.index] = id;
  return next;
}

export const clear = (slots: Slots, spot: Spot): Slots => ({ ...slots, [spot.area]: slots[spot.area].map((d, i) => (i === spot.index ? null : d)) });

/** Trades places between a starter and the garage: with the first empty spot on the other side, or else the first one. */
export function trade(slots: Slots, from: Spot): Slots {
  const other: Area = from.area === "starters" ? "garage" : "starters";
  const to: Spot = { area: other, index: Math.max(0, slots[other].indexOf(null)) };
  const next: Slots = { starters: [...slots.starters], garage: [...slots.garage] };
  const a = next[from.area][from.index]!;
  next[from.area][from.index] = next[to.area][to.index] ?? null;
  next[to.area][to.index] = a;
  return next;
}

/**
 * Fills every empty starter spot, then the garage, with the best drivers left in the order given (the list as sorted on
 * screen). Skips drivers who aren't racing or have no starts left. Spots already filled stay as they are.
 */
export function fillEmpty(slots: Slots, ranked: PoolDriver[], openTo: (area: Area) => boolean): Slots {
  const used = new Set([...filled(slots.starters), ...filled(slots.garage)]);
  const left = ranked.filter((d) => usable(d) && !used.has(d.id));
  const next: Slots = { starters: [...slots.starters], garage: [...slots.garage] };
  for (const area of ["starters", "garage"] as const) {
    if (!openTo(area)) continue;
    next[area] = next[area].map((d) => d ?? left.shift()?.id ?? null);
  }
  return next;
}
