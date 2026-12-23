import { describe, expect, it } from "vitest";
import { racesToWin, runChops, type Chop } from "@/lib/game/chopped";
import { chopRules, DEFAULT_SETTINGS, fitSettings, playoffRules, settingsSchema, type LeagueSettings } from "@/lib/game/settings";

const start = Date.UTC(2026, 1, 1);
const DAY = 86_400_000;
const at = (days: number) => new Date(start + days * DAY);
/** Races a week apart. `done` have finished, then maybe one live. */
const season = (n: number, done: number, live = false) =>
  Array.from({ length: n }, (_, i) => ({ id: 100 + i, week: i + 1, scheduledAt: at(i * 7), status: i < done ? ("final" as const) : live && i === done ? ("live" as const) : ("scheduled" as const) }));
const play = (scores: Record<string, number[]>, races: ReturnType<typeof season>, over: { every?: number; out?: number; settled?: Chop[]; now?: Date } = {}) =>
  runChops({
    rules: { every: over.every ?? 1, out: over.out ?? 1 }, teamIds: Object.keys(scores), races, settled: over.settled ?? [], now: over.now ?? at(1000),
    points: (raceId, id) => scores[id]![raceId - 100] ?? 0,
  });
const states = (r: ReturnType<typeof play>) => r.teams.map((t) => `${t.teamId}:${t.state}${t.outAfter ? `@${t.outAfter}` : ""}`);

describe("chopped leagues", () => {
  const scores = { a: [50, 40, 30], b: [40, 10, 99], c: [30, 50, 20], d: [10, 99, 99] };

  it("send the lowest score home after every race, until one team is left", () => {
    expect(states(play(scores, season(10, 0)))).toEqual(["a:alive", "b:alive", "c:alive", "d:alive"]);
    // D's 99s come too late to count.
    const one = play(scores, season(10, 1));
    expect(states(one)).toEqual(["a:alive", "b:alive", "c:alive", "d:out@1"]);
    expect(one).toMatchObject({ next: { raceId: 101, out: 1 }, scoring: false, champion: null, due: [{ raceId: 100, teams: ["d"] }] });
    expect(states(play(scores, season(10, 2)))).toEqual(["a:alive", "c:alive", "b:out@2", "d:out@1"]);
    const over = play(scores, season(10, 3));
    expect(states(over)).toEqual(["a:champion", "c:out@3", "b:out@2", "d:out@1"]);
    expect(over).toMatchObject({ champion: "a", next: null });
    expect(over.teams.map((t) => t.total)).toEqual([120, 100, 50, 10]);
    // Nothing after the title counts.
    expect(states(play({ ...scores, a: [50, 40, 30, 0] }, season(10, 5)))[0]).toBe("a:champion");
  });

  it("show who's on the block while a race runs", () => {
    const live = play(scores, season(10, 1, true));
    expect(live.scoring).toBe(true);
    expect(live.teams.map((t) => [t.teamId, t.round, t.atRisk])).toEqual([["c", 50, false], ["a", 40, false], ["b", 10, true], ["d", 10, false]]);
    expect(live.teams.find((t) => t.teamId === "d")).toMatchObject({ state: "out", left: 3 });
  });

  it("add scores up between chops", () => {
    const slow = play(scores, season(10, 1), { every: 2 });
    expect(slow).toMatchObject({ next: { raceId: 101, out: 1 }, scoring: true });
    expect(slow.teams.at(-1)).toMatchObject({ teamId: "d", state: "alive", atRisk: true });
    // Over two races D's 109 is best and B's 50 is worst. Then everyone starts again from zero.
    const cut = play(scores, season(10, 3), { every: 2 });
    expect(states(cut)).toEqual(["d:alive", "a:alive", "c:alive", "b:out@2"]);
    expect(cut.teams.map((t) => t.round)).toEqual([99, 30, 20, 50]);
  });

  it("can chop several at once, but always leave one", () => {
    expect(states(play(scores, season(10, 1), { out: 2 }))).toEqual(["a:alive", "b:alive", "c:out@1", "d:out@1"]);
    expect(states(play(scores, season(10, 1), { out: 9 }))).toEqual(["a:champion", "b:out@1", "c:out@1", "d:out@1"]);
  });

  it("break ties by season points, then by who joined first", () => {
    expect(states(play({ a: [50, 10], b: [20, 10], c: [10, 90] }, season(9, 2)))).toEqual(["a:champion", "b:out@2", "c:out@1"]);
    expect(states(play({ a: [5], b: [5] }, season(9, 1)))).toEqual(["a:champion", "b:out@1"]);
  });

  it("wait a day for NASCAR to check the results, or until the next race", () => {
    const early = play(scores, season(10, 1), { now: at(0.5) });
    expect(early.teams.at(-1)).toMatchObject({ teamId: "d", state: "out", official: false });
    expect(early).toMatchObject({ due: [], pendingUntil: at(1), champion: null });
    expect(play(scores, season(10, 1), { now: at(1) })).toMatchObject({ due: [{ raceId: 100 }], pendingUntil: null });
    // Nobody is crowned on unofficial results either.
    const final = play(scores, season(10, 3), { now: at(14.5) });
    expect(final).toMatchObject({ champion: null, next: null });
    expect(states(final)[0]).toBe("a:alive");
    const tight = season(3, 1);
    tight[1]!.scheduledAt = at(0.6);
    expect(play(scores, tight, { now: at(0.55) }).pendingUntil).toEqual(at(0.6));
  });

  it("stand by a chop once it's official", () => {
    // A late penalty takes C from 30 to 5, but D is already gone.
    const penalised = { ...scores, c: [5, 50, 20] };
    expect(states(play(penalised, season(10, 1)))).toContain("c:out@1");
    const kept = play(penalised, season(10, 1), { settled: [{ raceId: 100, teams: ["d"] }] });
    expect(states(kept)).toEqual(["a:alive", "b:alive", "c:alive", "d:out@1"]);
    expect(kept.due).toEqual([]);
  });

  it("carry on when a team leaves, before or after being chopped", () => {
    const { a, b, c } = scores;
    const settled = [{ raceId: 100, teams: ["d"] }];
    expect(states(play({ a, b, c }, season(10, 1), { settled }))).toEqual(["a:alive", "b:alive", "c:alive"]);
    expect(play({ a }, season(10, 1), { settled })).toMatchObject({ champion: "a" });
    // One person waiting for friends to join hasn't won anything.
    expect(play({ a }, season(10, 0))).toMatchObject({ champion: null, next: null });
  });

  it("don't chop on a race without results", () => {
    expect(states(play({ a: [], b: [], c: [] }, season(10, 1)))).toEqual(["a:alive", "b:alive", "c:alive"]);
    expect(states(play({ a: [0, 9], b: [0, 5], c: [0, 7] }, season(10, 2)))).toEqual(["a:alive", "c:alive", "b:out@2"]);
  });

  it("go to the highest total if the season ends first", () => {
    const end = play(scores, season(3, 3), { every: 2 });
    // C has the better last race and D the better total.
    expect(end).toMatchObject({ champion: "d", next: null, scoring: false });
    expect(end.teams.map((t) => t.total)).toEqual([208, 120, 100, 50]);
    expect(play(scores, season(3, 2, true), { every: 2 })).toMatchObject({ champion: null, next: null, scoring: true });
    expect(play(scores, season(3, 2, true), { every: 2 }).teams.some((t) => t.atRisk)).toBe(false);
  });

  it("know how long they take", () => {
    expect([racesToWin(10, { every: 1, out: 1 }), racesToWin(10, { every: 4, out: 1 }), racesToWin(10, { every: 2, out: 4 })]).toEqual([9, 36, 6]);
  });
});

describe("mode settings", () => {
  const chopped: LeagueSettings = { ...DEFAULT_SETTINGS.weekly_starts, standings: "chopped", playoffs: { ...DEFAULT_SETTINGS.weekly_starts.playoffs, enabled: true } };
  it("are off for older leagues, and chopped leagues never have playoffs", () => {
    const old: Partial<LeagueSettings> = { ...DEFAULT_SETTINGS.weekly_starts };
    delete old.chopped;
    expect(settingsSchema.parse(old).chopped).toEqual({ every: 1, out: 1 });
    expect(chopRules(old as LeagueSettings)).toBeNull();
    expect(chopRules({ ...chopped, chopped: undefined } as unknown as LeagueSettings)).toEqual({ every: 1, out: 1 });
    expect(playoffRules(chopped)).toBeNull();
  });
  it("keep 36 for 36 to one driver, once", () => {
    const bent: LeagueSettings = { ...chopped, starters: 5, startCap: { enabled: false, max: 9, resetForPlayoffs: true, fullTime: 3 }, lineupLock: { at: "qualifying", changes: 1, from: "any", garageOpen: false } };
    expect(fitSettings("one_and_done", bent)).toEqual({ ...DEFAULT_SETTINGS.one_and_done, lineupLock: bent.lineupLock });
    expect(fitSettings("weekly_starts", bent)).toBe(bent);
  });
});
