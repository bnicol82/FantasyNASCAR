import { and, asc, eq, isNull, lte } from "drizzle-orm";
import { db, draftPicks, draftQueues, drafts, leagues, lineups, races, raceEntries, rosterDrivers, teams, type Tx } from "@/lib/db";
import { autoPick, shuffle, teamOnClock, totalPicks, weeklyOrder } from "@/lib/game/draft";
import { defaultLineup } from "@/lib/game/lineup";
import { locksAt } from "@/lib/game/race-window";
import { lateRules, rosterSize } from "@/lib/game/settings";
import { getChopped } from "./chops";
import { GameError, type League } from "./leagues";
import { getDriverPool, getPointsRaces, type Race } from "./races";
import { getLeagueScores } from "./scores";

export type Draft = typeof drafts.$inferSelect;
export const MIN_TEAMS = 2;

/** Drivers that can be drafted, best first. For a weekly draft that means the entry list once it's out. */
export async function draftPool(league: League, raceId: number | null): Promise<number[]> {
  const ranked = (await getDriverPool(league.seriesId, league.season)).drivers.map((d) => d.id);
  if (raceId == null) return ranked;
  const entered = await db.select({ id: raceEntries.driverId }).from(raceEntries).where(eq(raceEntries.raceId, raceId));
  if (!entered.length) return ranked;
  const ids = new Set(entered.map((e) => e.id));
  return [...ranked.filter((id) => ids.has(id)), ...[...ids].filter((id) => !ranked.includes(id))];
}

/** The draft managers care about now: the season draft, or the one for the next race. */
export async function getCurrentDraft(league: League): Promise<Draft | null> {
  if (league.format === "season_draft") {
    return (await db.query.drafts.findFirst({ where: and(eq(drafts.leagueId, league.id), isNull(drafts.raceId)) })) ?? null;
  }
  if (league.format !== "weekly_draft") return null;
  const now = new Date();
  const next = (await getPointsRaces(league.seriesId, league.season)).find((r) => r.week! >= league.startWeek && r.status === "scheduled" && r.scheduledAt > now);
  if (!next || (await getChopped(league))?.champion) return null;
  return ensureWeeklyDraft(league, next);
}

/** A weekly draft has to be over before its lineups lock. */
const draftCloses = (league: League, race: Pick<Race, "scheduledAt" | "qualifyingAt">) => locksAt(race, lateRules(league.settings) !== null);

async function ensureWeeklyDraft(league: League, race: Pick<Race, "id" | "scheduledAt" | "qualifyingAt">): Promise<Draft> {
  const opens = new Date(draftCloses(league, race).getTime() - league.settings.draft.hoursBeforeRace * 3600_000);
  const upcoming = opens > new Date();
  const find = () => db.query.drafts.findFirst({ where: and(eq(drafts.leagueId, league.id), eq(drafts.raceId, race.id)) });
  let draft = await find();
  if (!draft) {
    await db
      .insert(drafts)
      .values({
        leagueId: league.id, raceId: race.id, rounds: rosterSize(league.format, league.settings),
        // The usual opening time has passed (a league created on race weekend), so the commissioner starts it.
        scheduledAt: upcoming ? opens : null,
      })
      .onConflictDoNothing();
    draft = (await find())!;
  } else if (draft.status === "scheduled" && upcoming && draft.scheduledAt?.getTime() !== opens.getTime()) {
    [draft] = await db.update(drafts).set({ scheduledAt: opens }).where(eq(drafts.id, draft.id)).returning();
  }
  return draft!;
}

type Context = {
  league: League; pool: number[]; order: string[];
  /** Everyone in the league, drafting or not. */
  members: number;
};

async function buildContext(league: League, draft: Draft): Promise<Context> {
  const [pool, everyone, chopped] = await Promise.all([
    draftPool(league, draft.raceId),
    db.select({ id: teams.id }).from(teams).where(eq(teams.leagueId, league.id)).orderBy(asc(teams.createdAt), asc(teams.id)),
    getChopped(league),
  ]);
  const gone = new Set(chopped?.teams.filter((t) => t.state === "out").map((t) => t.teamId));
  const members = everyone.filter((m) => !gone.has(m.id));
  let order = draft.order;
  if (draft.status === "scheduled") {
    const teamIds = members.map((m) => m.id);
    const preset = draft.order.length === teamIds.length && teamIds.every((id) => draft.order.includes(id));
    if (!preset) {
      if (draft.raceId == null) order = shuffle(teamIds);
      else {
        const { standings, races: scored } = await getLeagueScores(league.id);
        const earlier = await db.select({ id: drafts.id }).from(drafts).where(and(eq(drafts.leagueId, league.id), eq(drafts.status, "complete")));
        order = weeklyOrder(league.settings.draft.order, {
          teamsByJoinDate: teamIds, standingsBestFirst: standings.map((s) => s.teamId).filter((id) => teamIds.includes(id)), anyScored: scored.some((r) => r.status === "final"), draftNumber: earlier.length,
        });
      }
    }
  }
  return { league, pool, order, members: everyone.length };
}

const lockDraft = async (tx: Tx, id: string) => (await tx.select().from(drafts).where(eq(drafts.id, id)).for("update"))[0]!;

async function start(tx: Tx, draft: Draft, ctx: Context, at: Date): Promise<Draft> {
  // Joining takes the same lock, so nobody can slip in between working out the order and starting.
  await tx.select({ id: leagues.id }).from(leagues).where(eq(leagues.id, draft.leagueId)).for("update");
  const members = await tx.select({ id: teams.id }).from(teams).where(eq(teams.leagueId, draft.leagueId));
  if (members.length !== ctx.members) throw new GameError("A team just joined or left. Try starting again.");
  const rounds = Math.min(draft.rounds, Math.floor(ctx.pool.length / ctx.order.length));
  if (rounds < 1) throw new GameError("There aren't enough drivers for this many teams.");
  const [started] = await tx
    .update(drafts)
    .set({ status: "live", order: ctx.order, rounds, currentPick: 1, deadline: new Date(at.getTime() + ctx.league.settings.draft.pickSeconds * 1000) })
    .where(eq(drafts.id, draft.id))
    .returning();
  return started!;
}

/** Record a pick and move the clock. `from` is when the next team's clock starts. */
async function record(tx: Tx, draft: Draft, ctx: Context, driverId: number, auto: boolean, from: Date): Promise<Draft> {
  const { teamId } = teamOnClock(draft.order, draft.currentPick);
  await tx.insert(draftPicks).values({ draftId: draft.id, pick: draft.currentPick, teamId, driverId, auto });
  if (draft.raceId == null) await tx.insert(rosterDrivers).values({ leagueId: draft.leagueId, driverId, teamId, viaDraft: true });
  const finished = draft.currentPick >= totalPicks(draft.order.length, draft.rounds);
  const [next] = await tx
    .update(drafts)
    .set(
      finished
        ? { status: "complete", deadline: null, completedAt: new Date() }
        : { currentPick: draft.currentPick + 1, deadline: new Date(from.getTime() + ctx.league.settings.draft.pickSeconds * 1000) },
    )
    .where(eq(drafts.id, draft.id))
    .returning();
  if (finished && draft.raceId != null) await fillWeeklyLineups(tx, draft.id, draft.raceId, ctx.league);
  return next!;
}

/** After a weekly draft, early picks start and the last ones go to the garage. Managers can change it until the race. */
async function fillWeeklyLineups(tx: Tx, draftId: string, raceId: number, league: League) {
  const picks = await tx.select().from(draftPicks).where(eq(draftPicks.draftId, draftId)).orderBy(asc(draftPicks.pick));
  for (const [teamId, mine] of Map.groupBy(picks, (p) => p.teamId)) {
    const owned = mine.map((p) => p.driverId);
    const lineup = defaultLineup({
      format: league.format, previous: null, owned, ctx: { settings: league.settings, eligible: new Set(owned), startsUsed: new Map() },
    });
    if (lineup) await tx.insert(lineups).values({ teamId, raceId, ...lineup, auto: true }).onConflictDoNothing();
  }
}

async function autoPickOne(tx: Tx, draft: Draft, ctx: Context, from: Date): Promise<Draft> {
  const { teamId } = teamOnClock(draft.order, draft.currentPick);
  const taken = new Set((await tx.select({ id: draftPicks.driverId }).from(draftPicks).where(eq(draftPicks.draftId, draft.id))).map((p) => p.id));
  const queue = await tx.query.draftQueues.findFirst({ where: and(eq(draftQueues.draftId, draft.id), eq(draftQueues.teamId, teamId)) });
  const driverId = autoPick(queue?.driverIds ?? [], ctx.pool, taken);
  if (driverId == null) throw new GameError("There are no drivers left to pick.");
  return record(tx, draft, ctx, driverId, true, from);
}

/**
 * Bring a draft up to the present. There is no server ticking in the background: whoever looks next plays out
 * any clocks that have run down, each from the moment the previous one ended, so the result is the same as if
 * something had been watching all along.
 */
export async function tickDraft(league: League, draft: Draft, now = new Date()): Promise<Draft> {
  const race = draft.raceId == null ? null : await db.query.races.findFirst({ where: eq(races.id, draft.raceId) });
  /** Out of time, so the picks that are left get made at once. */
  const over = race != null && draftCloses(league, race) <= now;
  const due =
    draft.status === "scheduled" ? (draft.scheduledAt != null && draft.scheduledAt <= now) || over
    : draft.status === "live" ? (draft.deadline != null && draft.deadline <= now) || over
    : draft.status === "paused" ? over
    : false;
  if (!due) return draft;

  const ctx = await buildContext(league, draft);
  return db.transaction(async (tx) => {
    let d = await lockDraft(tx, draft.id);
    if (d.status === "scheduled") {
      if (ctx.order.length < MIN_TEAMS) {
        // Nobody to draft against yet. Clear the time so a late joiner doesn't trigger an instant auto-draft.
        if (d.scheduledAt) [d] = (await tx.update(drafts).set({ scheduledAt: null }).where(eq(drafts.id, d.id)).returning()) as [Draft];
        return d;
      }
      const wasDue = d.scheduledAt != null && d.scheduledAt <= now;
      if (!wasDue && !over) return d;
      d = await start(tx, d, ctx, d.scheduledAt ?? now);
    }
    if (d.status === "paused" && over) d = { ...d, status: "live", deadline: now };
    while (d.status === "live" && (over || (d.deadline && d.deadline <= now))) {
      d = await autoPickOne(tx, d, ctx, d.deadline ?? now);
    }
    return d;
  });
}

export async function startDraft(league: League, draft: Draft): Promise<Draft> {
  const ctx = await buildContext(league, draft);
  return db.transaction(async (tx) => {
    const d = await lockDraft(tx, draft.id);
    if (d.status !== "scheduled") throw new GameError("This draft has already started.");
    if (ctx.order.length < MIN_TEAMS) throw new GameError("You need at least two teams to draft. Share your invite link first.");
    return start(tx, d, ctx, new Date());
  });
}

export async function makePick(league: League, draftId: string, teamId: string, driverId: number): Promise<Draft> {
  const current = await db.query.drafts.findFirst({ where: and(eq(drafts.id, draftId), eq(drafts.leagueId, league.id)) });
  if (!current) throw new GameError("That draft doesn't exist.");
  const ticked = await tickDraft(league, current);
  const ctx = await buildContext(league, ticked);
  return db.transaction(async (tx) => {
    const d = await lockDraft(tx, draftId);
    if (d.status !== "live") throw new GameError(d.status === "paused" ? "The draft is paused." : "The draft isn't running.");
    if (teamOnClock(d.order, d.currentPick).teamId !== teamId) throw new GameError("It isn't your turn to pick.");
    if (d.deadline && d.deadline <= new Date()) throw new GameError("Your time ran out on that pick.");
    if (!ctx.pool.includes(driverId)) throw new GameError("That driver isn't in this draft.");
    const taken = await tx.query.draftPicks.findFirst({ where: and(eq(draftPicks.draftId, draftId), eq(draftPicks.driverId, driverId)) });
    if (taken) throw new GameError("That driver was just taken.");
    return record(tx, d, ctx, driverId, false, new Date());
  });
}

export type CommissionerDraftAction = "start" | "pause" | "resume" | "autopick" | "shuffle";

export async function commissionerDraftAction(league: League, draftId: string, action: CommissionerDraftAction): Promise<Draft> {
  const found = await db.query.drafts.findFirst({ where: and(eq(drafts.id, draftId), eq(drafts.leagueId, league.id)) });
  if (!found) throw new GameError("That draft doesn't exist.");
  const draft = await tickDraft(league, found);
  if (action === "start") return startDraft(league, draft);
  const ctx = await buildContext(league, draft);
  return db.transaction(async (tx) => {
    const d = await lockDraft(tx, draftId);
    const set = async (values: Partial<Draft>) => (await tx.update(drafts).set(values).where(eq(drafts.id, d.id)).returning())[0]!;
    if (action === "shuffle") {
      if (d.status !== "scheduled") throw new GameError("The order can't change once the draft starts.");
      const ids = (await tx.select({ id: teams.id }).from(teams).where(eq(teams.leagueId, league.id))).map((t) => t.id);
      return set({ order: shuffle(ids) });
    }
    if (action === "pause") {
      if (d.status !== "live") throw new GameError("The draft isn't running.");
      return set({ status: "paused", deadline: null });
    }
    if (action === "resume") {
      if (d.status !== "paused") throw new GameError("The draft isn't paused.");
      return set({ status: "live", deadline: new Date(Date.now() + league.settings.draft.pickSeconds * 1000) });
    }
    if (d.status !== "live") throw new GameError("The draft isn't running.");
    return autoPickOne(tx, d, ctx, new Date());
  });
}

export async function getDraftState(league: League, draft: Draft, teamId: string) {
  const [picks, queue] = await Promise.all([
    db.select().from(draftPicks).where(eq(draftPicks.draftId, draft.id)).orderBy(asc(draftPicks.pick)),
    db.query.draftQueues.findFirst({ where: and(eq(draftQueues.draftId, draft.id), eq(draftQueues.teamId, teamId)) }),
  ]);
  return {
    id: draft.id,
    raceId: draft.raceId,
    status: draft.status,
    scheduledAt: draft.scheduledAt?.toISOString() ?? null,
    order: draft.order,
    rounds: draft.rounds,
    currentPick: draft.currentPick,
    onClock: draft.status === "live" || draft.status === "paused" ? teamOnClock(draft.order, draft.currentPick).teamId : null,
    deadline: draft.deadline?.toISOString() ?? null,
    pickSeconds: league.settings.draft.pickSeconds,
    /** Lets the browser correct for a clock that's a few seconds off. */
    serverNow: new Date().toISOString(),
    picks: picks.map(({ pick, teamId, driverId, auto }) => ({ pick, teamId, driverId, auto })),
    queue: queue?.driverIds ?? [],
  };
}
export type DraftState = Awaited<ReturnType<typeof getDraftState>>;

/** Weekly drafts whose race has started and still need finishing. */
export const overdueWeeklyDrafts = (leagueId: string) =>
  db
    .select({ draft: drafts })
    .from(drafts)
    .innerJoin(races, eq(races.id, drafts.raceId))
    .where(and(eq(drafts.leagueId, leagueId), lte(races.scheduledAt, new Date())))
    .then((rows) => rows.map((r) => r.draft).filter((d) => d.status !== "complete"));
