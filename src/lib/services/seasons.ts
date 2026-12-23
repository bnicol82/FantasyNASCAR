import { and, asc, eq, gt, isNotNull } from "drizzle-orm";
import { db, drafts, leagues, races, teamLogos, teams } from "@/lib/db";
import { fitSettings, rosterSize, settingsSchema } from "@/lib/game/settings";
import { postNews } from "./chat";
import { GameError, inviteCode, type League } from "./leagues";
import { notify } from "./push";
import { getPointsRaces, seasonOver } from "./races";

/** The first race of the next season NASCAR has a schedule for. */
async function nextOpener(league: Pick<League, "seriesId" | "season">) {
  const [race] = await db
    .select({ season: races.season, week: races.week })
    .from(races)
    .where(and(eq(races.seriesId, league.seriesId), gt(races.season, league.season), isNotNull(races.week), eq(races.status, "scheduled"), gt(races.scheduledAt, new Date())))
    .orderBy(asc(races.season), asc(races.scheduledAt))
    .limit(1);
  return race ? { season: race.season, week: race.week! } : null;
}

const isOver = async (league: League) => seasonOver((await getPointsRaces(league.seriesId, league.season)).filter((r) => r.week! >= league.startWeek));

/** Whether this league's season is done, and what comes after it. */
export async function whatsNext(league: League, userId: string) {
  const over = await isOver(league);
  const [after] = await db
    .select({ id: leagues.id, season: leagues.season, mine: teams.id })
    .from(leagues)
    .leftJoin(teams, and(eq(teams.leagueId, leagues.id), eq(teams.userId, userId)))
    .where(eq(leagues.previousId, league.id));
  return {
    over,
    /** The season to bring it back for, when there is one and nobody has yet. */
    ready: over && !after ? ((await nextOpener(league))?.season ?? null) : null,
    /** Next season's league, once it exists. `mine` is whether this person is in it. */
    after: after ? { id: after.id, season: after.season, mine: after.mine !== null } : null,
  };
}
export type WhatsNext = Awaited<ReturnType<typeof whatsNext>>;

/** Starts the next season with the same rules and the same teams. Doing it twice gives the same league. */
export async function bringBack(league: League): Promise<string> {
  if (!(await isOver(league))) throw new GameError("This season isn't over yet.");
  const opener = await nextOpener(league);
  const { id, isNew, others } = await db.transaction(async (tx) => {
    await tx.select({ id: leagues.id }).from(leagues).where(eq(leagues.id, league.id)).for("update");
    const [made] = await tx.select({ id: leagues.id }).from(leagues).where(eq(leagues.previousId, league.id));
    if (made) return { id: made.id, isNew: false, others: [] };
    if (!opener) throw new GameError("NASCAR hasn't published the next schedule yet. Try again once it's out.");
    // Rules added since the league was made get their defaults.
    const settings = fitSettings(league.format, settingsSchema.parse(league.settings));
    const [next] = await tx
      .insert(leagues)
      .values({
        name: league.name, seriesId: league.seriesId, season: opener.season, startWeek: opener.week, format: league.format, settings, scoring: league.scoring,
        maxTeams: league.maxTeams, commissionerId: league.commissionerId, inviteCode: inviteCode(), previousId: league.id,
      })
      .returning({ id: leagues.id });
    const old = await tx.select({ team: teams, image: teamLogos.image }).from(teams).leftJoin(teamLogos, eq(teamLogos.teamId, teams.id)).where(eq(teams.leagueId, league.id)).orderBy(asc(teams.createdAt), asc(teams.id));
    const now = Date.now();
    for (const [i, { team, image }] of old.entries()) {
      const [copy] = await tx
        .insert(teams)
        // Teams are listed by when they joined, so they keep their order.
        .values({ leagueId: next!.id, userId: team.userId, name: team.name, catchphrase: team.catchphrase, logo: team.logo, chatAlerts: team.chatAlerts, createdAt: new Date(now - (old.length - i) * 1000) })
        .returning({ id: teams.id });
      if (image) await tx.insert(teamLogos).values({ teamId: copy!.id, image });
    }
    if (league.format === "season_draft") await tx.insert(drafts).values({ leagueId: next!.id, rounds: rosterSize(league.format, settings) });
    await postNews(tx, next!.id, `${league.name} is back for ${opener.season}. Everyone's team came along, and the commissioner can change the rules until the first race.`);
    await postNews(tx, league.id, `This league is back for ${opener.season}. You'll find it under My leagues.`);
    return { id: next!.id, isNew: true, others: old.map((o) => o.team.userId).filter((u) => u !== league.commissionerId) };
  });
  if (isNew) await notify(others, { title: `${league.name} is back`, body: `Your team is in for the ${opener!.season} season.`, url: `/leagues/${id}`, tag: `league-${id}` });
  return id;
}

/** Seasons that have been brought back since, for keeping them out of the way. */
export const continuedLeagues = async (userId: string) =>
  new Set((await db.select({ id: leagues.previousId }).from(leagues).innerJoin(teams, eq(teams.leagueId, leagues.id)).where(and(eq(teams.userId, userId), isNotNull(leagues.previousId)))).map((r) => r.id!));
