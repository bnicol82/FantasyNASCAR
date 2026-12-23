import { and, asc, eq, inArray } from "drizzle-orm";
import { cache } from "react";
import { db, fullTimeDrivers, lineups, teams, type Conn, type Tx } from "@/lib/db";
import { fullTimeAt, stintLocked, type ReplaceReason } from "@/lib/game/full-time";
import { lineupLocked } from "@/lib/game/race-window";
import { fullTimeSlots } from "@/lib/game/settings";
import { draftPool } from "./drafts";
import { GameError, type League } from "./leagues";
import { getPointsRaces } from "./races";

export type StintRow = typeof fullTimeDrivers.$inferSelect;

export const getStints = cache(async (leagueId: string): Promise<StintRow[]> =>
  (await db.select({ stint: fullTimeDrivers }).from(fullTimeDrivers).innerJoin(teams, eq(teams.id, fullTimeDrivers.teamId)).where(eq(teams.leagueId, leagueId)).orderBy(asc(fullTimeDrivers.addedAt))).map((r) => r.stint),
);

export const teamStints = (teamId: string, conn: Conn = db): Promise<StintRow[]> =>
  conn.select().from(fullTimeDrivers).where(eq(fullTimeDrivers.teamId, teamId)).orderBy(asc(fullTimeDrivers.addedAt));

const leagueRaces = async (league: League) => (await getPointsRaces(league.seriesId, league.season)).filter((r) => r.week! >= league.startWeek);

export type FullTimePick = { driverId: number; locked: boolean };

/**
 * Every team's full-time drivers. A pick stays private until the next race locks, like a lineup, so other teams'
 * unlocked picks are left out, even for the commissioner.
 */
export async function getFullTime(league: League, myTeamId: string) {
  const [stints, races] = await Promise.all([getStints(league.id), leagueRaces(league)]);
  const now = new Date();
  const active = new Map<string, FullTimePick[]>();
  for (const s of stints.filter((x) => !x.removedAt)) {
    const locked = stintLocked(s, races, now);
    if (locked || s.teamId === myTeamId) active.set(s.teamId, [...(active.get(s.teamId) ?? []), { driverId: s.driverId, locked }]);
  }
  return { slots: fullTimeSlots(league.settings), active, replaced: stints.filter((s) => s.removedAt).reverse() };
}

const lockTeam = async (tx: Tx, league: League, teamId: string) => {
  const [team] = await tx.select({ id: teams.id }).from(teams).where(and(eq(teams.id, teamId), eq(teams.leagueId, league.id))).for("update");
  if (!team) throw new GameError("That team isn't in this league.");
};

async function insertPick(tx: Tx, league: League, teamId: string, driverId: number, pool: number[]) {
  const slots = fullTimeSlots(league.settings);
  const active = (await teamStints(teamId, tx)).filter((s) => !s.removedAt);
  if (active.some((s) => s.driverId === driverId)) throw new GameError("That driver is already full-time.");
  if (active.length >= slots) throw new GameError(slots ? `Each team gets ${slots} full-time driver${slots === 1 ? "" : "s"}.` : "This league doesn't use full-time drivers.");
  if (!pool.includes(driverId)) throw new GameError("That driver isn't in this series.");
  await tx.insert(fullTimeDrivers).values({ teamId, driverId });
}

/** Managers fill their own spots, and can change a pick until the next race locks. */
export async function addFullTime(league: League, teamId: string, driverId: number) {
  const pool = await draftPool(league, null);
  await db.transaction(async (tx) => {
    await lockTeam(tx, league, teamId);
    await insertPick(tx, league, teamId, driverId, pool);
  });
}

export async function dropFullTime(league: League, teamId: string, driverId: number) {
  const races = await leagueRaces(league);
  await db.transaction(async (tx) => {
    await lockTeam(tx, league, teamId);
    const stint = (await teamStints(teamId, tx)).find((s) => s.driverId === driverId && !s.removedAt);
    if (!stint) throw new GameError("That driver isn't full-time for your team.");
    if (stintLocked(stint, races, new Date())) throw new GameError("This pick is locked. Only the commissioner can replace a full-time driver, for an injury or a disqualification.");
    // It never applied to a race, so there's nothing to remember.
    await tx.delete(fullTimeDrivers).where(eq(fullTimeDrivers.id, stint.id));
    await trimLineups(tx, league, teamId, [driverId]);
  });
}

/** Commissioner only. Leave `incoming` empty to let the team choose the replacement. */
export async function replaceFullTime(league: League, teamId: string, outgoing: number, incoming: number | null, reason: ReplaceReason) {
  const [races, pool] = await Promise.all([leagueRaces(league), draftPool(league, null)]);
  await db.transaction(async (tx) => {
    await lockTeam(tx, league, teamId);
    const now = new Date();
    const stint = (await teamStints(teamId, tx)).find((s) => s.driverId === outgoing && !s.removedAt);
    // Saying more would give away a pick nobody else can see yet.
    if (!stint || !stintLocked(stint, races, now)) throw new GameError("That isn't one of the team's locked full-time drivers.");
    await tx.update(fullTimeDrivers).set({ removedAt: now, reason }).where(eq(fullTimeDrivers.id, stint.id));
    // The team may already have picked the replacement without anyone else knowing, and it should stay that way.
    const picked = (await teamStints(teamId, tx)).some((s) => s.driverId === incoming && !s.removedAt);
    if (incoming != null && !picked) await insertPick(tx, league, teamId, incoming, pool);
    await trimLineups(tx, league, teamId, [outgoing]);
  });
}

/** After the rules shrink the number of spots, the latest picks over the limit go. */
export async function fitFullTimeSlots(tx: Tx, league: League) {
  const slots = fullTimeSlots(league.settings);
  for (const team of await tx.select({ id: teams.id }).from(teams).where(eq(teams.leagueId, league.id))) {
    const over = (await teamStints(team.id, tx)).filter((s) => !s.removedAt).slice(slots);
    if (!over.length) continue;
    await tx.delete(fullTimeDrivers).where(inArray(fullTimeDrivers.id, over.map((s) => s.id)));
    await trimLineups(tx, league, team.id, over.map((s) => s.driverId));
  }
}

/**
 * Someone who was full-time can be in more upcoming lineups than the cap allows. Keep the earliest ones that fit
 * and take them out of the rest.
 */
async function trimLineups(tx: Tx, league: League, teamId: string, driverIds: number[]) {
  const { startCap } = league.settings;
  if (!startCap.enabled) return;
  const now = new Date();
  const races = await leagueRaces(league);
  const rows = new Map((await tx.select().from(lineups).where(eq(lineups.teamId, teamId))).map((l) => [l.raceId, l]));
  const stints = await teamStints(teamId, tx);
  for (const driverId of driverIds) {
    const used = new Map<boolean, number>();
    for (const race of races) {
      const row = rows.get(race.id);
      if (!row) continue;
      const period = startCap.resetForPlayoffs && race.isPlayoff;
      const count = used.get(period) ?? 0;
      const starts = row.starters.includes(driverId);
      if (lineupLocked(race, now)) {
        if (starts && !fullTimeAt(stints, driverId, race.scheduledAt)) used.set(period, count + 1);
      } else if (count < startCap.max) {
        if (starts) used.set(period, count + 1);
      } else if (starts || row.garage.includes(driverId)) {
        const next = { ...row, starters: row.starters.filter((d) => d !== driverId), garage: row.garage.filter((d) => d !== driverId) };
        rows.set(race.id, next);
        await tx.update(lineups).set({ starters: next.starters, garage: next.garage, updatedAt: now }).where(and(eq(lineups.teamId, teamId), eq(lineups.raceId, race.id)));
      }
    }
  }
}
