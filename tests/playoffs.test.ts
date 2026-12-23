import { describe, expect, it } from "vitest";
import { playoffCuts, runPlayoffs, splitSeason } from "@/lib/game/playoffs";
import { DEFAULT_PLAYOFFS, DEFAULT_SETTINGS, type LeagueSettings } from "@/lib/game/settings";

const rules = { ...DEFAULT_PLAYOFFS, enabled: true };
const season = ["a", "b", "c", "d", "e", "f", "g", "h"];
type Status = "scheduled" | "live" | "final";

/** `scores[i]` is race i's points by team. Races past the end haven't been run. */
const play = (scores: Record<string, number>[], over: Partial<typeof rules> = {}, races = 10, status: (i: number) => Status = (i) => (i < scores.length ? "final" : "scheduled")) =>
  runPlayoffs({
    rules: { ...rules, ...over }, season, races: Array.from({ length: races }, (_, i) => ({ id: i, status: status(i) })), points: (id, team) => scores[id]?.[team] ?? 0,
  });
const flat = { a: 10, b: 10, c: 10, d: 10, e: 10, f: 10, g: 99, h: 99 };
const ids = (p: ReturnType<typeof play>, state = "alive") => p.teams.filter((t) => t.state === state).map((t) => t.teamId);

describe("playoff cuts", () => {
  it("drops one team every three races until three are left", () => {
    expect(playoffCuts(10, 6)).toEqual([{ after: 3, out: 1 }, { after: 6, out: 1 }, { after: 9, out: 1 }]);
  });
  it("still leaves three for the last race in shorter postseasons", () => {
    expect(playoffCuts(9, 6)).toEqual([{ after: 3, out: 1 }, { after: 6, out: 1 }, { after: 8, out: 1 }]);
    expect(playoffCuts(7, 6)).toEqual([{ after: 3, out: 2 }, { after: 6, out: 1 }]);
  });
  it("copes with other sizes", () => {
    expect(playoffCuts(10, 8)).toEqual([{ after: 3, out: 2 }, { after: 6, out: 2 }, { after: 9, out: 1 }]);
    expect(playoffCuts(10, 4)).toEqual([{ after: 3, out: 1 }]);
    expect(playoffCuts(10, 3)).toEqual([]);
    expect(playoffCuts(10, 0)).toEqual([]);
  });
});

describe("playoffs", () => {
  it("starts the top six with their bonus", () => {
    const p = play([]);
    expect(p.teams.map((t) => [t.teamId, t.points])).toEqual([["a", 50], ["b", 40], ["c", 30], ["d", 20], ["e", 10], ["f", 0]]);
    expect(p).toMatchObject({ next: { after: 3, out: 1 }, champion: null });
    expect([...p.atRisk]).toEqual(["f"]);
  });

  it("sends the lowest total home after races three, six and nine", () => {
    // F outscores E by enough to climb past them.
    const round = [{ ...flat, f: 14 }, { ...flat, f: 14 }, { ...flat, f: 14 }];
    expect(ids(play(round.slice(0, 2)), "out")).toEqual([]);
    const three = play(round);
    expect(three.teams.at(-1)).toMatchObject({ teamId: "e", state: "out", outAfter: 3, rank: 6, points: 40 });
    const nine = play([...round, ...Array(6).fill(flat)]);
    expect(ids(nine)).toEqual(["a", "b", "c"]);
    expect(nine.teams.map((t) => t.teamId)).toEqual(["a", "b", "c", "d", "f", "e"]);
    expect(nine).toMatchObject({ next: null, champion: null });
    // A team that's out stops scoring.
    expect(nine.teams.at(-1)!.points).toBe(40);
  });

  it("lets the higher seed through on a tie", () => {
    const p = play([{ ...flat, f: 20 }, flat, flat]);
    expect(p.teams.find((t) => t.teamId === "e")!.points).toBe(p.teams.find((t) => t.teamId === "f")!.points);
    expect(ids(p, "out")).toEqual(["f"]);
  });

  it("waits for a race to be final, with results, before anyone goes home", () => {
    const two = [flat, flat];
    expect(ids(play([...two, flat], {}, 10, (i) => (i < 2 ? "final" : i === 2 ? "live" : "scheduled")), "out")).toEqual([]);
    expect(ids(play(two, {}, 10, (i) => (i < 3 ? "final" : "scheduled")), "out")).toEqual([]);
  });

  const nine = Array(9).fill(flat);
  const last = { a: 5, b: 20, c: 32, d: 500 };
  it("crowns whoever does best in the last race", () => {
    const p = play([...nine, last], { championship: "race" });
    expect(p.champion).toBe("c");
    expect(p.teams.slice(0, 3)).toMatchObject([{ teamId: "c", state: "champion", final: 32 }, { teamId: "b", final: 20 }, { teamId: "a", final: 5 }]);
  });
  it("crowns the most playoff points, when that's the rule", () => {
    // A 50 + 95, B 40 + 110, C 30 + 122.
    expect(play([...nine, last], { championship: "points" }).champion).toBe("c");
    const p = play([...nine, { a: 5, b: 20, c: 22 }], { championship: "points" });
    expect(p).toMatchObject({ champion: "b" });
    expect(p.teams.slice(0, 3).map((t) => [t.teamId, t.points])).toEqual([["b", 150], ["a", 145], ["c", 142]]);
  });
  it("names nobody champion until the last race is over", () => {
    expect(play([...nine, last], {}, 10, (i) => (i < 9 ? "final" : "live")).champion).toBeNull();
    expect(play(nine).champion).toBeNull();
  });

  it("uses the commissioner's numbers, and works with fewer teams than spots", () => {
    expect(play([], { teams: 4, bonus: [9, 6.5] }).teams.map((t) => t.points)).toEqual([9, 6.5, 0, 0]);
    const p = runPlayoffs({ rules, season: ["a", "b"], races: [{ id: 0, status: "final" }], points: (_, t) => (t === "b" ? 7 : 3) });
    expect(p).toMatchObject({ champion: "b", cuts: [] });
  });
});

describe("splitting the season", () => {
  const races = [{ isPlayoff: false }, { isPlayoff: false }, { isPlayoff: true }];
  it("only sets playoff races aside when the league has playoffs", () => {
    expect(splitSeason(DEFAULT_SETTINGS.weekly_starts, races).playoffs).toEqual([]);
    expect(splitSeason({ ...DEFAULT_SETTINGS.weekly_starts, playoffs: rules }, races)).toEqual({ regular: races.slice(0, 2), playoffs: races.slice(2) });
  });
  it("plays on as normal without a regular season to seed from, or without the setting", () => {
    expect(splitSeason({ ...DEFAULT_SETTINGS.weekly_starts, playoffs: rules }, races.slice(2))).toEqual({ regular: races.slice(2), playoffs: [] });
    const old = { ...DEFAULT_SETTINGS.weekly_starts, playoffs: undefined } as unknown as LeagueSettings;
    expect(splitSeason(old, races).playoffs).toEqual([]);
  });
});
