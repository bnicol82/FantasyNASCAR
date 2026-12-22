import { describe, expect, it } from "vitest";
import { fieldAwards, scoreDriver, SCORING_PRESETS, scoringSchema, type DriverRaceStats } from "@/lib/game/scoring";

const base: DriverRaceStats = {
  finish: null, start: null, lapsCompleted: 0, lapsLed: 0, stages: {}, pole: false,
  dnf: false, disqualified: false, mostLapsLed: false, fastestLap: false,
};
const { nascar, stats } = SCORING_PRESETS;

describe("NASCAR points", () => {
  it.each([[1, 55], [2, 35], [3, 34], [10, 27], [35, 2], [36, 1], [40, 1]])("finish %i is worth %i", (finish, points) => {
    expect(scoreDriver({ ...base, finish }, nascar).total).toBe(points);
  });

  it("adds stage points and the fastest lap point", () => {
    const s = scoreDriver({ ...base, finish: 1, stages: { "1": 1, "2": 4 }, fastestLap: true }, nascar);
    expect(s.total).toBe(55 + 10 + 7 + 1);
    expect(s.lines.map((l) => l.key)).toEqual(["finish", "stage1", "stage2", "fastestLap"]);
  });

  it("gives nothing for a stage finish outside the top 10", () => {
    expect(scoreDriver({ ...base, finish: 20, stages: { "1": 11 } }, nascar).total).toBe(17);
  });
});

describe("custom points", () => {
  it("scores 0.001 per lap and 0.01 per lap led without float dust", () => {
    const s = scoreDriver({ ...base, finish: 12, lapsCompleted: 267, lapsLed: 83 }, stats);
    expect(s.total).toBe(30.097);
  });

  it("stacks win, top 3, top 5 and top 10 bonuses", () => {
    expect(scoreDriver({ ...base, finish: 1 }, stats).total).toBe(40 + 5 + 3 + 2 + 1);
    expect(scoreDriver({ ...base, finish: 4 }, stats).total).toBe(37 + 2 + 1);
  });

  it("can award only the best bonus", () => {
    const rules = { ...stats, stackBonuses: false };
    expect(scoreDriver({ ...base, finish: 1 }, rules).total).toBe(45);
    expect(scoreDriver({ ...base, finish: 3 }, rules).total).toBe(41);
  });

  it("handles position difference both ways and DNF penalties", () => {
    const rules = { ...stats, finish: [], top10Bonus: 0, perPositionGained: 0.5, dnfPenalty: -3 };
    expect(scoreDriver({ ...base, start: 30, finish: 12 }, rules).total).toBe(9);
    expect(scoreDriver({ ...base, start: 5, finish: 35, dnf: true }, rules).total).toBe(-18);
  });

  it("keeps only the finish for a disqualified driver", () => {
    const s = scoreDriver(
      { ...base, finish: 37, lapsLed: 100, lapsCompleted: 267, stages: { "1": 1 }, fastestLap: true, disqualified: true },
      stats,
    );
    expect(s.lines.map((l) => l.key)).toEqual(["finish"]);
  });

  it("presets satisfy the schema", () => {
    for (const p of Object.values(SCORING_PRESETS)) expect(scoringSchema.parse(p)).toEqual(p);
  });
});

describe("field awards", () => {
  const car = (driverId: number, finish: number, lapsLed: number, bestLapTime: number | null) => ({ driverId, finish, lapsLed, bestLapTime });
  it("finds most laps led and fastest lap, breaking ties by finish and ignoring missing times", () => {
    expect(fieldAwards([car(1, 5, 80, 30.2), car(2, 2, 80, null), car(3, 1, 10, 0), car(4, 9, 0, 29.9)])).toEqual({
      mostLapsLed: 2, fastestLap: 4,
    });
  });
  it("returns nulls for a race that hasn't started", () => {
    expect(fieldAwards([car(1, 1, 0, null)])).toEqual({ mostLapsLed: null, fastestLap: null });
  });
});
