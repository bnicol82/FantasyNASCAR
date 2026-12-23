import { easternToUtc } from "@/lib/nascar/parse";
import { locksAt } from "./race-window";

/** Results settle, and chops become official, within a day of the race. Bids are never opened before that. */
const SETTLE_MS = 24 * 3600_000;
/** Managers get at least this long to use a driver they've just won. */
const NOTICE_MS = 24 * 3600_000;
const DAY_MS = 24 * 3600_000;

type BidRace = { scheduledAt: Date; qualifyingAt: Date | null };

/** Noon in New York on the first day at or after `from` that matches, or on any day when none is given. */
function noonAfter(from: Date, day?: number): Date {
  for (let i = 0; ; i++) {
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(from.getTime() + i * DAY_MS));
    const noon = easternToUtc(`${date}T12:00:00`)!;
    if (noon >= from && (day === undefined || new Date(`${date}T12:00:00Z`).getUTCDay() === day)) return noon;
  }
}

/**
 * When bids are opened after each race: noon Eastern on the league's day. If that would leave less than a day before
 * lineups lock again, it moves up. Null when two races are too close together to fit it in, so bids wait for the next one.
 */
export function bidTimes(races: BidRace[], day: number, atQualifying: boolean): (Date | null)[] {
  return races.map((race, i) => {
    const next = races[i + 1];
    const from = new Date(race.scheduledAt.getTime() + SETTLE_MS);
    const by = next ? new Date(locksAt(next, atQualifying).getTime() - NOTICE_MS) : null;
    if (by && by < from) return null;
    const fits = (at: Date) => !by || at <= by;
    return [noonAfter(from, day), noonAfter(from)].find(fits) ?? by;
  });
}

/** Free agents are first come, first served ("open") or held for bids. */
export type WaiverClock = { state: "open"; until: Date | null } | { state: "bids"; opensAt: Date | null };

/** Every race puts the drivers nobody owns on hold until bids are opened. Whoever is left can then be added freely until the next race. */
export function waiverClock(races: BidRace[], day: number, atQualifying: boolean, now: Date): WaiverClock {
  const times = bidTimes(races, day, atQualifying);
  const last = races.findLastIndex((r) => r.scheduledAt <= now);
  const opened = last < 0 || (times[last] != null && times[last] <= now);
  if (opened) return { state: "open", until: races[last + 1]?.scheduledAt ?? null };
  return { state: "bids", opensAt: opensAfter(times, now) };
}

/** When a bid placed at this moment is opened. */
export const opensAfter = (times: (Date | null)[], placed: Date): Date | null => times.find((t) => t != null && t > placed) ?? null;

export type Bid = { driverId: number; dropId: number | null; amount: number };
export type PlacedBid = Bid & { id: string; teamId: string };
export const BID_OUTCOMES = ["won", "outbid", "budget", "full", "gone", "out"] as const;
export type BidOutcome = (typeof BID_OUTCOMES)[number];

/**
 * Opens a set of bids. The highest goes first, and each win changes what the team can still afford and has room for, so
 * a manager can bid on several drivers and name the same one to drop for all of them.
 */
export function openBids(input: {
  /** In the order they were placed. */
  bids: PlacedBid[];
  /** Driver to the team that owns them. */
  owners: Map<number, string>;
  budgets: Map<string, number>;
  rosterSize: number;
  /** Who wins a tie, first to last. Teams that aren't listed can't win anything. */
  tieOrder: string[];
}): { outcomes: Map<string, BidOutcome>; wins: PlacedBid[] } {
  const owners = new Map(input.owners);
  const budgets = new Map(input.budgets);
  const outcomes = new Map<string, BidOutcome>();
  const wins: PlacedBid[] = [];
  const turn = (id: string) => input.tieOrder.indexOf(id);
  const size = (id: string) => [...owners.values()].filter((t) => t === id).length;

  for (const bid of [...input.bids].sort((a, b) => b.amount - a.amount || turn(a.teamId) - turn(b.teamId))) {
    const { teamId, driverId, amount } = bid;
    // Already used to make room for another driver.
    const dropId = bid.dropId != null && owners.get(bid.dropId) === teamId ? bid.dropId : null;
    const outcome: BidOutcome =
      turn(teamId) < 0 ? "out"
      : wins.some((w) => w.driverId === driverId) ? "outbid"
      : owners.has(driverId) ? "gone"
      : amount > (budgets.get(teamId) ?? 0) ? "budget"
      : size(teamId) - (dropId == null ? 0 : 1) >= input.rosterSize ? "full"
      : "won";
    outcomes.set(bid.id, outcome);
    if (outcome !== "won") continue;
    if (dropId != null) owners.delete(dropId);
    owners.set(driverId, teamId);
    budgets.set(teamId, budgets.get(teamId)! - amount);
    wins.push({ ...bid, dropId });
  }
  return { outcomes, wins };
}
