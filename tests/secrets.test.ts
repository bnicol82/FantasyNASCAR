import { afterEach, describe, expect, it } from "vitest";
import { fullTimeAt, stintLocked } from "@/lib/game/full-time";
import { lineupLocked, type RaceClock } from "@/lib/game/race-window";
import { isSealed, openIds, sealIds } from "@/lib/lineup-seal";
import { initials, parseLogo } from "@/lib/team-logo";

const at = (hours: number) => new Date(Date.UTC(2026, 5, 1, hours));
const race = (hours: number, over: Partial<RaceClock> = {}): RaceClock => ({ status: "scheduled", scheduledAt: at(hours), currentLap: 0, currentStage: null, stageLaps: [], liveCheckedAt: null, ...over });

describe("sealed lineups", () => {
  const before = process.env.BETTER_AUTH_SECRET;
  afterEach(() => { process.env.BETTER_AUTH_SECRET = before ?? ""; });

  it("can only be opened with the same secret", () => {
    process.env.BETTER_AUTH_SECRET = "one";
    const sealed = sealIds([4030, 3989]);
    expect(isSealed(sealed)).toBe(true);
    expect(openIds(sealed)).toEqual([4030, 3989]);
    process.env.BETTER_AUTH_SECRET = "two";
    expect(openIds(sealed)).toBeNull();
  });
  it("gives nothing away: same picks look different, and every lineup is the same length", () => {
    process.env.BETTER_AUTH_SECRET = "one";
    expect(sealIds([4030])).not.toBe(sealIds([4030]));
    expect(sealIds([])).toHaveLength((sealIds([4030, 3989, 4001, 4065, 4153]) as string).length);
  });
  it("reads lineups stored before they were sealed", () => {
    expect(openIds([1, 2])).toEqual([1, 2]);
  });
});

describe("a postponed race", () => {
  it("stays locked if its lineups had already been shown", () => {
    expect(lineupLocked(race(20), at(18))).toBe(false);
    expect(lineupLocked(race(20, { lineupsSeen: true }), at(18))).toBe(true);
  });
});

describe("full-time drivers", () => {
  it("locks a pick once a race it applied to has started", () => {
    const pick = { addedAt: at(10) };
    expect(stintLocked(pick, [race(8), race(20)], at(12))).toBe(false);
    expect(stintLocked(pick, [race(8), race(20)], at(20))).toBe(true);
  });
  it("only frees the starts made while the driver was full-time", () => {
    const stints = [{ driverId: 7, addedAt: at(10), removedAt: at(15) }];
    expect([at(9), at(12), at(16)].map((t) => fullTimeAt(stints, 7, t))).toEqual([false, true, false]);
    expect(fullTimeAt(stints, 8, at(12))).toBe(false);
  });
});

describe("team logos", () => {
  it("falls back to initials", () => {
    expect(["Rubbin' Is Racin'", "Écurie", "24 Lives", "🏁🏁"].map(initials)).toEqual(["RI", "É", "2L", "?"]);
    expect(parseLogo(null)).toEqual({ kind: "initials" });
    expect(parseLogo("icon:nope:1")).toEqual({ kind: "initials" });
    expect(parseLogo("icon:flame:9")).toEqual({ kind: "icon", icon: "flame", color: 1 });
    expect(parseLogo("9f8e7d6c5b4a")).toEqual({ kind: "picture", version: "9f8e7d6c5b4a" });
  });
});
