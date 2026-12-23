import { and, asc, count, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, ne, or, sql, sum } from "drizzle-orm";
import { encodeMentions, mentions, plainText, whatItIs, type ChatAlerts, type REACTIONS } from "@/lib/chat";
import { chatPictures, chatReactions, chatVotes, db, leagueMessages, teams, type Conn } from "@/lib/db";
import type { Media } from "@/lib/klipy";
import { GameError, type League, type Team } from "./leagues";
import { notify } from "./push";
import { redraw } from "./teams";

/** Messages a team can send in a minute. */
const PER_MINUTE = 10;
/** Different reactions one team can put on a message. */
const PER_MESSAGE = 5;

/** Something the whole league should know about, shown in the chat. */
export const postNews = (conn: Conn, leagueId: string, body: string) => conn.insert(leagueMessages).values({ leagueId, news: true, body });

/** The league's messages, for making sure nobody reaches into another league's chat. */
const inLeague = (league: Pick<League, "id">, id: number) => and(eq(leagueMessages.id, id), eq(leagueMessages.leagueId, league.id));

/* ---------- writing ---------- */

export type Draft = { body: string; key?: string; replyTo?: number | null; pictures?: string[]; media?: Media | null; poll?: string[] | null };

/** Returns the new message's id. Sending the same key twice posts it once. */
export async function sendMessage(league: League, teamId: string, draft: Draft): Promise<number> {
  const { key, replyTo, pictures = [], media = null, poll = null } = draft;
  if (!draft.body && !pictures.length && !media) throw new GameError("Write something first.");
  const names = await db.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.leagueId, league.id));
  return db.transaction(async (tx) => {
    // Counting and sending under one lock, so a burst can't slip past the limit.
    await tx.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId)).for("update");
    if (key) {
      const [sent] = await tx.select({ id: leagueMessages.id }).from(leagueMessages).where(and(eq(leagueMessages.key, key), eq(leagueMessages.teamId, teamId)));
      if (sent) return sent.id;
    }
    const [recent] = await tx.select({ n: count() }).from(leagueMessages).where(and(eq(leagueMessages.teamId, teamId), gte(leagueMessages.createdAt, new Date(Date.now() - 60_000))));
    if (recent!.n >= PER_MINUTE) throw new GameError("That's a lot of messages at once. Wait a minute and try again.");
    // Deleted while the answer was being written: the answer still goes out, on its own.
    const [answers] = replyTo ? await tx.select({ id: leagueMessages.id }).from(leagueMessages).where(inLeague(league, replyTo)) : [];
    const [sent] = await tx.insert(leagueMessages).values({ leagueId: league.id, teamId, key, body: encodeMentions(draft.body, names), replyTo: answers?.id, media, poll }).returning({ id: leagueMessages.id });
    for (const [position, id] of pictures.entries()) {
      const added = await tx.update(chatPictures).set({ messageId: sent!.id, position }).where(and(eq(chatPictures.id, id), eq(chatPictures.teamId, teamId), eq(chatPictures.leagueId, league.id), isNull(chatPictures.messageId))).returning({ id: chatPictures.id });
      if (!added.length) throw new GameError("One of those pictures is gone. Add it again.");
    }
    await tx.update(teams).set({ chatSeen: sent!.id, typingAt: null }).where(eq(teams.id, teamId));
    return sent!.id;
  });
}

/** Managers can reword their own messages. A poll's question stays as it was when people voted. */
export async function editMessage(league: League, teamId: string, id: number, body: string) {
  const names = await db.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.leagueId, league.id));
  const mine = and(inLeague(league, id), eq(leagueMessages.teamId, teamId), eq(leagueMessages.news, false), isNull(leagueMessages.poll));
  const hasMore = or(isNotNull(leagueMessages.media), sql`exists (select 1 from ${chatPictures} where ${chatPictures.messageId} = ${leagueMessages.id})`);
  const changed = await db.update(leagueMessages).set({ body: encodeMentions(body, names), editedAt: new Date() }).where(and(mine, body ? undefined : hasMore)).returning({ id: leagueMessages.id });
  if (!changed.length) throw new GameError(body ? "That message can't be changed." : "Write something, or delete the message instead.");
}

/** Managers can take back their own messages, and the commissioner can remove anyone's. */
export async function deleteMessage(league: League, teamId: string, isCommissioner: boolean, id: number) {
  const gone = await db
    .delete(leagueMessages)
    .where(and(inLeague(league, id), eq(leagueMessages.news, false), isCommissioner ? undefined : eq(leagueMessages.teamId, teamId)))
    .returning({ id: leagueMessages.id });
  if (!gone.length) throw new GameError("That message can't be deleted.");
}

/** Adds the reaction, or takes it away. Saying which one means a double tap can't undo itself. */
export async function react(league: League, teamId: string, id: number, emoji: (typeof REACTIONS)[number], on: boolean) {
  if (!on) return void (await db.delete(chatReactions).where(and(eq(chatReactions.messageId, id), eq(chatReactions.teamId, teamId), eq(chatReactions.emoji, emoji))));
  const [message] = await db.select({ mine: sql<number>`(select count(*)::int from ${chatReactions} where ${chatReactions.messageId} = ${leagueMessages.id} and ${chatReactions.teamId} = ${teamId})` }).from(leagueMessages).where(inLeague(league, id));
  if (!message) throw new GameError("That message was deleted.");
  if (message.mine >= PER_MESSAGE) throw new GameError(`You can add up to ${PER_MESSAGE} reactions to a message.`);
  await db.insert(chatReactions).values({ messageId: id, teamId, emoji }).onConflictDoNothing();
}

/** Null takes the vote back. */
export async function vote(league: League, teamId: string, id: number, choice: number | null) {
  const [message] = await db.select({ poll: leagueMessages.poll }).from(leagueMessages).where(inLeague(league, id));
  if (!message?.poll) throw new GameError("That poll was deleted.");
  if (choice === null) return void (await db.delete(chatVotes).where(and(eq(chatVotes.messageId, id), eq(chatVotes.teamId, teamId))));
  if (!(choice in message.poll)) throw new GameError("That isn't one of the choices.");
  await db.insert(chatVotes).values({ messageId: id, teamId, choice }).onConflictDoUpdate({ target: [chatVotes.messageId, chatVotes.teamId], set: { choice } });
}

/* ---------- pictures ---------- */

/** The longest side, in pixels. Enough to read a screenshot at full size. */
const PICTURE_SIZE = 1600;
const PER_HOUR = 40;
/** Room for all leagues together. Neon's free plan holds 500 MB, and race data needs some of it. */
const ROOM = 300_000_000;

export async function savePicture(league: League, teamId: string, upload: Buffer) {
  const { data: image, info } = await redraw(upload, (picture) => picture.resize(PICTURE_SIZE, PICTURE_SIZE, { fit: "inside", withoutEnlargement: true }).webp({ quality: 78 }));
  return db.transaction(async (tx) => {
    await tx.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId)).for("update");
    const [recent] = await tx.select({ n: count() }).from(chatPictures).where(and(eq(chatPictures.teamId, teamId), gte(chatPictures.createdAt, new Date(Date.now() - 3600_000))));
    if (recent!.n >= PER_HOUR) throw new GameError("That's a lot of pictures. Wait a while and try again.");
    const [used] = await tx.select({ bytes: sum(chatPictures.bytes) }).from(chatPictures);
    if (Number(used!.bytes) + image.length > ROOM) throw new GameError("There's no room left for pictures. Deleting old messages with pictures makes some.");
    const [saved] = await tx.insert(chatPictures).values({ leagueId: league.id, teamId, image, bytes: image.length, width: info.width, height: info.height }).returning({ id: chatPictures.id, width: chatPictures.width, height: chatPictures.height });
    return saved!;
  });
}

/** Until it's sent, only whoever added a picture can see it. */
export async function getPicture(league: Pick<League, "id">, teamId: string, id: string) {
  const [row] = await db.select({ image: chatPictures.image }).from(chatPictures).where(and(eq(chatPictures.id, id), eq(chatPictures.leagueId, league.id), or(isNotNull(chatPictures.messageId), eq(chatPictures.teamId, teamId))));
  return row?.image ?? null;
}

/** Clears out pictures that were added but never sent. */
export const sweepPictures = () => db.delete(chatPictures).where(and(isNull(chatPictures.messageId), lt(chatPictures.createdAt, new Date(Date.now() - 24 * 3600_000))));

/* ---------- reading ---------- */

/** The latest messages, oldest first. */
export async function getMessages(leagueId: string, show: number) {
  const found = await db.select().from(leagueMessages).where(eq(leagueMessages.leagueId, leagueId)).orderBy(desc(leagueMessages.id)).limit(show + 1);
  const rows = found.slice(0, show).reverse();
  const ids = rows.map((m) => m.id);
  const quotedIds = [...new Set(rows.flatMap((m) => m.replyTo ?? []))];
  const [pictures, reactions, votes, quoted] = await Promise.all([
    db.select({ id: chatPictures.id, messageId: chatPictures.messageId, width: chatPictures.width, height: chatPictures.height }).from(chatPictures).where(inArray(chatPictures.messageId, [...ids, ...quotedIds])).orderBy(asc(chatPictures.position)),
    db.select().from(chatReactions).where(inArray(chatReactions.messageId, ids)).orderBy(asc(chatReactions.createdAt), asc(chatReactions.emoji)),
    db.select().from(chatVotes).where(inArray(chatVotes.messageId, ids)),
    db.select().from(leagueMessages).where(and(eq(leagueMessages.leagueId, leagueId), inArray(leagueMessages.id, quotedIds))),
  ]);
  const picturesOf = Map.groupBy(pictures, (p) => p.messageId!);
  const reactionsOf = Map.groupBy(reactions, (r) => r.messageId);
  const votesOf = Map.groupBy(votes, (v) => v.messageId);
  const quotes = new Map(quoted.map((q) => [q.id, q]));
  const quote = (id: number) => {
    const q = quotes.get(id);
    return q ? { id, teamId: q.teamId, news: q.news, body: q.body.slice(0, 240), kind: whatItIs({ pictures: picturesOf.get(id)?.length ?? 0, media: q.media, poll: !!q.poll }) } : { id, gone: true as const };
  };
  return {
    messages: rows.map((m) => ({
      id: m.id, teamId: m.teamId, news: m.news, body: m.body, at: m.createdAt.toISOString(), key: m.key, edited: m.editedAt !== null, media: m.media,
      reply: m.replyTo ? quote(m.replyTo) : null,
      pictures: (picturesOf.get(m.id) ?? []).map(({ id, width, height }) => ({ id, width, height })),
      reactions: [...Map.groupBy(reactionsOf.get(m.id) ?? [], (r) => r.emoji)].map(([emoji, by]) => ({ emoji, teams: by.map((r) => r.teamId) })),
      poll: m.poll && { choices: m.poll, votes: (votesOf.get(m.id) ?? []).map(({ teamId, choice }) => ({ teamId, choice })) },
    })),
    more: found.length > show,
  };
}
export type ChatMessage = Awaited<ReturnType<typeof getMessages>>["messages"][number];

/** Someone counts as typing for this long after a key press. */
const TYPING_MS = 7000;

/** The messages, with how far each team has read and who's writing something. */
export async function getChat(leagueId: string, show: number) {
  const [page, people] = await Promise.all([
    getMessages(leagueId, show),
    db.select({ id: teams.id, seen: teams.chatSeen, typing: sql<boolean>`coalesce(${teams.typingAt} > now() - ${`${TYPING_MS} milliseconds`}::interval, false)` }).from(teams).where(eq(teams.leagueId, leagueId)),
  ]);
  return { ...page, seen: Object.fromEntries(people.map((p) => [p.id, p.seen])), typing: people.filter((p) => p.typing).map((p) => p.id) };
}
export type ChatPage = Awaited<ReturnType<typeof getChat>>;

export const setTyping = (teamId: string) => db.update(teams).set({ typingAt: new Date() }).where(eq(teams.id, teamId));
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

/* ---------- notifications ---------- */

export const setChatAlerts = (teamId: string, chatAlerts: ChatAlerts) => db.update(teams).set({ chatAlerts }).where(eq(teams.id, teamId));

/** Tells whoever was mentioned or answered, and anyone who wants to hear about every message. */
export async function alertChat(league: League, id: number): Promise<{ sent: number; failed: number }> {
  const [all, [message], [answered], [pictures]] = await Promise.all([
    db.select().from(teams).where(eq(teams.leagueId, league.id)),
    db.select().from(leagueMessages).where(inLeague(league, id)),
    db.select({ teamId: leagueMessages.teamId }).from(leagueMessages).where(eq(leagueMessages.id, sql`(select ${leagueMessages.replyTo} from ${leagueMessages} where ${leagueMessages.id} = ${id})`)),
    db.select({ n: count() }).from(chatPictures).where(eq(chatPictures.messageId, id)),
  ]);
  const from = all.find((t) => t.id === message?.teamId);
  if (!message || !from) return { sent: 0, failed: 0 };
  const named = mentions(message.body);
  const wants = (t: (typeof all)[number]) => t.chatAlerts === "all" || (t.chatAlerts === "mentions" && (named.everyone || named.teams.includes(t.id) || answered?.teamId === t.id));
  const nameOf = (teamId: string) => all.find((t) => t.id === teamId)?.name;
  const text = plainText(message.body, nameOf) || whatItIs({ pictures: pictures!.n, media: message.media, poll: !!message.poll });
  return notify(all.filter((t) => t.id !== from.id && wants(t)).map((t) => t.userId), {
    title: `${from.name} in ${league.name}`, body: text.length > 180 ? `${text.slice(0, 179)}…` : text, url: `/leagues/${league.id}/chat`, tag: `chat-${league.id}`,
  });
}
