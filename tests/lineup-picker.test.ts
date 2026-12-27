import { describe, expect, it } from "vitest";
import { compare, fillEmpty, filterPool, nextOpen, place, SORTS, targetSpot, trade, type PoolDriver, type Slots } from "@/lib/game/lineup-picker";

const driver = (id: number, over: Partial<PoolDriver> = {}): PoolDriver => ({
  id, last: `Driver${id}`, name: `Pat Driver${id}`, car: String(id), team: "Team A", points: 100 - id, avgFinish: id, odds: null,
  startsLeft: null, fullTime: false, entered: true, ...over,
});
const everywhere = () => true;
const startersOnly = (area: string) => area === "starters";
const empty = (starters: number, garage = 0): Slots => ({ starters: Array(starters).fill(null), garage: Array(garage).fill(null) });

describe("where the next driver goes", () => {
  it("fills starters in order, then the garage", () => {
    expect(nextOpen(empty(2, 1), everywhere)).toEqual({ area: "starters", index: 0 });
    expect(nextOpen({ starters: [1, null], garage: [null] }, everywhere)).toEqual({ area: "starters", index: 1 });
    expect(nextOpen({ starters: [1, 2], garage: [null] }, everywhere)).toEqual({ area: "garage", index: 0 });
    expect(nextOpen({ starters: [1, 2], garage: [3] }, everywhere)).toBeNull();
  });
  it("skips spots that are closed, like starters after qualifying", () => {
    expect(nextOpen(empty(2, 1), (a) => a === "garage")).toEqual({ area: "garage", index: 0 });
    expect(nextOpen({ starters: [null], garage: [4] }, (a) => a === "garage")).toBeNull();
  });
  it("goes to the spot the manager tapped, even a filled one", () => {
    const slots: Slots = { starters: [1, 2, null], garage: [] };
    expect(targetSpot(slots, null, everywhere)).toEqual({ area: "starters", index: 2 });
    expect(targetSpot(slots, { area: "starters", index: 0 }, everywhere)).toEqual({ area: "starters", index: 0 });
    // A full lineup still takes a replacement once a spot is tapped.
    expect(targetSpot({ starters: [1, 2], garage: [] }, null, everywhere)).toBeNull();
    expect(targetSpot({ starters: [1, 2], garage: [] }, { area: "starters", index: 1 }, everywhere)).toEqual({ area: "starters", index: 1 });
  });
  it("ignores a tapped spot that can't change", () => {
    expect(targetSpot({ starters: [1, null], garage: [null] }, { area: "starters", index: 0 }, (a) => a === "garage")).toEqual({ area: "garage", index: 0 });
    expect(targetSpot({ starters: [1], garage: [] }, { area: "garage", index: 0 }, everywhere)).toBeNull();
  });
});

describe("putting a driver in", () => {
  it("takes an empty spot", () => {
    expect(place(empty(2), { area: "starters", index: 1 }, 7)).toEqual({ starters: [null, 7], garage: [] });
  });
  it("sends the driver who was there back to the list", () => {
    expect(place({ starters: [1, 2], garage: [3] }, { area: "starters", index: 0 }, 9)).toEqual({ starters: [9, 2], garage: [3] });
  });
  it("moves a driver who was already in the lineup instead of listing them twice", () => {
    expect(place({ starters: [1, null], garage: [3] }, { area: "starters", index: 1 }, 3)).toEqual({ starters: [1, 3], garage: [null] });
  });
  it("leaves the lineup it was given alone", () => {
    const slots: Slots = { starters: [1, 2], garage: [] };
    place(slots, { area: "starters", index: 0 }, 5);
    expect(slots).toEqual({ starters: [1, 2], garage: [] });
  });
});

describe("trading with the garage", () => {
  it("swaps a starter with the garage driver", () => {
    expect(trade({ starters: [1, 2], garage: [3] }, { area: "starters", index: 1 })).toEqual({ starters: [1, 3], garage: [2] });
    expect(trade({ starters: [1, 2], garage: [3] }, { area: "garage", index: 0 })).toEqual({ starters: [3, 2], garage: [1] });
  });
  it("uses an empty spot on the other side when there is one", () => {
    expect(trade({ starters: [1, null], garage: [3] }, { area: "garage", index: 0 })).toEqual({ starters: [1, 3], garage: [null] });
  });
});

describe("filling empty spots", () => {
  const ranked = [driver(1), driver(2, { entered: false }), driver(3, { startsLeft: 0 }), driver(4), driver(5), driver(6)];
  it("uses the best drivers left, in the order shown, skipping ones who can't race", () => {
    expect(fillEmpty({ starters: [null, 5, null], garage: [null] }, ranked, everywhere)).toEqual({ starters: [1, 5, 4], garage: [6] });
  });
  it("keeps the drivers already picked and doesn't repeat them", () => {
    expect(fillEmpty({ starters: [4, null], garage: [] }, ranked, everywhere)).toEqual({ starters: [4, 1], garage: [] });
  });
  it("only fills spots that are open", () => {
    expect(fillEmpty(empty(1, 1), ranked, startersOnly)).toEqual({ starters: [1], garage: [null] });
  });
  it("leaves spots empty when it runs out of drivers", () => {
    expect(fillEmpty(empty(3), [driver(1), driver(2, { entered: false })], everywhere)).toEqual({ starters: [1, null, null], garage: [] });
  });
});

describe("searching and filtering the list", () => {
  const pool = [
    driver(5, { name: "Kyle Larson", last: "Larson", team: "Hendrick Motorsports" }),
    driver(24, { name: "William Byron", last: "Byron", team: "Hendrick Motorsports" }),
    driver(54, { name: "Ty Gibbs", last: "Gibbs", team: "Joe Gibbs Racing", entered: false }),
    driver(20, { name: "Christopher Bell", last: "Bell", team: "Joe Gibbs Racing", startsLeft: 0 }),
  ];
  const ids = (f: Partial<Parameters<typeof filterPool>[2]>, used: number[] = []) =>
    filterPool(pool, new Set(used), { query: "", inRace: false, hasStarts: false, ...f }).map((d) => d.id);

  it("leaves out drivers already in the lineup", () => {
    expect(ids({}, [5])).toEqual([24, 54, 20]);
  });
  it("matches names and teams, ignoring case", () => {
    expect(ids({ query: "larson" })).toEqual([5]);
    expect(ids({ query: "  GIBBS " })).toEqual([54, 20]);
  });
  it("matches a car number exactly, with or without #", () => {
    expect(ids({ query: "5" })).toEqual([5]);
    expect(ids({ query: "#24" })).toEqual([24]);
    expect(ids({ query: "2" })).toEqual([]);
  });
  it("can hide drivers who aren't racing or have no starts left", () => {
    expect(ids({ inRace: true })).toEqual([5, 24, 20]);
    expect(ids({ hasStarts: true })).toEqual([5, 24, 54]);
    expect(ids({ inRace: true, hasStarts: true })).toEqual([5, 24]);
  });
});

describe("sorting the list", () => {
  it("puts drivers with nothing to sort by last, whichever way it runs", () => {
    const list = [driver(1, { avgFinish: null }), driver(2, { avgFinish: 12 }), driver(3, { avgFinish: 4 })];
    expect([...list].sort(compare(SORTS.avg, true)).map((d) => d.id)).toEqual([3, 2, 1]);
    expect([...list].sort(compare(SORTS.avg, false)).map((d) => d.id)).toEqual([2, 3, 1]);
  });
  it("breaks ties by season points", () => {
    const list = [driver(1, { avgFinish: 5, points: 10 }), driver(2, { avgFinish: 5, points: 50 })];
    expect([...list].sort(compare(SORTS.avg, true)).map((d) => d.id)).toEqual([2, 1]);
  });
});
