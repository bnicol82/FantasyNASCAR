import { and, eq } from "drizzle-orm";
import { db, lineups } from "@/lib/db";
import type { League } from "./leagues";
import { getEntries, type Race } from "./races";
import type { StandingRow } from "./scores";
import { plural } from "@/lib/format";
import { driverNames } from "./rosters";

/** Whether a race still means something to a team, or it has been knocked out. */
export const stillPlaying = (s: Pick<StandingRow, "chop" | "playoff"> | undefined, race: Pick<Race, "isPlayoff">) =>
  s?.chop?.state !== "out" && s?.chop?.state !== "champion" && !(race.isPlayoff && s?.playoff && (s.playoff === "missed" || s.playoff.state === "out"));

/** What's wrong with a team's own lineup for a race that hasn't locked, or null when it's ready. */
export async function lineupProblem(league: League, teamId: string, race: Race): Promise<string | null> {
  const lineup = await db.query.lineups.findFirst({ where: and(eq(lineups.teamId, teamId), eq(lineups.raceId, race.id)) });
  const open = league.settings.starters - (lineup?.starters.length ?? 0);
  if (!lineup) return `Set your lineup for ${race.name}`;
  if (open > 0) return `${plural(open, "starter spot")} empty for ${race.name}`;
  const field = new Set((await getEntries(race.id)).map((e) => e.entry.driverId));
  const absent = field.size ? lineup.starters.filter((d) => !field.has(d)) : [];
  if (!absent.length) return null;
  const nameOf = await driverNames(absent);
  return `${absent.map(nameOf).join(" and ")} ${absent.length === 1 ? "isn't" : "aren't"} entered in ${race.name}`;
}
