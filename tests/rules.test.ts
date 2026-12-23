import { describe, expect, it } from "vitest";
import { autoPick, teamOnClock, weeklyOrder } from "@/lib/game/draft";
import { defaultLineup, swapGarage, validateLineup, type LineupContext } from "@/lib/game/lineup";
import { countStarts } from "@/lib/game/starts";
import { garageWindow, LIVE_FRESH_MS, lineupLocked, stageForLap, type RaceClock } from "@/lib/game/race-window";
import { DEFAULT_SETTINGS } from "@/lib/game/settings";

describe("snake draft", () => {
  it("reverses every other round", () => {
    const seq = Array.from({ length: 9 }, (_, i) => teamOnClock(["a", "b", "c"], i + 1).teamId).join("");
    expect(seq).toBe("abccbaabc");
    expect(teamOnClock(["a", "b", "c"], 4)).toEqual({ teamId: "c", round: 2 });
  });

  it("orders weekly drafts by reverse standings, rotation, or chance", () => {
    const input = { teamsByJoinDate: ["a", "b", "c"], standingsBestFirst: ["b", "a", "c"], anyScored: true, draftNumber: 4 };
    expect(weeklyOrder("reverse_standings", input)).toEqual(["c", "a", "b"]);
    expect(weeklyOrder("rotate", input)).toEqual(["b", "c", "a"]);
    expect(weeklyOrder("reverse_standings", { ...input, anyScored: false }, () => 0).sort()).toEqual(["a", "b", "c"]);
  });

  it("autopicks from the queue, then by rank, skipping taken drivers", () => {
    expect(autoPick([9, 5], [1, 2, 5, 9], new Set([9]))).toBe(5);
    expect(autoPick([], [1, 2], new Set([1]))).toBe(2);
    expect(autoPick([99], [1], new Set([1]))).toBeNull();
  });
});

describe("garage window", () => {
  const green = new Date("2027-02-14T19:30:00Z");
  const at = (min: number) => new Date(green.getTime() + min * 60_000);
  const race = (over: Partial<RaceClock> = {}): RaceClock => ({
    status: "live", scheduledAt: green, currentLap: 40, currentStage: 1, stageLaps: [65, 65, 70], liveCheckedAt: at(30), ...over,
  });

  it("is part of normal lineup editing before the race", () => {
    expect(garageWindow(race({ status: "scheduled", liveCheckedAt: null }), at(-1)).state).toBe("lineup_open");
    expect(lineupLocked(race({ status: "scheduled" }), at(-1))).toBe(false);
    expect(lineupLocked(race({ status: "scheduled" }), at(0))).toBe(true);
  });

  it("stays open through stages 1 and 2 and counts down the laps", () => {
    expect(garageWindow(race(), at(30))).toEqual({ state: "open", lapsLeft: 90 });
    expect(garageWindow(race({ currentLap: 129, currentStage: 2 }), at(30))).toEqual({ state: "open", lapsLeft: 1 });
  });

  it("closes when the leader finishes stage 2, even if the feed still says stage 2", () => {
    expect(garageWindow(race({ currentLap: 130, currentStage: 2 }), at(30))).toEqual({ state: "closed", reason: "stage_three" });
  });

  it("closes when the feed reports stage 3, even without stage lengths", () => {
    expect(garageWindow(race({ currentStage: 3, stageLaps: [] }), at(30)).state).toBe("closed");
  });

  it("uses the same rule for four-stage races", () => {
    const coke = { stageLaps: [100, 100, 100, 100] };
    expect(garageWindow(race({ ...coke, currentLap: 199, currentStage: 2 }), at(30)).state).toBe("open");
    expect(garageWindow(race({ ...coke, currentLap: 200, currentStage: 2 }), at(30)).state).toBe("closed");
  });

  it("refuses swaps when the live reading is stale, but never reopens after stage 3", () => {
    const stale = new Date(at(30).getTime() + LIVE_FRESH_MS + 1);
    expect(garageWindow(race(), stale).state).toBe("unconfirmed");
    expect(garageWindow(race({ currentStage: 3 }), stale)).toEqual({ state: "closed", reason: "stage_three" });
  });

  it("stays open through a rain delay after the scheduled start", () => {
    const delayed = race({ status: "scheduled", currentLap: 0, currentStage: null, liveCheckedAt: at(45) });
    expect(garageWindow(delayed, at(45)).state).toBe("open");
  });

  it("closes once the race is final", () => {
    expect(garageWindow(race({ status: "final" }), at(300))).toEqual({ state: "closed", reason: "finished" });
  });

  it("derives the stage from the lap count", () => {
    expect([0, 64, 65, 130, 200].map((l) => stageForLap([65, 65, 70], l))).toEqual([1, 1, 2, 3, 3]);
  });
});

describe("starts by team", () => {
  const now = new Date("2027-03-01T00:00:00Z");
  const race = (id: number, days: number, status: RaceClock["status"]) =>
    ({ id, status, scheduledAt: new Date(now.getTime() + days * 86_400_000), currentLap: 0, currentStage: null, stageLaps: [], liveCheckedAt: null });
  const races = [race(3, 7, "scheduled"), race(2, 0, "scheduled"), race(1, -7, "final")];

  it("counts locked races only, so nobody sees an upcoming lineup", () => {
    const starts = countStarts(races, [
      { teamId: "a", raceId: 1, starters: [5, 11] }, { teamId: "a", raceId: 2, starters: [5] }, { teamId: "a", raceId: 3, starters: [5, 24] },
      { teamId: "b", raceId: 3, starters: [9] },
    ], now);
    expect(starts.get("a")!.get(5)!.map((r) => r.id)).toEqual([1, 2]);
    expect(starts.get("a")!.get(11)!.map((r) => r.id)).toEqual([1]);
    expect(starts.get("a")!.has(24)).toBe(false);
    expect(starts.has("b")).toBe(false);
  });
});

describe("lineups", () => {
  const ctx = (over: Partial<LineupContext> = {}): LineupContext => ({
    settings: DEFAULT_SETTINGS.weekly_starts, eligible: new Set([1, 2, 3, 4, 5, 6, 7]), startsUsed: new Map(), ...over,
  });

  it("accepts a legal lineup and explains illegal ones", () => {
    expect(validateLineup({ starters: [1, 2, 3, 4, 5], garage: [6] }, ctx())).toBeNull();
    expect(validateLineup({ starters: [1, 2, 3, 4, 5, 6], garage: [] }, ctx())).toMatch(/start 5/);
    expect(validateLineup({ starters: [1], garage: [1] }, ctx())).toMatch(/once/);
    expect(validateLineup({ starters: [8], garage: [] }, ctx())).toMatch(/isn't available/);
    const noGarage = { ...DEFAULT_SETTINGS.weekly_starts, garage: { enabled: false, slots: 1 } };
    expect(validateLineup({ starters: [1], garage: [2] }, ctx({ settings: noGarage }))).toMatch(/doesn't use a garage/);
  });

  it("enforces the start cap for starters and garage drivers", () => {
    const startsUsed = new Map([[1, 10], [2, 9]]);
    expect(validateLineup({ starters: [1], garage: [] }, ctx({ startsUsed }))).toMatch(/no starts left/);
    expect(validateLineup({ starters: [], garage: [1] }, ctx({ startsUsed }))).toMatch(/no starts left/);
    expect(validateLineup({ starters: [2], garage: [] }, ctx({ startsUsed }))).toBeNull();
  });

  it("swaps a starter with a garage driver in place", () => {
    expect(swapGarage({ starters: [1, 2, 3], garage: [6] }, 2, 6)).toEqual({ starters: [1, 6, 3], garage: [2] });
    expect(() => swapGarage({ starters: [1], garage: [6] }, 9, 6)).toThrow();
    expect(() => swapGarage({ starters: [1], garage: [6] }, 1, 9)).toThrow();
  });

  it("fills a missed lineup from a drafted roster, keeping last week's choices", () => {
    const settings = DEFAULT_SETTINGS.season_draft;
    const c = ctx({ settings, eligible: new Set([1, 2, 3, 4, 5]) });
    expect(defaultLineup({ format: "season_draft", ctx: c, previous: null, owned: [3, 1, 2, 5, 4] })).toEqual({ starters: [3, 1, 2], garage: [5] });
    // 9 was dropped since last week, so the open spot is filled from the roster.
    expect(defaultLineup({ format: "season_draft", ctx: c, previous: { starters: [4, 9, 2], garage: [1] }, owned: [3, 1, 2, 5, 4] }))
      .toEqual({ starters: [4, 2, 3], garage: [1] });
  });

  it("never spends capped starts for someone unless the league carries lineups over", () => {
    const previous = { starters: [1, 2], garage: [3] };
    expect(defaultLineup({ format: "weekly_starts", ctx: ctx(), previous, owned: [] })).toBeNull();
    const settings = { ...DEFAULT_SETTINGS.weekly_starts, carryOver: true };
    expect(defaultLineup({ format: "weekly_starts", ctx: ctx({ settings, startsUsed: new Map([[1, 10]]) }), previous, owned: [] }))
      .toEqual({ starters: [2], garage: [3] });
  });
});
