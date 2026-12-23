import { describe, expect, it } from "vitest";
import type { Matchup } from "@/lib/game/matchups";
import { fiercest, leagueRecords, rivalries, rivalsOf, type RecordKey, type Season } from "@/lib/game/trophies";

type Input = Record<string, number | null>;
/** Teams are named after their manager and the year: ann runs "ann1", then "ann2". A null score is a missed lineup. */
const season = (n: number, races: Input[], extra: Partial<Season> & { pairs?: [string, string | null][][] } = {}): Season => {
  const { pairs, ...rest } = extra;
  const people = [...new Set(races.flatMap((r) => Object.keys(r)))];
  return {
    leagueId: `league${n}`, season: 2020 + n, headToHead: !!pairs, over: true, champions: [],
    managers: new Map(people.map((p) => [`${p}${n}`, p])),
    races: races.map((r, i) => ({
      id: n * 100 + i, week: i + 1, name: `Race ${i + 1}`,
      scores: Object.entries(r).map(([p, points]) => ({ teamId: `${p}${n}`, points: points ?? 0, starters: points === null ? [] : [{ driverId: 1, points }] })),
      matchups: (pairs?.[i] ?? []).map(([a, b]): Matchup => ({ a: `${a}${n}`, b: b && `${b}${n}`, aPoints: r[a] ?? 0, bPoints: b ? (r[b] ?? 0) : 25 })),
    })),
    ...rest,
  };
};
const find = (seasons: Season[], key: RecordKey) => leagueRecords(seasons).find((r) => r.key === key);

describe("league records", () => {
  const first = season(1, [{ ann: 50, ben: 40, cat: 10 }, { ann: 20, ben: 60, cat: 30 }], { champions: ["ben1"] });
  const second = season(2, [{ ann: 60, ben: 5, cat: 30 }, { ann: 45, ben: 40, cat: null }], { champions: ["ann2"] });

  it("shares totals between everyone level, by their latest team", () => {
    expect(find([first, second], "titles")).toMatchObject({ value: 1, teamIds: ["ben2", "ann2"] });
    expect(find([first, second], "wins")).toMatchObject({ value: 3, teamIds: ["ann2"] });
  });

  it("keeps the first to set a record when someone matches it", () => {
    expect(find([first, second], "high")).toMatchObject({ value: 60, teamIds: ["ben1"], race: { season: 2021, week: 2, leagueId: "league1" } });
    expect(find([first, second], "driver")).toMatchObject({ value: 60, teamIds: ["ben1"], driverId: 1 });
  });

  it("finds the best season and doesn't count a missed lineup as the lowest score", () => {
    expect(find([first, second], "season")).toMatchObject({ value: 105, teamIds: ["ann2"], season: 2022 });
    expect(find([first, second], "low")).toMatchObject({ value: 5, teamIds: ["ben2"] });
  });

  it("has no head-to-head records without matchups, and no records at all before the first race", () => {
    expect(leagueRecords([first, second]).map((r) => r.key)).toEqual(["titles", "high", "driver", "season", "wins", "low"]);
    expect(leagueRecords([season(1, [])])).toEqual([]);
  });

  it("follows streaks across seasons, and through races against the league average", () => {
    const a = season(1, [{ ann: 30, ben: 20 }, { ann: 10, ben: 20 }, { ann: 30, ben: 20 }], { pairs: [[["ann", "ben"]], [["ann", "ben"]], [["ann", "ben"]]] });
    const b = season(2, [{ ann: 28, ben: 27.5 }, { ann: 40, ben: 90 }], { pairs: [[["ann", null]], [["ben", "ann"]]] });
    expect(find([a, b], "streak")).toMatchObject({ value: 2, teamIds: ["ann2"], race: { season: 2022, week: 1 } });
    expect(find([a, b], "biggest")).toMatchObject({ value: 50, teamIds: ["ben2"], against: "ann2" });
    // The race against the average isn't a win over anyone.
    expect(find([a, b], "closest")).toMatchObject({ value: 10, teamIds: ["ann1"], against: "ben1" });
  });

  it("only compares the records of finished seasons that were long enough", () => {
    const races = Array.from({ length: 5 }, () => ({ ann: 30, ben: 20 }));
    const pairs = races.map(() => [["ann", "ben"]] as [string, string | null][]);
    expect(find([season(1, races, { pairs })], "best")).toMatchObject({ value: 1, teamIds: ["ann1"], record: { won: 5, lost: 0, tied: 0 }, season: 2021 });
    expect(find([season(1, races, { pairs, over: false })], "best")).toBeUndefined();
    expect(find([season(1, races.slice(1), { pairs })], "best")).toBeUndefined();
  });
});

describe("rivalries", () => {
  it("counts every race both teams entered when nobody is matched up", () => {
    const all = rivalries([season(1, [{ ann: 50, ben: 40, cat: 10 }, { ann: 20, ben: 60, cat: null }, { ann: 30, ben: 30, cat: 5 }])]);
    expect(rivalsOf(all, "ann").map((r) => [r.userIds[1], r.won, r.lost, r.tied])).toEqual([["ben", 1, 1, 1], ["cat", 2, 0, 0]]);
    expect(rivalsOf(all, "cat")[0]).toMatchObject({ userIds: ["cat", "ann"], won: 0, lost: 2, points: 15, against: 80, last: { week: 3, points: 5, against: 30 } });
    expect(rivalsOf(all, "dan")).toEqual([]);
  });

  it("only counts matchups in head-to-head seasons, and follows people from year to year", () => {
    const seasons = [
      season(1, [{ ann: 50, ben: 40, cat: 10 }], { pairs: [[["ben", "ann"], ["cat", null]]] }),
      season(2, [{ ann: 20, ben: 40, cat: 10 }], { pairs: [[["ann", "ben"], ["cat", null]]] }),
    ];
    const all = rivalries(seasons);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ userIds: ["ann", "ben"], won: 1, lost: 1, points: 70, against: 80, last: { season: 2022, leagueId: "league2" } });
  });

  it("picks the pair who trade wins the most, with whoever leads first", () => {
    const races = [{ ann: 1, ben: 2, cat: 3 }, { ann: 2, ben: 1, cat: 3 }, { ann: 1, ben: 2, cat: 4 }];
    expect(fiercest(rivalries([season(1, races)]))).toMatchObject({ userIds: ["ben", "ann"], won: 2, lost: 1 });
    expect(fiercest(rivalries([season(1, [{ ann: 1, ben: 2 }])]))).toBeNull();
  });
});
