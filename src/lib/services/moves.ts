import { and, count, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db, rosterDrivers, teams, trades, waiverBids, type Tx } from "@/lib/db";
import { bidRules, rosterSize, tradeRules } from "@/lib/game/settings";
import { tradeProblem, tradingClosed } from "@/lib/game/trades";
import type { Bid } from "@/lib/game/waivers";
import { postNews } from "./chat";
import { getChopped, refuseChopped } from "./chops";
import { draftPool, getCurrentDraft } from "./drafts";
import { GameError, getTeams, type League } from "./leagues";
import { settleLeague } from "./lineups";
import { notify } from "./push";
import { addDriver, driverNames, dropDriver, leagueRaces, lockTeams, moveDrivers, rostersFrozen } from "./rosters";
import { getBudgets, getMyBids, getWaiverClock } from "./waivers";

const FROZEN = "Rosters can't change between the start of qualifying and the start of the race.";
/** Enough for anyone, and it stops a runaway script. */
const MAX_WAITING = 20;

const drafted = async (league: League) => (await getCurrentDraft(league))?.status === "complete";

/* ---------- free agents ---------- */

/** Swap a driver for one nobody owns. */
export async function addDrop(league: League, teamId: string, addId: number | null, dropId: number | null) {
  if (league.format !== "season_draft" || !league.settings.freeAgents) throw new GameError("This league doesn't allow free agent moves.");
  await refuseChopped(league, teamId);
  // Fill lineups for races already underway first, so a drop can't reach back and change them.
  await settleLeague(league);
  if (!(await drafted(league))) throw new GameError("Free agency opens after the draft.");
  if (await rostersFrozen(league)) throw new GameError(FROZEN);
  if (addId != null && (await getWaiverClock(league))?.state === "bids") throw new GameError("Free agents are held for bids right now. Place a bid instead.");
  if (addId != null && !(await draftPool(league, null)).includes(addId)) throw new GameError("That driver isn't in this series.");
  const nameOf = await driverNames([addId, dropId].filter((d) => d != null));
  const name = (await getTeams(league.id)).find((t) => t.id === teamId)?.name;
  await db.transaction(async (tx) => {
    await lockTeams(tx, league, [teamId]);
    if (dropId != null) await dropDriver(tx, league, teamId, dropId);
    if (addId != null && !(await addDriver(tx, league, teamId, addId))) throw new GameError("Another team already has that driver.");
    const moves = [addId != null && `added ${nameOf(addId)}`, dropId != null && `dropped ${nameOf(dropId)}`].filter(Boolean).join(" and ");
    if (moves) await postNews(tx, league.id, `${name} ${moves}.`);
  });
}

/** Bid on a driver nobody owns. A second bid on the same driver replaces the first. */
export async function placeBid(league: League, teamId: string, bid: Bid) {
  if (!bidRules(league.format, league.settings)) throw new GameError("This league doesn't use bids.");
  await refuseChopped(league, teamId);
  await settleLeague(league);
  if (!(await drafted(league))) throw new GameError("Free agency opens after the draft.");
  if ((await getWaiverClock(league))?.state !== "bids") throw new GameError("Bids have been opened, so you can add this driver right away.");
  if (!(await draftPool(league, null)).includes(bid.driverId)) throw new GameError("That driver isn't in this series.");
  await db.transaction(async (tx) => {
    await lockTeams(tx, league, [teamId]);
    const owners = new Map((await tx.select().from(rosterDrivers).where(eq(rosterDrivers.leagueId, league.id))).map((r) => [r.driverId, r.teamId]));
    if (owners.has(bid.driverId)) throw new GameError("Another team already has that driver.");
    if (bid.dropId != null && owners.get(bid.dropId) !== teamId) throw new GameError("The driver you'd drop isn't on your team.");
    const mine = [...owners.values()].filter((t) => t === teamId).length;
    if (bid.dropId == null && mine >= rosterSize(league.format, league.settings)) throw new GameError("Your roster is full. Choose a driver to drop if you win.");
    const left = (await getBudgets(league, tx)).get(teamId) ?? 0;
    if (bid.amount > left) throw new GameError(`You have $${left} left to bid with.`);
    const waiting = await tx.select().from(waiverBids).where(and(eq(waiverBids.teamId, teamId), isNull(waiverBids.outcome)));
    const earlier = waiting.filter((b) => b.bid?.driverId === bid.driverId).map((b) => b.id);
    if (waiting.length - earlier.length >= MAX_WAITING) throw new GameError(`You can have ${MAX_WAITING} bids waiting at once.`);
    if (earlier.length) await tx.delete(waiverBids).where(inArray(waiverBids.id, earlier));
    await tx.insert(waiverBids).values({ leagueId: league.id, teamId, bid });
  });
}

export async function cancelBid(league: League, teamId: string, bidId: string) {
  await settleLeague(league);
  const gone = await db.delete(waiverBids).where(and(eq(waiverBids.id, bidId), eq(waiverBids.teamId, teamId), isNull(waiverBids.outcome))).returning({ id: waiverBids.id });
  if (!gone.length) throw new GameError("That bid has already been opened.");
}

export async function getBidding(league: League, teamId: string) {
  const [clock, budgets, mine] = await Promise.all([getWaiverClock(league), getBudgets(league), getMyBids(teamId)]);
  return clock && { clock, left: budgets.get(teamId) ?? 0, mine };
}

/* ---------- trades ---------- */

export type Trade = typeof trades.$inferSelect;

const describe = (t: Pick<Trade, "gives" | "gets">, from: string, to: string, nameOf: (id: number) => string) =>
  `${from} gets ${t.gets.map(nameOf).join(", ")}. ${to} gets ${t.gives.map(nameOf).join(", ")}.`;

/** Everything a deal has to pass, whether it's being offered, accepted or approved. */
async function checkTrade(tx: Pick<Tx, "select">, league: League, t: Pick<Trade, "fromTeamId" | "toTeamId" | "gives" | "gets">, nameOf: (id: number) => string) {
  const names = new Map((await getTeams(league.id)).map((x) => [x.id, x.name]));
  if (!names.has(t.toTeamId)) throw new GameError("That team isn't in this league.");
  const rosters = await tx.select().from(rosterDrivers).where(eq(rosterDrivers.leagueId, league.id));
  const side = (teamId: string, gives: number[]) => ({ teamId, name: names.get(teamId)!, roster: rosters.filter((r) => r.teamId === teamId).map((r) => r.driverId), gives });
  const problem = tradeProblem(side(t.fromTeamId, t.gives), side(t.toTeamId, t.gets), rosterSize(league.format, league.settings), nameOf);
  if (problem) throw new GameError(problem);
  return names;
}

async function openForTrades(league: League, teamIds: string[]) {
  const rules = tradeRules(league.format, league.settings);
  if (!rules) throw new GameError("This league doesn't allow trades.");
  await settleLeague(league);
  if (!(await drafted(league))) throw new GameError("Trading opens after the draft.");
  const out = (await getChopped(league))?.teams.filter((t) => t.state === "out").map((t) => t.teamId) ?? [];
  if (teamIds.some((id) => out.includes(id))) throw new GameError("A team that has been chopped can't trade.");
  return rules;
}

async function refuseLate(league: League) {
  if (tradingClosed(tradeRules(league.format, league.settings)!, await leagueRaces(league), new Date())) throw new GameError("The trade deadline has passed.");
}

export async function offerTrade(league: League, fromTeamId: string, input: { toTeamId: string; gives: number[]; gets: number[]; note: string | null }) {
  await openForTrades(league, [fromTeamId, input.toTeamId]);
  await refuseLate(league);
  const nameOf = await driverNames([...input.gives, ...input.gets]);
  await db.transaction(async (tx) => {
    await lockTeams(tx, league, [fromTeamId]);
    await checkTrade(tx, league, { fromTeamId, ...input }, nameOf);
    const [waiting] = await tx.select({ n: count() }).from(trades).where(and(eq(trades.fromTeamId, fromTeamId), eq(trades.status, "open")));
    if (waiting!.n >= MAX_WAITING) throw new GameError(`You can have ${MAX_WAITING} offers waiting at once. Take one back first.`);
    await tx.insert(trades).values({ leagueId: league.id, fromTeamId, ...input });
  });
  const all = await getTeams(league.id);
  const from = all.find((t) => t.id === fromTeamId)!, to = all.find((t) => t.id === input.toTeamId)!;
  await notify([to.userId], { title: `Trade offer from ${from.name}`, body: `You'd get ${input.gives.map(nameOf).join(", ")} for ${input.gets.map(nameOf).join(", ")}.`, url: `/leagues/${league.id}/drivers/moves`, tag: `trade-${league.id}` });
}

/** The latest state of a trade in this league, held so nobody else can act on it at the same time. */
async function holdTrade(tx: Tx, league: League, tradeId: string) {
  const [trade] = await tx.select().from(trades).where(and(eq(trades.id, tradeId), eq(trades.leagueId, league.id))).for("update");
  if (!trade) throw new GameError("That trade doesn't exist.");
  return trade;
}
const setStatus = (tx: Tx, id: string, status: Trade["status"]) => tx.update(trades).set({ status, updatedAt: new Date() }).where(eq(trades.id, id));

async function carryOut(tx: Tx, league: League, trade: Trade, nameOf: (id: number) => string) {
  const names = await checkTrade(tx, league, trade, nameOf);
  await moveDrivers(tx, league, trade.id, trade.fromTeamId, trade.toTeamId, trade.gives);
  await moveDrivers(tx, league, trade.id, trade.toTeamId, trade.fromTeamId, trade.gets);
  await setStatus(tx, trade.id, "done");
  await postNews(tx, league.id, `Trade: ${describe(trade, names.get(trade.fromTeamId)!, names.get(trade.toTeamId)!, nameOf)}`);
}

const findTrade = async (league: League, tradeId: string) => {
  const trade = await db.query.trades.findFirst({ where: and(eq(trades.id, tradeId), eq(trades.leagueId, league.id)) });
  if (!trade) throw new GameError("That trade doesn't exist.");
  return trade;
};

/** The other team's answer. In leagues with a review, the commissioner has the last word unless they're one of the two teams. */
export async function answerTrade(league: League, teamId: string, tradeId: string, accept: boolean) {
  const found = await findTrade(league, tradeId);
  if (found.toTeamId !== teamId) throw new GameError("Only the team that got this offer can answer it.");
  const all = await getTeams(league.id);
  const from = all.find((t) => t.id === found.fromTeamId)!, to = all.find((t) => t.id === teamId)!;
  const open = (t: Trade) => { if (t.status !== "open") throw new GameError("This offer isn't open anymore."); };
  const tell = (userId: string, title: string, body: string) => notify([userId], { title, body, url: `/leagues/${league.id}/drivers/moves`, tag: `trade-${league.id}` });
  if (!accept) {
    await db.transaction(async (tx) => { open(await holdTrade(tx, league, tradeId)); await setStatus(tx, tradeId, "declined"); });
    return tell(from.userId, "Trade declined", `${to.name} turned down your offer.`);
  }
  const rules = await openForTrades(league, [found.fromTeamId, teamId]);
  await refuseLate(league);
  const review = rules.review === "commissioner" && ![from, to].some((t) => t.userId === league.commissionerId);
  if (!review && (await rostersFrozen(league))) throw new GameError(FROZEN);
  const nameOf = await driverNames([...found.gives, ...found.gets]);
  await db.transaction(async (tx) => {
    await lockTeams(tx, league, [found.fromTeamId, teamId]);
    const trade = await holdTrade(tx, league, tradeId);
    open(trade);
    if (!review) return carryOut(tx, league, trade, nameOf);
    await checkTrade(tx, league, trade, nameOf);
    await setStatus(tx, tradeId, "accepted");
  });
  await tell(from.userId, review ? "Trade accepted, waiting for the commissioner" : "Trade accepted", describe(found, from.name, to.name, nameOf));
  if (review) await tell(league.commissionerId, `A trade in ${league.name} needs your approval`, describe(found, from.name, to.name, nameOf));
}

export async function cancelTrade(league: League, teamId: string, tradeId: string) {
  await db.transaction(async (tx) => {
    const trade = await holdTrade(tx, league, tradeId);
    if (trade.fromTeamId !== teamId) throw new GameError("Only the team that made this offer can take it back.");
    if (trade.status !== "open") throw new GameError("This offer isn't open anymore.");
    await setStatus(tx, tradeId, "cancelled");
  });
}

/** Commissioner only. */
export async function reviewTrade(league: League, tradeId: string, approve: boolean) {
  const found = await findTrade(league, tradeId);
  const waiting = (t: Trade) => { if (t.status !== "accepted") throw new GameError("This trade isn't waiting for approval."); };
  const nameOf = await driverNames([...found.gives, ...found.gets]);
  if (approve) {
    await openForTrades(league, [found.fromTeamId, found.toTeamId]);
    if (await rostersFrozen(league)) throw new GameError(`${FROZEN} Approve it once the race starts.`);
  }
  await db.transaction(async (tx) => {
    await lockTeams(tx, league, [found.fromTeamId, found.toTeamId]);
    const trade = await holdTrade(tx, league, tradeId);
    waiting(trade);
    if (approve) return carryOut(tx, league, trade, nameOf);
    await setStatus(tx, tradeId, "vetoed");
  });
  const people = await db.select({ userId: teams.userId }).from(teams).where(inArray(teams.id, [found.fromTeamId, found.toTeamId]));
  await notify(people.map((p) => p.userId), { title: approve ? "Trade approved" : "Trade turned down", body: approve ? "Your new drivers are on your roster." : "The commissioner turned down your trade.", url: `/leagues/${league.id}/drivers/moves`, tag: `trade-${league.id}` });
}

/**
 * Trades this manager may know about: their own, and other teams' once both sides have agreed. Offers between two other
 * teams stay between them, even for the commissioner.
 */
export async function getTrades(league: League, teamId: string): Promise<Trade[]> {
  if (!tradeRules(league.format, league.settings)) return [];
  return db
    .select()
    .from(trades)
    .where(and(eq(trades.leagueId, league.id), or(eq(trades.fromTeamId, teamId), eq(trades.toTeamId, teamId), inArray(trades.status, ["accepted", "done"]))))
    // Whatever is still waiting comes first, so it can't fall off the end.
    .orderBy(desc(sql`${trades.status} in ('open', 'accepted')`), desc(trades.updatedAt))
    .limit(60);
}

/** Trades that can't move until this person does something. */
export async function countWaiting(league: League, teamId: string, isCommissioner: boolean): Promise<{ offers: number; approvals: number }> {
  const all = await getTrades(league, teamId);
  return {
    offers: all.filter((t) => t.status === "open" && t.toTeamId === teamId).length,
    approvals: isCommissioner ? all.filter((t) => t.status === "accepted").length : 0,
  };
}
