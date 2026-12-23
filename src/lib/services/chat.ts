import { and, count, desc, eq, gt, gte, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db, leagueMessages, teams, type Conn } from "@/lib/db";
import { GameError, type League, type Team } from "./leagues";

export const MESSAGE_LIMIT = 1000;
/** Messages a team can send in a minute. */
const PER_MINUTE = 10;

/** Something the whole league should know about, shown in the chat. */
export const postNews = (conn: Conn, leagueId: string, body: string) => conn.insert(leagueMessages).values({ leagueId, news: true, body });

export async function sendMessage(league: League, teamId: string, body: string) {
  await db.transaction(async (tx) => {
    // Counting and sending under one lock, so a burst can't slip past the limit.
    await tx.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId)).for("update");
    const [recent] = await tx.select({ n: count() }).from(leagueMessages).where(and(eq(leagueMessages.teamId, teamId), gte(leagueMessages.createdAt, new Date(Date.now() - 60_000))));
    if (recent!.n >= PER_MINUTE) throw new GameError("That's a lot of messages at once. Wait a minute and try again.");
    const [sent] = await tx.insert(leagueMessages).values({ leagueId: league.id, teamId, body }).returning({ id: leagueMessages.id });
    await tx.update(teams).set({ chatSeen: sent!.id }).where(eq(teams.id, teamId));
  });
}

/** Managers can take back their own messages, and the commissioner can remove anyone's. */
export async function deleteMessage(league: League, teamId: string, isCommissioner: boolean, id: number) {
  const gone = await db
    .delete(leagueMessages)
    .where(and(eq(leagueMessages.id, id), eq(leagueMessages.leagueId, league.id), eq(leagueMessages.news, false), isCommissioner ? undefined : eq(leagueMessages.teamId, teamId)))
    .returning({ id: leagueMessages.id });
  if (!gone.length) throw new GameError("That message can't be deleted.");
}

/** The latest messages, oldest first. */
export async function getMessages(leagueId: string, show: number) {
  const rows = await db.select().from(leagueMessages).where(eq(leagueMessages.leagueId, leagueId)).orderBy(desc(leagueMessages.id)).limit(show + 1);
  return {
    messages: rows.slice(0, show).reverse().map((m) => ({ id: m.id, teamId: m.teamId, news: m.news, body: m.body, at: m.createdAt.toISOString() })),
    more: rows.length > show,
  };
}
export type ChatPage = Awaited<ReturnType<typeof getMessages>>;

export const markSeen = (teamId: string, messageId: number) => db.update(teams).set({ chatSeen: messageId }).where(and(eq(teams.id, teamId), lt(teams.chatSeen, messageId)));

/** Messages from other people since this team last looked. What was said before they joined doesn't count. */
export async function countUnread(team: Pick<Team, "id" | "leagueId" | "createdAt">): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(leagueMessages)
    .where(
      and(
        eq(leagueMessages.leagueId, team.leagueId),
        // Read afresh, because the team in hand may be from before they opened the chat.
        gt(leagueMessages.id, sql`(select ${teams.chatSeen} from ${teams} where ${teams.id} = ${team.id})`),
        gte(leagueMessages.createdAt, team.createdAt),
        or(isNull(leagueMessages.teamId), ne(leagueMessages.teamId, team.id)),
      ),
    );
  return row!.n;
}
