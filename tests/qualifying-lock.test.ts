import { describe, expect, it } from "vitest";
import { lateChanges, type Lineup } from "@/lib/game/lineup";
import { lineupPhase, locksAt, type RaceClock } from "@/lib/game/race-window";
import { DEFAULT_SETTINGS, lateRules, type LateRules, type LeagueSettings } from "@/lib/game/settings";
import type { FeedScheduleRace } from "@/lib/nascar/feed";
import { parseSchedule } from "@/lib/nascar/parse";

const at = (hours: number) => new Date(Date.UTC(2026, 5, 1, hours));
const race = (over: Partial<RaceClock> = {}): RaceClock => ({ status: "scheduled", scheduledAt: at(48), qualifyingAt: at(24), currentLap: 0, currentStage: null, stageLaps: [], liveCheckedAt: null, ...over });

describe("when lineups lock", () => {
  it("is the green flag, unless the league picks qualifying", () => {
    expect([23, 24, 47, 48].map((h) => lineupPhase(race(), false, at(h)))).toEqual(["open", "open", "open", "locked"]);
    expect([23, 24, 47, 48].map((h) => lineupPhase(race(), true, at(h)))).toEqual(["open", "late", "late", "locked"]);
  });
  it("falls back to the green flag without a usable qualifying time", () => {
    for (const qualifyingAt of [null, undefined, at(60)]) {
      expect(locksAt(race({ qualifyingAt }), true)).toEqual(at(48));
      expect(lineupPhase(race({ qualifyingAt }), true, at(47))).toBe("open");
    }
  });
});

describe("changes after qualifying", () => {
  const before: Lineup = { starters: [1, 2, 3], garage: [9] };
  const rules = (over: Partial<LateRules> = {}): LateRules => ({ changes: 1, from: "any", garageOpen: false, ...over });
  const check = (starters: number[], garage: number[], r: LateRules) => { const c = lateChanges(before, { starters, garage }, r); return [c.used, c.problem === null]; };

  it("allows nothing by default", () => {
    expect(check([3, 1, 2], [9], rules({ changes: 0 }))).toEqual([0, true]);
    expect(lateChanges(before, { starters: [1, 2, 4], garage: [9] }, rules({ changes: 0 })).problem).toBe("Lineups locked when qualifying started.");
    expect(check([1, 2, 3], [8], rules({ changes: 0 }))).toEqual([1, false]);
  });
  it("counts each driver who comes in once", () => {
    expect(check([1, 2, 4], [9], rules())).toEqual([1, true]);
    // The one who made way can wait in the garage.
    expect(check([1, 2, 4], [3], rules())).toEqual([1, true]);
    // Trading places with the garage is one change too.
    expect(check([1, 2, 9], [3], rules())).toEqual([1, true]);
    expect(check([1, 4, 5], [9], rules())).toEqual([2, false]);
    expect(check([1, 4, 5], [9], rules({ changes: 2 }))).toEqual([2, true]);
    expect(check([1, 2, 4], [8], rules())).toEqual([2, false]);
  });
  it("can keep new starters to the garage they already had", () => {
    expect(check([1, 2, 9], [3], rules({ from: "garage" }))).toEqual([1, true]);
    expect(check([1, 2, 4], [9], rules({ from: "garage" }))).toEqual([1, false]);
    // An open garage can't be used to sneak someone new in.
    expect(check([1, 2, 3], [8], rules({ from: "garage", garageOpen: true }))).toEqual([0, true]);
    expect(check([1, 2, 8], [3], rules({ from: "garage", garageOpen: true }))).toEqual([1, false]);
  });
  it("can leave only the garage open", () => {
    expect(check([1, 2, 3], [8], rules({ changes: 0, garageOpen: true }))).toEqual([0, true]);
    expect(lateChanges(before, { starters: [1, 2, 9], garage: [3] }, rules({ changes: 0, garageOpen: true })).problem).toMatch(/Only the garage can change/);
  });
});

describe("the setting", () => {
  const with_ = (lineupLock: LeagueSettings["lineupLock"], garage = true): LeagueSettings => ({ ...DEFAULT_SETTINGS.weekly_starts, garage: { enabled: garage, slots: 1 }, lineupLock });
  it("is off for leagues made before it existed", () => {
    expect(lateRules({ ...DEFAULT_SETTINGS.weekly_starts, lineupLock: undefined } as unknown as LeagueSettings)).toBeNull();
    expect(lateRules(DEFAULT_SETTINGS.weekly_starts)).toBeNull();
  });
  it("ignores garage options in leagues without a garage", () => {
    const lock = { at: "qualifying" as const, changes: 2, from: "garage" as const, garageOpen: true };
    expect(lateRules(with_(lock))).toEqual({ changes: 2, from: "garage", garageOpen: true });
    expect(lateRules(with_(lock, false))).toEqual({ changes: 2, from: "any", garageOpen: false });
  });
});

describe("qualifying times", () => {
  const row = (schedule: FeedScheduleRace["schedule"]): FeedScheduleRace => ({
    race_id: 1, series_id: 1, race_season: 2026, race_name: "DAYTONA 500", race_type_id: 1, track_id: 1, track_name: "Daytona", date_scheduled: "2026-02-15T14:30:00", race_date: "2026-02-15T14:30:00",
    scheduled_distance: 500, scheduled_laps: 200, stage_1_laps: 65, stage_2_laps: 65, stage_3_laps: 70, stage_4_laps: 0, winner_driver_id: 0, playoff_round: 0, television_broadcaster: "FOX", schedule,
  } as FeedScheduleRace);
  const race = { event_name: "Race", run_type: 3, start_time_utc: "2026-02-15T19:30:00" };
  it("uses the first session, and does without when none is listed", () => {
    const q = (start_time_utc: string) => ({ event_name: "Qualifying", run_type: 2, start_time_utc });
    expect(parseSchedule([row([q("2026-02-13T00:00:00"), q("2026-02-12T01:15:00"), race])])[0]!.qualifyingAt).toEqual(new Date("2026-02-12T01:15:00Z"));
    expect(parseSchedule([row([{ event_name: "Random Drawing (Qualifying Lineup)", run_type: 0, start_time_utc: "2026-02-10T21:00:00" }, race])])[0]!.qualifyingAt).toBeNull();
    expect(parseSchedule([row([q(""), race])])[0]!.qualifyingAt).toBeNull();
  });
});
