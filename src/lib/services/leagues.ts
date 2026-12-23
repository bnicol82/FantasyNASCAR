import { and, asc, count, eq, inArray, lte, sql } from "drizzle-orm";
import { randomInt } from "node:crypto";
import { notFound } from "next/navigation";
import { cache } from "react";
import { requireUser } from "@/lib/auth";
import { db, drafts, leagues, races, teams, user, type Conn } from "@/lib/db";
import type { Scoring } from "@/lib/game/scoring";
import { chopRules, rosterSize, type LeagueFormat, type LeagueSettings } from "@/lib/game/settings";
import { getPointsRaces } from "./races";

export type League = typeof leagues.$inferSelect;
export type Team = typeof teams.$inferSelect & { managerName: string };

/** Shown to the user as is. Anything else that goes wrong is reported as an unexpected error. */
export class GameError extends Error {}

export const getLeague = cache(async (id: string) =>
  /^[0-9a-f-]{36}$/i.test(id) ? ((await db.query.leagues.findFirst({ where: eq(leagues.id, id) })) ?? null) : null,
);

export const getTeams = cache(async (leagueId: string): Promise<Team[]> => {
  const rows = await db
    .select({ team: teams, managerName: user.name })
    .from(teams)
    .innerJoin(user, eq(user.id, teams.userId))
    .where(eq(teams.leagueId, leagueId))
    .orderBy(asc(teams.createdAt), asc(teams.id));
  return rows.map((r) => ({ ...r.team, managerName: r.managerName }));
});

/** Loads a league for a member. Anyone else gets a 404, so league ids don't leak which leagues exist. */
export const requireMember = cache(async (leagueId: string) => {
  const me = await requireUser(`/leagues/${leagueId}`);
  const league = await getLeague(leagueId);
  if (!league) notFound();
  const all = await getTeams(leagueId);
  const team = all.find((t) => t.userId === me.id);
  if (!team) notFound();
  return { user: me, league, teams: all, team, isCommissioner: league.commissionerId === me.id };
});

export async function getMyLeagues(userId: string) {
  const mine = await db
    .select({ league: leagues, team: teams })
    .from(teams)
    .innerJoin(leagues, eq(leagues.id, teams.leagueId))
    .where(eq(teams.userId, userId))
    .orderBy(asc(leagues.createdAt));
  if (!mine.length) return [];
  const sizes = await db
    .select({ leagueId: teams.leagueId, n: count() })
    .from(teams)
    .where(inArray(teams.leagueId, mine.map((m) => m.league.id)))
    .groupBy(teams.leagueId);
  const byId = new Map(sizes.map((s) => [s.leagueId, s.n]));
  return mine.map((m) => ({ ...m, teamCount: byId.get(m.league.id) ?? 1 }));
}

// No 0/O or 1/I/L, so codes survive being read aloud.
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const inviteCode = () => Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");

export type NewLeague = {
  name: string;
  teamName: string;
  seriesId: number;
  season: number;
  format: LeagueFormat;
  settings: LeagueSettings;
  scoring: Scoring;
  maxTeams: number;
  draftAt: Date | null;
};

export async function createLeague(userId: string, input: NewLeague): Promise<string> {
  const upcoming = (await getPointsRaces(input.seriesId, input.season)).filter((r) => r.status === "scheduled" && r.scheduledAt > new Date());
  if (!upcoming.length) throw new GameError("That season has no races left. Pick a season with upcoming races.");
  if (input.format === "season_draft" && input.draftAt && input.draftAt < new Date()) {
    throw new GameError("Pick a draft time in the future, or leave it blank and start the draft yourself.");
  }
  return db.transaction(async (tx) => {
    const [league] = await tx
      .insert(leagues)
      .values({
        name: input.name, seriesId: input.seriesId, season: input.season, format: input.format, settings: input.settings,
        scoring: input.scoring, maxTeams: input.maxTeams, commissionerId: userId, inviteCode: inviteCode(), startWeek: upcoming[0]!.week!,
      })
      .returning({ id: leagues.id });
    await tx.insert(teams).values({ leagueId: league!.id, userId, name: input.teamName });
    if (input.format === "season_draft") {
      await tx.insert(drafts).values({ leagueId: league!.id, scheduledAt: input.draftAt, rounds: rosterSize(input.format, input.settings) });
    }
    return league!.id;
  });
}

/** Rules are fixed once they could have affected a result: the first race has started or a draft has begun. */
export async function rulesLocked(league: League, conn: Conn = db): Promise<string | null> {
  const [started] = await conn
    .select({ id: races.id })
    .from(races)
    .where(and(eq(races.seriesId, league.seriesId), eq(races.season, league.season), sql`${races.week} >= ${league.startWeek}`, lte(races.scheduledAt, new Date())))
    .limit(1);
  if (started) return "Rules are locked because the league's first race has started.";
  const [drafted] = await conn
    .select({ id: drafts.id })
    .from(drafts)
    .where(and(eq(drafts.leagueId, league.id), sql`${drafts.status} <> 'scheduled'`))
    .limit(1);
  return drafted ? "Rules are locked because a draft has started." : null;
}

export const getInvite = cache(async (code: string) => {
  const league = await db.query.leagues.findFirst({ where: eq(leagues.inviteCode, code.trim().toUpperCase()) });
  if (!league) return null;
  return { league, teams: await getTeams(league.id) };
});

export async function joinLeague(userId: string, code: string, teamName: string): Promise<string> {
  const invite = await getInvite(code);
  if (!invite) throw new GameError("That invite code doesn't match a league. Check it with your commissioner.");
  const leagueId = invite.league.id;
  return db.transaction(async (tx) => {
    // Lock the league so two people can't take the last spot, or join while the draft is starting.
    const [league] = await tx.select().from(leagues).where(eq(leagues.id, leagueId)).for("update");
    const members = await tx.select({ userId: teams.userId }).from(teams).where(eq(teams.leagueId, leagueId));
    if (members.some((m) => m.userId === userId)) return leagueId;
    if (members.length >= league!.maxTeams) throw new GameError("This league is full.");
    if (league!.format === "season_draft") {
      const draft = await tx.query.drafts.findFirst({ where: eq(drafts.leagueId, leagueId) });
      if (draft && draft.status !== "scheduled") throw new GameError("This league has already drafted, so it can't take new teams.");
    }
    if (chopRules(league!.settings) && (await rulesLocked(league!, tx))) throw new GameError("This chopped league is already under way, so it can't take new teams.");
    await tx.insert(teams).values({ leagueId, userId, name: teamName });
    return leagueId;
  });
}
