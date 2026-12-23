import { describe, expect, it } from "vitest";
import { formatOdds, oddsChance, parseOdds } from "@/lib/game/odds";

const names = ["Kyle Larson", "Denny Hamlin", "Kyle Busch", "Austin Dillon", "Ty Dillon", "Ricky Stenhouse Jr.", "AJ Allmendinger", "Daniel Suárez", "John H. Nemechek", "Shane van Gisbergen", "Christopher Bell"];
const field = names.map((name, id) => ({ id, name }));
const read = (text: string) => Object.fromEntries([...parseOdds(text, field)].map(([id, odds]) => [names[id], odds]));

describe("reading pasted odds", () => {
  it("reads a sportsbook list, with odds beside or below the name", () => {
    expect(read("Race Winner\nKyle Larson\n+450\nDenny Hamlin\n+500\nTy Dillon\n+50,000")).toEqual({ "Kyle Larson": 450, "Denny Hamlin": 500, "Ty Dillon": 50000 });
    expect(read("1. Kyle Larson\t−110\n2. Austin Dillon (No. 3, Richard Childress Racing) +8000\n3. Ty Dillon")).toEqual({ "Kyle Larson": -110, "Austin Dillon": 8000 });
  });

  it("reads the way articles write them", () => {
    expect(read("Kyle Larson: +450 (bet $10 to win $55 total)\nDenny Hamlin: 5-1\nChristopher Bell, 9/2; Kyle Busch 25 to 1; Shane van Gisbergen EVEN")).toEqual({
      "Kyle Larson": 450, "Denny Hamlin": 500, "Christopher Bell": 450, "Kyle Busch": 2500, "Shane van Gisbergen": 100,
    });
  });

  it("trusts an article's list over its sentences", () => {
    expect(read("Look out for Kyle Larson (-450) and Denny Hamlin (+500).\n\nKyle Larson +450\nAustin Dillon +8000")).toEqual({ "Kyle Larson": 450, "Denny Hamlin": 500, "Austin Dillon": 8000 });
  });

  it("matches the names books use for the same driver", () => {
    expect(read("Ricky Stenhouse +10000\nA.J. Allmendinger +4000\nDaniel Suarez +6000\nJohn Hunter Nemechek +9000\nK. Larson +400\nHamlin +450")).toEqual({
      "Ricky Stenhouse Jr.": 10000, "AJ Allmendinger": 4000, "Daniel Suárez": 6000, "John H. Nemechek": 9000, "Kyle Larson": 400, "Denny Hamlin": 450,
    });
  });

  it("leaves a driver out rather than guess", () => {
    // Two Dillons, a different Busch, no odds, and a number that isn't odds.
    expect(read("Dillon +8000\nKurt Busch +3000\nKyle Larson won 10 races in 2021\nDenny Hamlin")).toEqual({});
    expect(read("")).toEqual({});
  });

  it("ranks favorites first and prints odds the usual way", () => {
    expect([2500, -110, 450, 100].sort((a, b) => oddsChance(b) - oddsChance(a))).toEqual([-110, 100, 450, 2500]);
    expect([formatOdds(450), formatOdds(-110)]).toEqual(["+450", "−110"]);
  });
});
