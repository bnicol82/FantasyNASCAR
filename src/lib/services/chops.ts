import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { db, leagues, lineups, rosterDrivers, trades, waiverBids } from "@/lib/db";
import { chopOfficialAt, chopRaces } from "@/lib/game/chopped";
import { chopRules } from "@/lib/game/settings";
import { GameError, getTeams, type League } from "./leagues";
import { getPointsRaces } from "./races";
import { lockTeams } from "./rosters";
import { computeLeagueScores } from "./scores";

/** The league as it stands, with nothing remembered from earlier in the request. Null unless it's a chopped league. */
export async function getChopped(league: League) {
  if (!chopRules(league.settings)) return null;
  const now = await db.query.leagues.findFirst({ where: eq(leagues.id, league.id) });
  return now ? (await computeLeagueScores(now)).chopped : null;
}

/**
 * Writes down chops that have become official. The teams' drivers go back to free agency in season drafts, and any
 * lineups, bids and trades they had waiting are thrown out.
 */
export async function settleChops(league: League) {
  const rules = chopRules(league.settings);
  if (!rules) return;
  const now = new Date();
  const season = (await getPointsRaces(league.seriesId, league.season)).filter((r) => r.week! >= league.startWeek);
  const known = new Set(league.chops.map((c) => c.raceId));
  const gone = new Set(league.chops.flatMap((c) => c.teams));
  // Skip the maths when there's nothing new to settle.
  if ((await getTeams(league.id)).filter((t) => !gone.has(t.id)).length < 2) return;
  if (!chopRaces(season, rules).some((r) => r.status === "final" && !known.has(r.id) && chopOfficialAt(r, season) <= now)) return;

  const due = (await getChopped(league))?.due ?? [];
  if (!due.length) return;
  await db.transaction(async (tx) => {
    const [row] = await tx.select({ chops: leagues.chops }).from(leagues).where(eq(leagues.id, league.id)).for("update");
    const fresh = due.filter((c) => !row!.chops.some((x) => x.raceId === c.raceId));
    if (!fresh.length) return;
    // A trade being agreed right now finishes first, so nobody can hand their drivers over on the way out.
    await lockTeams(tx, league);
    await tx.update(leagues).set({ chops: [...row!.chops, ...fresh] }).where(eq(leagues.id, league.id));
    for (const chop of fresh) {
      await tx.delete(rosterDrivers).where(inArray(rosterDrivers.teamId, chop.teams));
      await tx.delete(waiverBids).where(and(inArray(waiverBids.teamId, chop.teams), isNull(waiverBids.outcome)));
      await tx.update(trades).set({ status: "void", updatedAt: now }).where(and(inArray(trades.status, ["open", "accepted"]), or(inArray(trades.fromTeamId, chop.teams), inArray(trades.toTeamId, chop.teams))));
      const later = season.slice(season.findIndex((r) => r.id === chop.raceId) + 1).map((r) => r.id);
      if (later.length) await tx.delete(lineups).where(and(inArray(lineups.teamId, chop.teams), inArray(lineups.raceId, later)));
    }
  });
}

/** Chopped teams are done for the season. */
export async function refuseChopped(league: League, teamId: string) {
  const team = (await getChopped(league))?.teams.find((t) => t.teamId === teamId);
  if (team?.state === "out") throw new GameError("Your team has been chopped, so its season is over.");
}
