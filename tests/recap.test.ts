import { describe, expect, it } from "vitest";
import type { Matchup } from "@/lib/game/matchups";
import { buildRecap, recapDueAt, type RecapTeam } from "@/lib/game/recap";

let car = 1;
const team = (teamId: string, starters: number[], garage: number[] = [], bench: number[] = []): RecapTeam => ({
  teamId, points: Math.round(starters.reduce((a, b) => a + b, 0) * 100) / 100,
  starters: starters.map((points) => ({ driverId: car++, points })),
  spare: [...garage.map((points) => ({ driverId: car++, points, from: "garage" as const })), ...bench.map((points) => ({ driverId: car++, points, from: "bench" as const }))],
});
const facing = (a: RecapTeam, b: RecapTeam): Matchup => ({ a: a.teamId, b: b.teamId, aPoints: a.points, bPoints: b.points });
const recap = (teams: RecapTeam[], matchups: Matchup[] = [], before: [string, number][] = [], after: [string, number][] = []) => buildRecap({ teams, matchups, before: new Map(before), after: new Map(after) });

describe("weekly recap", () => {
  it("names the top score, and everyone who shares it", () => {
    const r = recap([team("a", [30]), team("b", [50]), team("c", [50]), team("d", [10])]);
    expect(r.top).toEqual({ teamIds: ["b", "c"], points: 50 });
    expect(r.scores.map((s) => [s.teamId, s.rank])).toEqual([["b", 1], ["c", 1], ["a", 3], ["d", 4]]);
  });

  it("finds the swap that would have helped most, and whether it cost the win", () => {
    const a = team("a", [40, 5], [12], [33]);
    const b = team("b", [30, 20], [45]);
    const c = team("c", [60, 50], [2]);
    const r = recap([a, b, c], [facing(a, b)]);
    // a: 33 for 5 is 28 points. b: 45 for 20 is 25.
    expect(r.bench).toMatchObject({ teamId: "a", from: "bench", lost: 28, cost: true, sat: { points: 33 }, started: { points: 5 } });
    expect(r.dud).toBeNull();
  });

  it("doesn't blame a swap for a win the team already had, or one it couldn't have saved", () => {
    const [a, b] = [team("a", [40, 5], [30]), team("b", [10])];
    expect(recap([a, b], [facing(a, b)]).bench?.cost).toBe(false);
    const [c, d] = [team("c", [5], [6]), team("d", [100])];
    expect(recap([c, d], [facing(c, d)]).bench).toMatchObject({ lost: 1, cost: false });
  });

  it("has no worst bench decision when everyone chose well, and names the worst pick where nobody has a bench", () => {
    expect(recap([team("a", [40], [30]), team("b", [20], [20])])).toMatchObject({ bench: null, dud: null });
    expect(recap([team("a", [40, 3]), team("b", [20])])).toMatchObject({ bench: null, dud: { teamId: "a", points: 3 } });
  });

  it("takes the closest finish from matchups, winner first", () => {
    const [a, b, c, d] = [team("a", [40]), team("b", [41.5]), team("c", [90]), team("d", [20])];
    const r = recap([a, b, c, d], [facing(a, b), facing(c, d)]);
    expect(r.close).toEqual({ teamIds: ["b", "a"], points: [41.5, 40], margin: 1.5, matchup: true });
    expect(r.blowout).toEqual({ teamIds: ["c", "d"], points: [90, 20], margin: 70 });
  });

  it("uses neighbors in the scores when nobody is matched up, leaving out teams with nothing", () => {
    const r = recap([team("a", [40]), team("b", [32]), team("c", [30]), team("d", []), team("e", [])]);
    expect(r.close).toEqual({ teamIds: ["b", "c"], points: [32, 30], margin: 2, matchup: false });
    expect(r.blowout).toBeNull();
  });

  it("doesn't call a race against the league average the closest finish", () => {
    const [a, b, c] = [team("a", [40]), team("b", [30]), team("c", [36])];
    const r = recap([a, b, c], [facing(a, b), { a: "c", b: null, aPoints: 36, bPoints: 35.33 }]);
    expect(r.close).toMatchObject({ teamIds: ["a", "b"], margin: 10 });
  });

  it("finds the best driver anyone started and the biggest climb", () => {
    const shared = { driverId: 900, points: 66 };
    const teams = [{ ...team("a", [10]), starters: [shared] }, { ...team("b", [10]), starters: [shared] }, team("c", [50])];
    const r = recap(teams, [], [["a", 3], ["b", 1], ["c", 2]], [["a", 1], ["b", 2], ["c", 3]]);
    expect(r.star).toEqual({ driverId: 900, points: 66, teamIds: ["a", "b"] });
    expect(r.climber).toEqual({ teamId: "a", from: 3, to: 1 });
    expect(recap(teams, [], [], [["a", 1]]).climber).toBeNull();
  });

  it("copes with a race nobody entered", () => {
    expect(recap([team("a", []), team("b", [])])).toMatchObject({ top: null, bench: null, close: null, star: null, climber: null });
    expect(recap([])).toMatchObject({ scores: [], top: null });
  });

  it("is due at nine the next morning in New York, all year", () => {
    expect(recapDueAt({ scheduledAt: new Date("2026-02-15T19:30:00Z") }).toISOString()).toBe("2026-02-16T14:00:00.000Z");
    // A night race that ends after midnight UTC is still the same day there.
    expect(recapDueAt({ scheduledAt: new Date("2026-07-05T00:00:00Z") }).toISOString()).toBe("2026-07-05T13:00:00.000Z");
    // The clocks go forward overnight.
    expect(recapDueAt({ scheduledAt: new Date("2026-03-07T20:00:00Z") }).toISOString()).toBe("2026-03-08T13:00:00.000Z");
  });
});
