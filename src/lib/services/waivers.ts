import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db, leagues, opened, rosterDrivers, waiverBids } from "@/lib/db";
import { bidRules, lateRules, rosterSize } from "@/lib/game/settings";
import { bidTimes, openBids, opensAfter, waiverClock, type Bid, type PlacedBid, type WaiverClock } from "@/lib/game/waivers";
import { postNews } from "./chat";
import { getTeams, type League } from "./leagues";
import { addDriver, driverNames, dropDriver, leagueRaces, lockTeams, rostersFrozen } from "./rosters";
import { computeLeagueScores } from "./scores";

const atQualifying = (league: League) => lateRules(league.settings) !== null;

/** Whether free agents are open to anyone or held for bids. Null when the league doesn't use bids. */
export async function getWaiverClock(league: League): Promise<WaiverClock | null> {
  const rules = bidRules(league.format, league.settings);
  return rules && waiverClock(await leagueRaces(league), rules.day, atQualifying(league), new Date());
}

/** What each team has left to bid with. */
export async function getBudgets(league: League, conn: Pick<typeof db, "select"> = db): Promise<Map<string, number>> {
  const { budget } = bidRules(league.format, league.settings) ?? { budget: 0 };
  const left = new Map((await getTeams(league.id)).map((t) => [t.id, budget]));
  const won = await conn.select({ teamId: waiverBids.teamId, bid: waiverBids.bid }).from(waiverBids).where(and(eq(waiverBids.leagueId, league.id), eq(waiverBids.outcome, "won")));
  for (const w of won) left.set(w.teamId, (left.get(w.teamId) ?? budget) - (w.bid?.amount ?? 0));
  return left;
}

/** A team's own bids that haven't been opened, highest first. Nobody else can see them. */
export async function getMyBids(teamId: string): Promise<PlacedBid[]> {
  const rows = await db.select().from(waiverBids).where(and(eq(waiverBids.teamId, teamId), isNull(waiverBids.outcome))).orderBy(asc(waiverBids.createdAt), asc(waiverBids.id));
  return rows.flatMap((r) => (r.bid ? [{ id: r.id, teamId, ...r.bid }] : [])).sort((a, b) => b.amount - a.amount);
}

/** Everyone's bids from the last time they were opened. */
export async function getOpenedBids(leagueId: string) {
  const [last] = await db.select({ at: waiverBids.openedAt }).from(waiverBids).where(and(eq(waiverBids.leagueId, leagueId), isNotNull(waiverBids.openedAt))).orderBy(desc(waiverBids.openedAt)).limit(1);
  if (!last?.at) return null;
  const rows = await db.select().from(waiverBids).where(and(eq(waiverBids.leagueId, leagueId), eq(waiverBids.openedAt, last.at)));
  const bids = rows.flatMap((r) => (r.bid && r.outcome ? [{ id: r.id, teamId: r.teamId, ...r.bid, outcome: r.outcome }] : []));
  return { at: last.at, bids: bids.sort((a, b) => b.amount - a.amount || Number(b.outcome === "won") - Number(a.outcome === "won")) };
}

/** Opens every bid whose time has come. Runs before a league is shown or changed, and from the scheduled job. */
export async function settleWaivers(league: League) {
  const rules = bidRules(league.format, league.settings);
  if (!rules) return;
  const waiting = await db.select({ id: waiverBids.id, createdAt: waiverBids.createdAt }).from(waiverBids).where(and(eq(waiverBids.leagueId, league.id), isNull(waiverBids.outcome)));
  if (!waiting.length) return;
  const now = new Date();
  const times = bidTimes(await leagueRaces(league), rules.day, atQualifying(league));
  const isDue = (placed: Date) => { const at = opensAfter(times, placed); return at != null && at <= now; };
  const due = waiting.filter((b) => isDue(b.createdAt)).map((b) => b.id);
  // Too late for this race's locked lineups. They're opened once it starts.
  if (!due.length || (await rostersFrozen(league))) return;

  // The league as it is now, with any chops that were settled a moment ago.
  const { standings } = await computeLeagueScores((await db.query.leagues.findFirst({ where: eq(leagues.id, league.id) })) ?? league);
  const members = new Map((await getTeams(league.id)).map((t) => [t.id, t.name]));
  await db.transaction(async (tx) => {
    // Whoever gets here first opens them, and everyone else waits and finds nothing left to do.
    await tx.select({ id: leagues.id }).from(leagues).where(eq(leagues.id, league.id)).for("update");
    await lockTeams(tx, league);
    const rows = await tx.select().from(waiverBids).where(and(inArray(waiverBids.id, due), isNull(waiverBids.outcome))).orderBy(asc(waiverBids.createdAt), asc(waiverBids.id));
    if (!rows.length) return;
    const unreadable = rows.filter((r) => !r.bid).map((r) => r.id);
    if (unreadable.length) {
      console.error(`[waivers] ${unreadable.length} bids in league ${league.id} were sealed with a different BETTER_AUTH_SECRET.`);
      await tx.delete(waiverBids).where(inArray(waiverBids.id, unreadable));
    }
    const bids = rows.flatMap((r) => (r.bid ? [{ id: r.id, teamId: r.teamId, ...r.bid }] : []));
    const rosters = await tx.select().from(rosterDrivers).where(eq(rosterDrivers.leagueId, league.id));
    const { outcomes, wins } = openBids({
      bids,
      owners: new Map(rosters.map((r) => [r.driverId, r.teamId])),
      budgets: await getBudgets(league, tx),
      rosterSize: rosterSize(league.format, league.settings),
      // Ties go to whoever is doing worst. Chopped teams are finished.
      tieOrder: standings.filter((s) => s.chop?.state !== "out").map((s) => s.teamId).reverse(),
    });
    for (const w of wins) {
      if (w.dropId != null) await dropDriver(tx, league, w.teamId, w.dropId);
      await addDriver(tx, league, w.teamId, w.driverId);
    }
    for (const { id, driverId, dropId, amount } of bids) {
      const bid: Bid = { driverId, dropId, amount };
      await tx.update(waiverBids).set({ bid: opened(bid), outcome: outcomes.get(id)!, openedAt: now }).where(eq(waiverBids.id, id));
    }
    if (wins.length) {
      const nameOf = await driverNames(wins.flatMap((w) => [w.driverId, ...(w.dropId == null ? [] : [w.dropId])]), tx);
      const lines = wins.map((w) => `${members.get(w.teamId)} got ${nameOf(w.driverId)} for $${w.amount}${w.dropId == null ? "" : ` and dropped ${nameOf(w.dropId)}`}.`);
      await postNews(tx, league.id, `Bids were opened. ${lines.join(" ")}`);
    }
  });
}
