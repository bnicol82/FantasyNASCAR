import type { StandingRow } from "@/lib/services/scores";
import { ordinal, points, record } from "./format";

type Row = Pick<StandingRow, "rank" | "record" | "playoff">;

/** Where a team stands, short enough to go under its name. */
export function standingNote(s: Row): string {
  if (s.playoff === "missed") return "Missed the playoffs";
  if (s.playoff) return s.playoff.state === "champion" ? "League champion" : s.playoff.state === "out" ? "Out of the playoffs" : `${ordinal(s.rank)} in the playoffs`;
  if (!s.record) return `${ordinal(s.rank)} overall`;
  return s.record.won + s.record.lost + s.record.tied > 0 ? `${record(s.record)}, ${ordinal(s.rank)}` : "No results yet";
}

/** The longer version for the top of a league's pages, or null before anything has counted. */
export function standingLine(s: Row & { points: number }): string | null {
  if (s.playoff === "missed") return `${ordinal(s.rank)}, missed the playoffs`;
  if (s.playoff) {
    if (s.playoff.state === "champion") return "league champion";
    if (s.playoff.state === "out") return `${ordinal(s.rank)}, out of the playoffs`;
    return `${ordinal(s.rank)} in the playoffs with ${points(s.playoff.points)} points`;
  }
  if (!s.points) return null;
  return `${ordinal(s.rank)} ${s.record ? `at ${record(s.record)}, ` : "with "}${points(s.points)} points`;
}
