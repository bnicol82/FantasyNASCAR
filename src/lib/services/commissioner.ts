import { and, eq, inArray, ne } from "drizzle-orm";
import { db, lineups, openDriverIds, scoreAdjustments, teams } from "@/lib/db";
import { signed } from "@/lib/format";
import { validateLineup, type Lineup } from "@/lib/game/lineup";
import { lineupLocked } from "@/lib/game/race-window";
import { isOpenPool } from "@/lib/game/settings";
import { postNews } from "./chat";
import { trimLineups } from "./full-time";
import { GameError, getTeams, type League } from "./leagues";
import { ownedDrivers, settleLeague, startUsage } from "./lineups";
import { getEntries, type Race } from "./races";
import { driverNames, leagueRaces, lockTeams } from "./rosters";

/** Races the commissioner can correct. Until a race locks, its lineups are a secret from them too. */
export const fixableRaces = async (league: League) => {
  const now = new Date();
  return (await leagueRaces(league)).filter((r) => lineupLocked(r, now));
};

async function target(league: League, teamId: string, raceId: number) {
  await settleLeague(league);
  const race = (await fixableRaces(league)).find((r) => r.id === raceId);
  if (!race) throw new GameError("You can fix a race once it has started. Until then only the team can change its lineup.");
  const team = (await getTeams(league.id)).find((t) => t.id === teamId);
  if (!team) throw new GameError("That team isn't in this league.");
  return { race, team };
}

/** Everyone in the race. In drafted leagues that leaves out drivers another team had in its lineup. */
async function fixPool(league: League, teamId: string, race: Race): Promise<number[]> {
  const field = (await getEntries(race.id)).map((e) => e.entry.driverId);
  if (isOpenPool(league.format)) return field;
  const others = await db.select({ starters: lineups.starters, garage: lineups.garage }).from(lineups).innerJoin(teams, eq(teams.id, lineups.teamId)).where(and(eq(teams.leagueId, league.id), eq(lineups.raceId, race.id), ne(lineups.teamId, teamId)));
  const taken = new Set(others.flatMap((l) => [...l.starters, ...l.garage]));
  return field.filter((id) => !taken.has(id));
}

/** What the commissioner needs to see to fix one team's race. */
export async function getFix(league: League, teamId: string, race: Race) {
  const [lineup, pool, owned, adjustments] = await Promise.all([
    db.query.lineups.findFirst({ where: and(eq(lineups.teamId, teamId), eq(lineups.raceId, race.id)) }),
    fixPool(league, teamId, race),
    isOpenPool(league.format) ? ([] as number[]) : ownedDrivers(league, teamId, race.id),
    db.select().from(scoreAdjustments).where(and(eq(scoreAdjustments.teamId, teamId), eq(scoreAdjustments.raceId, race.id))),
  ]);
  return {
    lineup: { starters: lineup?.starters ?? [], garage: lineup?.garage ?? [] },
    // Someone who was in the lineup stays on the list, whatever happened to the entry list since.
    pool: [...new Set([...(lineup?.starters ?? []), ...(lineup?.garage ?? []), ...pool])],
    owned,
    adjustments: adjustments.map((a) => ({ id: a.id, points: a.points, reason: a.reason })),
  };
}

/** Replaces a lineup after the race has locked. The league's own limits still apply. */
export async function fixLineup(league: League, teamId: string, raceId: number, lineup: Lineup, reason: string) {
  const { race, team } = await target(league, teamId, raceId);
  const { pool } = await getFix(league, teamId, race);
  const everyone = [...lineup.starters, ...lineup.garage];
  const nameOf = await driverNames(everyone);
  await db.transaction(async (tx) => {
    await lockTeams(tx, league, [teamId]);
    const ctx = { settings: league.settings, eligible: new Set(pool), ...(await startUsage(league, teamId, race, tx, true)) };
    const problem = validateLineup(lineup, ctx, nameOf);
    if (problem) throw new GameError(problem.replace(/^You can start/, "Teams can start").replace(/^Your garage/, "The garage").replace("your lineup", "the lineup").replace("available to your team", "available"));
    const values = { starters: openDriverIds(lineup.starters), garage: openDriverIds(lineup.garage), startersBefore: null, garageBefore: null, auto: false, updatedAt: new Date() };
    await tx.insert(lineups).values({ teamId, raceId, ...values }).onConflictDoUpdate({ target: [lineups.teamId, lineups.raceId], set: values });
    // These starts may be ones the team was counting on later. The commissioner isn't told, because later lineups are private.
    await trimLineups(tx, league, teamId, everyone);
    await postNews(tx, league.id, `The commissioner changed ${team.name}'s lineup for ${race.name} to ${lineup.starters.length ? lineup.starters.map(nameOf).join(", ") : "nobody"}${lineup.garage.length ? `, with ${lineup.garage.map(nameOf).join(", ")} in the garage` : ""}. Reason: ${reason}`);
  });
}

export async function adjustScore(league: League, teamId: string, raceId: number, points: number, reason: string) {
  const { race, team } = await target(league, teamId, raceId);
  if (race.status === "scheduled") throw new GameError("This race hasn't gone green yet, so there's no score to adjust.");
  await db.transaction(async (tx) => {
    await tx.insert(scoreAdjustments).values({ teamId, raceId, points, reason });
    await postNews(tx, league.id, `The commissioner changed ${team.name}'s score for ${race.name} by ${signed(points)}. Reason: ${reason}`);
  });
}

export async function undoAdjustment(league: League, id: string) {
  const all = await getTeams(league.id);
  await db.transaction(async (tx) => {
    const [gone] = await tx.delete(scoreAdjustments).where(and(eq(scoreAdjustments.id, id), inArray(scoreAdjustments.teamId, all.map((t) => t.id)))).returning();
    if (!gone) throw new GameError("That change is already gone.");
    const race = (await leagueRaces(league)).find((r) => r.id === gone.raceId);
    await postNews(tx, league.id, `The commissioner took back the ${signed(gone.points)} for ${all.find((t) => t.id === gone.teamId)!.name} in ${race?.name ?? "an earlier race"}.`);
  });
}
