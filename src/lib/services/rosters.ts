import { and, eq, gt, inArray, ne } from "drizzle-orm";
import { cache } from "react";
import { db, drivers, lineups, races, rosterDrivers, teams, trades, type Conn, type Tx } from "@/lib/db";
import { lineupPhase } from "@/lib/game/race-window";
import { lateRules, rosterSize } from "@/lib/game/settings";
import { GameError, type League } from "./leagues";
import { getPointsRaces } from "./races";

export const getRosters = cache(async (leagueId: string) => db.select().from(rosterDrivers).where(eq(rosterDrivers.leagueId, leagueId)));

export async function driverNames(ids: number[], conn: Conn = db) {
  const rows = ids.length ? await conn.select({ id: drivers.id, name: drivers.fullName }).from(drivers).where(inArray(drivers.id, ids)) : [];
  const names = new Map(rows.map((r) => [r.id, r.name]));
  return (id: number) => names.get(id) ?? "That driver";
}

export const leagueRaces = async (league: League) => (await getPointsRaces(league.seriesId, league.season)).filter((r) => r.week! >= league.startWeek);

/** From the start of qualifying to the green flag in leagues that lock there. A driver who changed teams then could reach a locked lineup. */
export const rostersFrozen = async (league: League) => {
  const now = new Date();
  return lateRules(league.settings) !== null && (await leagueRaces(league)).some((r) => lineupPhase(r, true, now) === "late");
};

/** One roster change per team at a time. Always locks in the same order, so two changes can't wait on each other. */
export async function lockTeams(tx: Tx, league: League, teamIds?: string[]) {
  await tx
    .select({ id: teams.id })
    .from(teams)
    .where(and(eq(teams.leagueId, league.id), teamIds ? inArray(teams.id, teamIds) : undefined))
    .orderBy(teams.id)
    .for("update");
}

/** Takes drivers who are leaving a team out of its lineups for races that haven't started. */
async function stripLineups(tx: Tx, teamId: string, driverIds: number[]) {
  const ahead = await tx
    .select({ row: lineups })
    .from(lineups)
    .innerJoin(races, eq(races.id, lineups.raceId))
    .where(and(eq(lineups.teamId, teamId), gt(races.scheduledAt, new Date()), eq(races.status, "scheduled"), eq(races.lineupsSeen, false)));
  for (const { row } of ahead) {
    const keep = (ids: number[]) => ids.filter((d) => !driverIds.includes(d));
    if (keep(row.starters).length === row.starters.length && keep(row.garage).length === row.garage.length) continue;
    await tx.update(lineups).set({ starters: keep(row.starters), garage: keep(row.garage) }).where(and(eq(lineups.teamId, teamId), eq(lineups.raceId, row.raceId)));
  }
}

/** Trades that count on a driver who has just changed hands can't happen anymore. */
async function voidTrades(tx: Tx, league: League, driverIds: number[], except?: string) {
  const waiting = await tx
    .select()
    .from(trades)
    .where(and(eq(trades.leagueId, league.id), inArray(trades.status, ["open", "accepted"]), except ? ne(trades.id, except) : undefined));
  const dead = waiting.filter((t) => [...t.gives, ...t.gets].some((d) => driverIds.includes(d))).map((t) => t.id);
  if (dead.length) await tx.update(trades).set({ status: "void", updatedAt: new Date() }).where(inArray(trades.id, dead));
}

export async function dropDriver(tx: Tx, league: League, teamId: string, driverId: number) {
  const gone = await tx.delete(rosterDrivers).where(and(eq(rosterDrivers.leagueId, league.id), eq(rosterDrivers.teamId, teamId), eq(rosterDrivers.driverId, driverId))).returning();
  if (!gone.length) throw new GameError("That driver isn't on your team.");
  await stripLineups(tx, teamId, [driverId]);
  await voidTrades(tx, league, [driverId]);
}

/** False when another team got there first. */
export async function addDriver(tx: Tx, league: League, teamId: string, driverId: number): Promise<boolean> {
  const roster = await tx.select().from(rosterDrivers).where(eq(rosterDrivers.teamId, teamId));
  if (roster.length >= rosterSize(league.format, league.settings)) throw new GameError("Your roster is full. Choose a driver to drop.");
  const added = await tx.insert(rosterDrivers).values({ leagueId: league.id, teamId, driverId, viaDraft: false }).onConflictDoNothing().returning();
  return added.length > 0;
}

/** Hands drivers from one team to another. */
export async function moveDrivers(tx: Tx, league: League, tradeId: string, from: string, to: string, driverIds: number[]) {
  await tx.update(rosterDrivers).set({ teamId: to, acquiredAt: new Date(), viaDraft: false }).where(and(eq(rosterDrivers.leagueId, league.id), eq(rosterDrivers.teamId, from), inArray(rosterDrivers.driverId, driverIds)));
  await stripLineups(tx, from, driverIds);
  await voidTrades(tx, league, driverIds, tradeId);
}
