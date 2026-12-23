import { lineupLocked, type RaceClock } from "./race-window";

/** A spell as one of a team's full-time drivers. While it lasts, their starts are free. */
export type Stint = { driverId: number; addedAt: Date; removedAt: Date | null };

/** Whether a race starting at `at` falls inside one of the driver's stints. */
export const fullTimeAt = (stints: Stint[], driverId: number, at: Date) =>
  stints.some((s) => s.driverId === driverId && s.addedAt <= at && (!s.removedAt || s.removedAt > at));

/** A team can change its mind until the next race locks. After that only the commissioner can step in. */
export const stintLocked = (stint: Pick<Stint, "addedAt">, races: RaceClock[], now: Date) =>
  races.some((r) => r.scheduledAt >= stint.addedAt && lineupLocked(r, now));

export const REPLACE_REASONS = ["injured", "disqualified"] as const;
export type ReplaceReason = (typeof REPLACE_REASONS)[number];
