import { and, eq } from "drizzle-orm";
import { db, raceOdds } from "@/lib/db";
import { parseOdds } from "@/lib/game/odds";
import { GameError, type League } from "./leagues";
import { getDriverPool, getPointsRaces } from "./races";

/** Race winner odds the commissioner has entered for a race, if any. */
export async function getOdds(leagueId: string, raceId: number) {
  const row = await db.query.raceOdds.findFirst({ where: and(eq(raceOdds.leagueId, leagueId), eq(raceOdds.raceId, raceId)) });
  return row ? { lines: new Map(Object.entries(row.lines).map(([id, odds]) => [Number(id), odds])), updatedAt: row.updatedAt } : null;
}

/** Replaces a race's odds with the ones found in pasted text. */
export async function saveOdds(league: League, raceId: number, text: string): Promise<number> {
  const race = (await getPointsRaces(league.seriesId, league.season)).find((r) => r.id === raceId);
  if (!race) throw new GameError("That race isn't part of this league.");
  const found = parseOdds(text, (await getDriverPool(league.seriesId, league.season)).drivers);
  if (!found.size) throw new GameError("No odds found. Paste a list with each driver's name and odds, like “Kyle Larson +450”.");
  const values = { lines: Object.fromEntries(found), updatedAt: new Date() };
  await db.insert(raceOdds).values({ leagueId: league.id, raceId, ...values }).onConflictDoUpdate({ target: [raceOdds.leagueId, raceOdds.raceId], set: values });
  return found.size;
}
