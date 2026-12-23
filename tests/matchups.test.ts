import { describe, expect, it } from "vitest";
import { compareRecords, outcome, pairTeams, scoreMatchups, sideOf, tally, withoutDeparted, type Matchup } from "@/lib/game/matchups";
import { DEFAULT_SETTINGS, isHeadToHead, settingsSchema, type LeagueSettings } from "@/lib/game/settings";
import { rankTeams } from "@/lib/services/scores";

const names = (n: number) => Array.from({ length: n }, (_, i) => `t${i + 1}`);

describe("head-to-head pairing", () => {
  it.each([2, 3, 4, 5, 6, 9, 12, 20])("gives each of %i teams one opponent a round and meets everyone before any rematch", (n) => {
    const teams = names(n);
    const rounds = n % 2 ? n : n - 1;
    const met = new Map<string, number>();
    for (let round = 0; round < rounds; round++) {
      const pairs = pairTeams(teams, round);
      expect(pairs.flat().filter(Boolean).sort()).toEqual([...teams].sort());
      expect(pairs.filter(([, b]) => b == null)).toHaveLength(n % 2);
      for (const pair of pairs) {
        const key = [...pair].sort().join("|");
        met.set(key, (met.get(key) ?? 0) + 1);
      }
    }
    // Every pair of teams once, and with an odd number everyone faces the average once too.
    expect(met.size).toBe((n * (n - 1)) / 2 + (n % 2 ? n : 0));
    expect([...met.values()].every((times) => times === 1)).toBe(true);
    expect(pairTeams(teams, rounds)).toEqual(pairTeams(teams, 0));
  });

  it("has nobody to pair in a league of one", () => {
    expect(pairTeams([], 0)).toEqual([]);
    expect(pairTeams(["a"], 3)).toEqual([]);
  });

  it("puts the league average in for a team that left", () => {
    expect(withoutDeparted([["a", "b"], ["c", "d"], ["e", null], ["f", "g"]], new Set(["a", "d", "e"]))).toEqual([["a", null], ["d", null], ["e", null]]);
  });
});

describe("head-to-head results", () => {
  const score = (points: Record<string, number>) => (id: string) => points[id] ?? 0;

  it("scores the odd team out against the average of the others, never itself", () => {
    const round = scoreMatchups([["a", null], ["b", "c"]], score({ a: 100, b: 50, c: 25.5 }));
    expect(round).toEqual([{ a: "a", b: null, aPoints: 100, bPoints: 37.75 }, { a: "b", b: "c", aPoints: 50, bPoints: 25.5 }]);
    expect(scoreMatchups([["a", null]], score({ a: 100 }))).toEqual([]);
    expect(sideOf(round[1]!, "c")).toEqual({ opponent: "b", points: 25.5, against: 50 });
    expect(sideOf(round[1]!, "a")).toBeNull();
    expect(outcome(sideOf(round[1]!, "c")!)).toBe("lost");
  });

  it("counts wins, losses and ties, treats a missing lineup as zero, and waits for results", () => {
    const pairs = [["a", "b"], ["c", "d"]] as [string, string][];
    const records = tally(["a", "b", "c", "d"], [
      scoreMatchups(pairs, score({ a: 10, b: 5, c: 7, d: 7 })),
      scoreMatchups(pairs, score({ a: 3 })),
      scoreMatchups(pairs, score({})),
    ]);
    expect(Object.fromEntries(records)).toEqual({
      a: { won: 2, lost: 0, tied: 0, against: 5 }, b: { won: 0, lost: 2, tied: 0, against: 13 },
      c: { won: 0, lost: 0, tied: 2, against: 7 }, d: { won: 0, lost: 0, tied: 2, against: 7 },
    });
  });

  it("ranks by record first and total points second", () => {
    const r = (won: number, lost: number, tied = 0) => ({ won, lost, tied, against: 0 });
    expect(compareRecords(r(3, 1), r(2, 2))).toBeLessThan(0);
    expect(compareRecords(r(2, 1, 1), r(2, 2))).toBeLessThan(0);
    // Someone who joined last week with one win isn't ahead of a team that's won ten.
    expect(compareRecords(r(10, 1), r(1, 0))).toBeLessThan(0);

    const races = [{ id: 1, status: "final" as const }, { id: 2, status: "final" as const }];
    const week = (points: Record<string, number>) => new Map(Object.entries(points).map(([id, p]) => [id, { points: p }]));
    const byRace = new Map([[1, week({ a: 90, b: 10, c: 20, d: 95 })], [2, week({ a: 5, b: 10, c: 30, d: 95 })]]);
    const rounds: Matchup[][] = [
      scoreMatchups([["a", "d"], ["b", "c"]], (id) => byRace.get(1)!.get(id)!.points),
      scoreMatchups([["a", "b"], ["c", "d"]], (id) => byRace.get(2)!.get(id)!.points),
    ];
    const teams = ["a", "b", "c", "d"];
    // d 2-0; b and c 1-1 with c ahead on points; a 0-2 despite the second-most points.
    expect(rankTeams(teams, races, byRace, tally(teams, rounds)).map((s) => [s.teamId, s.rank])).toEqual([["d", 1], ["c", 2], ["b", 3], ["a", 4]]);
    expect(rankTeams(teams, races, byRace).map((s) => s.teamId)).toEqual(["d", "a", "c", "b"]);
  });
});

it("keeps leagues made before the choice existed on total points", () => {
  const { standings, ...old } = DEFAULT_SETTINGS.weekly_starts;
  expect(standings).toBe("points");
  expect(isHeadToHead(old as LeagueSettings)).toBe(false);
  expect(settingsSchema.parse(old).standings).toBe("points");
  expect(() => settingsSchema.parse({ ...old, standings: "playoffs" })).toThrow();
});
