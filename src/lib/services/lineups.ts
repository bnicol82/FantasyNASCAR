import { and, asc, desc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { cache } from "react";
import { db, draftPicks, drafts, garageSwaps, leagueRaces, leagues, lineups, openDriverIds, races, rosterDrivers, teams, type Conn, type Tx } from "@/lib/db";
import type { Chop } from "@/lib/game/chopped";
import { defaultLineup, lateChanges, swapGarage, validateLineup, type Lineup, type LineupContext } from "@/lib/game/lineup";
import { fullTimeAt } from "@/lib/game/full-time";
import { splitSeason } from "@/lib/game/playoffs";
import { GARAGE_MESSAGES, garageWindow, lineupLocked, lineupPhase } from "@/lib/game/race-window";
import { isHeadToHead, isOpenPool, lateRules } from "@/lib/game/settings";
import { isSealed, openIds } from "@/lib/seal";
import { refreshLive } from "@/lib/nascar/sync";
import { refuseChopped, settleChops } from "./chops";
import { draftPool, getCurrentDraft, overdueWeeklyDrafts, tickDraft, type Draft } from "./drafts";
import { GameError, type League } from "./leagues";
import { teamStints } from "./full-time";
import { planRound } from "./matchups";
import { getDriverPool, getPointsRaces, type Race } from "./races";
import { driverNames } from "./rosters";
import { settleWaivers } from "./waivers";

/** Drivers a team may put in a lineup for a race, best first. */
export async function ownedDrivers(league: League, teamId: string, raceId: number): Promise<number[]> {
  if (isOpenPool(league.format)) return draftPool(league, raceId);
  if (league.format === "weekly_draft") {
    const rows = await db
      .select({ id: draftPicks.driverId })
      .from(draftPicks)
      .innerJoin(drafts, eq(drafts.id, draftPicks.draftId))
      .where(and(eq(drafts.leagueId, league.id), eq(drafts.raceId, raceId), eq(draftPicks.teamId, teamId)))
      .orderBy(asc(draftPicks.pick));
    return rows.map((r) => r.id);
  }
  const roster = new Set((await db.select({ id: rosterDrivers.driverId }).from(rosterDrivers).where(eq(rosterDrivers.teamId, teamId))).map((r) => r.id));
  const ranked = (await getDriverPool(league.seriesId, league.season)).drivers.map((d) => d.id).filter((id) => roster.has(id));
  return [...ranked, ...[...roster].filter((id) => !ranked.includes(id))];
}

/**
 * What the start cap needs to know for a race: starts already committed in the same period, including lineups set
 * ahead for later races, and the drivers who are full-time, whose starts don't count. `publicOnly` leaves out the ones
 * set ahead, for when someone else would learn about them.
 */
export async function startUsage(league: League, teamId: string, race: Race, conn: Conn = db, publicOnly = false): Promise<Required<Pick<LineupContext, "startsUsed" | "fullTime">>> {
  const used = new Map<number, number>();
  const { startCap } = league.settings;
  if (!startCap.enabled) return { startsUsed: used, fullTime: new Set() };
  const stints = await teamStints(teamId, conn);
  const rows = await conn
    .select({ starters: lineups.starters, at: races.scheduledAt, race: races })
    .from(lineups)
    .innerJoin(races, eq(races.id, lineups.raceId))
    .where(
      and(
        eq(lineups.teamId, teamId),
        sql`${lineups.raceId} <> ${race.id}`,
        startCap.resetForPlayoffs ? eq(races.isPlayoff, race.isPlayoff) : undefined,
      ),
    );
  const now = new Date();
  for (const { starters, at } of rows.filter((r) => !publicOnly || lineupLocked(r.race, now))) for (const id of starters) if (!fullTimeAt(stints, id, at)) used.set(id, (used.get(id) ?? 0) + 1);
  return { startsUsed: used, fullTime: new Set(stints.map((s) => s.driverId).filter((id) => fullTimeAt(stints, id, race.scheduledAt))) };
}

/**
 * The lineup a team had when qualifying started, which later changes are measured against. Every save before then
 * replaced it, so until the first one after, it's simply the stored lineup, or whatever we'd fill in for a team without one.
 */
export async function lineupBefore(league: League, teamId: string, race: Race, owned: number[], conn: Conn = db): Promise<Lineup> {
  const row = await conn.query.lineups.findFirst({ where: and(eq(lineups.teamId, teamId), eq(lineups.raceId, race.id)) });
  if (row?.startersBefore) return { starters: row.startersBefore, garage: row.garageBefore ?? [] };
  if (row) return { starters: row.starters, garage: row.garage };
  return (await missedLineup(league, teamId, race, owned, conn)) ?? { starters: [], garage: [] };
}

/** What a team that never set a lineup races with. */
async function missedLineup(league: League, teamId: string, race: Race, owned: number[], conn: Conn): Promise<Lineup | null> {
  const [previous] = await conn
    .select({ starters: lineups.starters, garage: lineups.garage })
    .from(lineups)
    .innerJoin(races, eq(races.id, lineups.raceId))
    .where(and(eq(lineups.teamId, teamId), lt(races.scheduledAt, race.scheduledAt)))
    .orderBy(desc(races.scheduledAt))
    .limit(1);
  return defaultLineup({ format: league.format, owned, previous: previous ?? null, ctx: { settings: league.settings, eligible: new Set(owned), ...(await startUsage(league, teamId, race, conn)) } });
}

export async function saveLineup(league: League, teamId: string, raceId: number, lineup: Lineup) {
  await refuseChopped(league, teamId);
  const owned = await ownedDrivers(league, teamId, raceId);
  const eligible = new Set(owned);
  const nameOf = await driverNames([...lineup.starters, ...lineup.garage]);
  await db.transaction(async (tx) => {
    // One change per team at a time, so two tabs can't both spend the same last start.
    await tx.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId)).for("update");
    const race = await tx.query.races.findFirst({ where: eq(races.id, raceId) });
    if (!race || race.seriesId !== league.seriesId || race.season !== league.season || race.week == null || race.week < league.startWeek) {
      throw new GameError("That race isn't part of this league.");
    }
    const late = lateRules(league.settings);
    const phase = lineupPhase(race, late !== null, new Date());
    if (phase === "locked") throw new GameError("Lineups are locked for this race.");
    const before = phase === "late" ? await lineupBefore(league, teamId, race, owned, tx) : null;
    const tooLate = before && lateChanges(before, lineup, late!).problem;
    if (tooLate) throw new GameError(tooLate);
    const ctx: LineupContext = { settings: league.settings, eligible, ...(await startUsage(league, teamId, race, tx)) };
    const problem = validateLineup(lineup, ctx, nameOf);
    if (problem) throw new GameError(problem);
    const values = { starters: lineup.starters, garage: lineup.garage, startersBefore: before?.starters ?? null, garageBefore: before?.garage ?? null, auto: false, updatedAt: new Date() };
    await tx.insert(lineups).values({ teamId, raceId, ...values }).onConflictDoUpdate({ target: [lineups.teamId, lineups.raceId], set: values });
  });
}

/** Mid-race garage swap. Asks NASCAR for the stage at this moment and refuses if it can't be confirmed. */
export async function swapDuringRace(league: League, teamId: string, raceId: number, starterId: number, garageId: number) {
  if (!league.settings.garage.enabled) throw new GameError("This league doesn't use a garage.");
  await settleLeague(league);
  await refreshLive(raceId, 0);
  const nameOf = await driverNames([starterId, garageId]);
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(lineups).where(and(eq(lineups.teamId, teamId), eq(lineups.raceId, raceId))).for("update");
    // Read the race after taking the lock, so a swap that had to wait is judged by the latest stage.
    const race = await tx.query.races.findFirst({ where: eq(races.id, raceId) });
    if (!row || !race) throw new GameError("You don't have a lineup for this race.");
    const window = garageWindow(race, new Date());
    if (window.state === "closed") throw new GameError(GARAGE_MESSAGES[window.reason]!);
    if (window.state === "unconfirmed") throw new GameError(GARAGE_MESSAGES.unconfirmed!);

    let next: Lineup;
    try {
      next = swapGarage(row, starterId, garageId);
    } catch (e) {
      throw new GameError((e as Error).message);
    }
    const ctx: LineupContext = {
      settings: league.settings,
      // Both drivers were cleared when the lineup locked; dropping one later doesn't undo that.
      eligible: new Set([...row.starters, ...row.garage]),
      ...(await startUsage(league, teamId, race, tx)),
    };
    const problem = validateLineup(next, ctx, nameOf);
    if (problem) throw new GameError(problem);
    await tx.update(lineups).set({ starters: openDriverIds(next.starters), garage: openDriverIds(next.garage), updatedAt: new Date() }).where(and(eq(lineups.teamId, teamId), eq(lineups.raceId, raceId)));
    await tx.insert(garageSwaps).values({ teamId, raceId, outDriverId: starterId, inDriverId: garageId, lap: race.currentLap, stage: race.currentStage });
  });
}

/* ---------- keeping a league up to date ---------- */

/** Finish due drafts, fill in missed lineups, settle matchups and open bids. Runs before a league is shown or changed; cheap when there's nothing to do. */
export const settleLeague = cache(async (league: League) => {
  const tick = async (drafts: Draft[]) => {
    for (const draft of drafts) {
      try {
        await tickDraft(league, draft);
      } catch (e) {
        // A draft that can't run (no entry list yet, say) shouldn't take the whole league down with it.
        if (!(e instanceof GameError)) throw e;
        console.warn(`[draft] ${draft.id}: ${e.message}`);
      }
    }
  };
  const seasonDraft = league.format === "season_draft" ? await getCurrentDraft(league) : null;
  await tick([...(await overdueWeeklyDrafts(league.id)), ...(seasonDraft ? [seasonDraft] : [])]);
  await closeLineups(league);
  // After the chops, so everything a chopped team leaves behind can be won.
  await settleWaivers(league);
  // Who gets to draft next can depend on how the last race turned out.
  const weeklyDraft = league.format === "weekly_draft" ? await getCurrentDraft(league) : null;
  if (weeklyDraft) await tick([weeklyDraft]);
});

async function closeLineups(league: League) {
  const now = new Date();
  const season = (await getPointsRaces(league.seriesId, league.season)).filter((r) => r.week! >= league.startWeek);
  const started = season.filter((r) => r.scheduledAt <= now);
  if (!started.length) return;
  // The playoffs are played for total points, so nobody is matched up in them.
  const versus = new Set(isHeadToHead(league.settings) ? splitSeason(league.settings, season).regular.map((r) => r.id) : []);
  const closed = new Set((await db.select({ id: leagueRaces.raceId }).from(leagueRaces).where(eq(leagueRaces.leagueId, league.id))).map((r) => r.id));
  for (const race of started) {
    if (closed.has(race.id)) continue;
    await settleChops(league);
    await closeRace(league, race, versus.has(race.id));
  }
  await settleChops(league);
}

async function closeRace(league: League, race: Race, versus: boolean) {
  const members = await db.select().from(teams).where(eq(teams.leagueId, league.id)).orderBy(asc(teams.createdAt), asc(teams.id));
  const matchups = versus ? planRound(league, members, race) : null;
  const owned = new Map(await Promise.all(members.map(async (t) => [t.id, await ownedDrivers(league, t.id, race.id)] as const)));
  await db.transaction(async (tx) => {
    const claimed = await tx.insert(leagueRaces).values({ leagueId: league.id, raceId: race.id, matchups, rosters: league.format === "season_draft" ? Object.fromEntries(owned) : null }).onConflictDoNothing().returning();
    if (!claimed.length) return;
    const [{ chops }] = (await tx.select({ chops: leagues.chops }).from(leagues).where(eq(leagues.id, league.id))) as [{ chops: Chop[] }];
    const chopped = new Set(chops.flatMap((c) => c.teams));
    for (const team of members) {
      if (team.createdAt > race.scheduledAt || chopped.has(team.id)) continue;
      const set = await tx.select({ id: lineups.raceId }).from(lineups).where(and(eq(lineups.teamId, team.id), eq(lineups.raceId, race.id)));
      if (set.length) continue;
      const lineup = await missedLineup(league, team.id, race, owned.get(team.id)!, tx);
      if (lineup) await tx.insert(lineups).values({ teamId: team.id, raceId: race.id, ...lineup, auto: true }).onConflictDoNothing();
    }
    await unsealLineups(tx, race.id, members.map((t) => t.id));
  });
}

/** Lineups are public from here on, so results no longer depend on the secret they were sealed with. */
async function unsealLineups(tx: Tx, raceId: number, teamIds: string[]) {
  if (!teamIds.length) return;
  const rows = await tx
    .select({ teamId: lineups.teamId, starters: sql<unknown>`${lineups.starters}`, garage: sql<unknown>`${lineups.garage}` })
    .from(lineups)
    .where(and(eq(lineups.raceId, raceId), inArray(lineups.teamId, teamIds)));
  for (const row of rows) {
    if (!isSealed(row.starters) && !isSealed(row.garage)) continue;
    const [starters, garage] = [openIds(row.starters), openIds(row.garage)];
    if (!starters || !garage) {
      // Left as it is, so putting the old secret back recovers it.
      console.error(`[lineups] Team ${row.teamId}'s lineup for race ${raceId} was sealed with a different BETTER_AUTH_SECRET.`);
      continue;
    }
    await tx.update(lineups).set({ starters: openDriverIds(starters), garage: openDriverIds(garage), startersBefore: null, garageBefore: null }).where(and(eq(lineups.teamId, row.teamId), eq(lineups.raceId, raceId)));
  }
}

/** Leagues in seasons that are still running, for the scheduled job. */
export const activeLeagues = () =>
  db
    .selectDistinct({ league: leagues })
    .from(leagues)
    .innerJoin(races, and(eq(races.seriesId, leagues.seriesId), eq(races.season, leagues.season)))
    .where(gt(races.scheduledAt, new Date(Date.now() - 7 * 86_400_000)));

export async function settleAllLeagues() {
  const active = await activeLeagues();
  let failed = 0;
  for (const { league } of active) {
    await settleLeague(league).catch((e) => {
      failed++;
      console.error(`[settle] league ${league.id}`, e);
    });
  }
  return { leagues: active.length, failed };
}
