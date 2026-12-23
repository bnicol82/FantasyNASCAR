/**
 * When lineups and the garage are open. This is the one place that decides, and it
 * is pure so the rule can be tested without a database or a live race.
 */
export type RaceClock = {
  status: "scheduled" | "live" | "final";
  scheduledAt: Date;
  /** Laps the leader has completed. */
  currentLap: number;
  /** Stage reported by the live feed, when there is one. */
  currentStage: number | null;
  /** Length of each stage in laps, e.g. [80, 85, 102]. Empty when the race has no stages or NASCAR has not published them. */
  stageLaps: number[];
  /** Last time the live feed was read successfully for this race. */
  liveCheckedAt: Date | null;
  /** The race was postponed after lineups had locked and been shown. */
  lineupsSeen?: boolean;
  /** When qualifying starts, once NASCAR has posted it. */
  qualifyingAt?: Date | null;
};

/** A garage swap needs a live reading at least this recent. Short tracks turn a lap in 15 seconds, so keep it tight. */
export const LIVE_FRESH_MS = 30_000;

export const lineupLocked = (race: RaceClock, now: Date) =>
  race.status !== "scheduled" || race.lineupsSeen === true || now.getTime() >= race.scheduledAt.getTime();

/**
 * When a league's lineups lock. A league can choose the start of qualifying; until NASCAR posts that time, and if it
 * never does, they lock with the race.
 */
export const locksAt = (race: Pick<RaceClock, "scheduledAt" | "qualifyingAt">, atQualifying: boolean) =>
  atQualifying && race.qualifyingAt && race.qualifyingAt < race.scheduledAt ? race.qualifyingAt : race.scheduledAt;

/** "late" is from the start of qualifying to the green flag, when the league decides what can still change. Lineups stay hidden until "locked". */
export function lineupPhase(race: RaceClock, atQualifying: boolean, now: Date): "open" | "late" | "locked" {
  if (lineupLocked(race, now)) return "locked";
  return now >= locksAt(race, atQualifying) ? "late" : "open";
}

/** Lap on which stage 2 ends. Stage 3 begins the moment the leader completes it. */
export function stageThreeStartsAfterLap(stageLaps: number[]): number | null {
  const [one, two] = stageLaps;
  return one && two ? one + two : null;
}

export function stageForLap(stageLaps: number[], lapsCompleted: number): number | null {
  if (!stageLaps.length) return null;
  let end = 0;
  for (const [i, laps] of stageLaps.entries()) {
    end += laps;
    if (lapsCompleted < end) return i + 1;
  }
  return stageLaps.length;
}

export type GarageWindow =
  | { state: "lineup_open" }
  | { state: "open"; lapsLeft: number | null }
  | { state: "closed"; reason: "stage_three" | "finished" | "no_stages" }
  | { state: "unconfirmed" };

export function garageWindow(race: RaceClock, now: Date): GarageWindow {
  if (race.status === "final") return { state: "closed", reason: "finished" };
  if (!lineupLocked(race, now)) return { state: "lineup_open" };

  const cutoff = stageThreeStartsAfterLap(race.stageLaps);
  if (race.status === "live") {
    // Checked before freshness: once stage 3 has been seen, a stale feed cannot reopen the garage.
    if ((race.currentStage ?? 0) >= 3 || (cutoff != null && race.currentLap >= cutoff)) {
      return { state: "closed", reason: "stage_three" };
    }
    if (cutoff == null && race.currentStage == null) return { state: "closed", reason: "no_stages" };
  }

  const fresh = race.liveCheckedAt && now.getTime() - race.liveCheckedAt.getTime() <= LIVE_FRESH_MS;
  if (!fresh) return { state: "unconfirmed" };
  return { state: "open", lapsLeft: cutoff == null ? null : cutoff - race.currentLap };
}

export const GARAGE_MESSAGES: Record<string, string> = {
  stage_three: "Stage 3 has started, so the garage is closed for this race.",
  finished: "This race is over, so the garage is closed.",
  no_stages: "This race has no stages, so the garage closed at the green flag.",
  unconfirmed: "The live race feed isn't responding, so we can't confirm that stage 3 hasn't started. Try again in a moment.",
};
