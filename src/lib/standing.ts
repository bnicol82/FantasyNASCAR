import type { StandingRow } from "@/lib/services/scores";
import { ordinal, plural, points, record } from "./format";
import type { Chopped } from "./game/chopped";
import type { ChopRules } from "./game/settings";

type Row = Pick<StandingRow, "rank" | "record" | "playoff" | "chop">;

/** Where a team stands, short enough to go under its name. */
export function standingNote(s: Row): string {
  if (s.chop) {
    if (s.chop.state === "champion") return "League champion";
    if (s.chop.state === "out") return `${s.chop.official ? "Chopped" : "Lowest score"} after race ${s.chop.outAfter}`;
    return s.chop.atRisk ? "On the chopping block" : `${ordinal(s.rank)} of ${s.chop.left} left`;
  }
  if (s.playoff === "missed") return "Missed the playoffs";
  if (s.playoff) return s.playoff.state === "champion" ? "League champion" : s.playoff.state === "out" ? "Out of the playoffs" : `${ordinal(s.rank)} in the playoffs`;
  if (!s.record) return `${ordinal(s.rank)} overall`;
  return s.record.won + s.record.lost + s.record.tied > 0 ? `${record(s.record)}, ${ordinal(s.rank)}` : "No results yet";
}

/** The longer version for the top of a league's pages, or null before anything has counted. */
export function standingLine(s: Row & { points: number }): string | null {
  if (s.chop) {
    if (s.chop.state === "champion") return "league champion";
    if (s.chop.state === "out") return s.chop.official ? `chopped after race ${s.chop.outAfter}` : `lowest score after race ${s.chop.outAfter}`;
    return s.points ? (s.chop.atRisk ? "on the chopping block" : `${ordinal(s.rank)} of ${s.chop.left} left`) : null;
  }
  if (s.playoff === "missed") return `${ordinal(s.rank)}, missed the playoffs`;
  if (s.playoff) {
    if (s.playoff.state === "champion") return "league champion";
    if (s.playoff.state === "out") return `${ordinal(s.rank)}, out of the playoffs`;
    return `${ordinal(s.rank)} in the playoffs with ${points(s.playoff.points)} points`;
  }
  if (!s.points) return null;
  return `${ordinal(s.rank)} ${s.record ? `at ${record(s.record)}, ` : "with "}${points(s.points)} points`;
}

const list = (names: string[]) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** What happens next in a chopped league, in one or two sentences. */
export function chopOutlook(c: Chopped, rules: ChopRules, races: { id: number; name: string }[], nameOf: (id: string) => string): string {
  if (c.champion) return c.teams.some((t) => t.state !== "champion" && t.state !== "out") ? `${nameOf(c.champion)} won the league, with the most points of the teams left.` : `${nameOf(c.champion)} won the league as the last team standing.`;
  const left = c.teams.filter((t) => t.state !== "out");
  if (left.length === 1 && c.teams.length > 1) return `${nameOf(left[0]!.teamId)} is the last team standing.`;
  if (!c.next) return left.length > 1 ? `${plural(left.length, "team")} left. There are no more chops, so the most points this season wins.` : "Waiting for more teams to join.";
  const race = races.find((r) => r.id === c.next!.raceId)!.name;
  const who = c.next.out === 1 ? `the ${rules.every === 1 ? "lowest score" : "team with the fewest points this round"} goes` : `the ${c.next.out} ${rules.every === 1 ? "lowest scores" : "teams with the fewest points this round"} go`;
  return `${plural(left.length, "team")} left. After ${race}, ${who} home.`;
}

/** The same for one race on the scoreboard: who it sent home, or what's at stake. */
export function chopNote(c: Chopped, rules: ChopRules, race: { id: number; week: number | null }, races: { id: number; name: string }[], nameOf: (id: string) => string): string | null {
  const gone = c.teams.filter((t) => t.state === "out" && t.outAfter === race.week);
  if (gone.length) return `${list(gone.map((t) => nameOf(t.teamId)))} ${gone.length === 1 ? "was" : "were"} chopped after this race${rules.every > 1 ? ", with the fewest points since the last chop" : ""}.${gone[0]!.official ? "" : " It becomes official a day after the race, once NASCAR has checked the results."}`;
  if (!c.next || races.findIndex((r) => r.id === race.id) > races.findIndex((r) => r.id === c.next!.raceId)) return null;
  // Only the round being played now has anything at stake.
  return races.slice(races.findIndex((r) => r.id === race.id)).slice(0, rules.every).some((r) => r.id === c.next!.raceId) ? chopOutlook(c, rules, races, nameOf) : null;
}
