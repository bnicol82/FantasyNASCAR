import { and, asc, count, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, ne, or, sql, sum } from "drizzle-orm";
import { encodeMentions, mentions, plainText, whatItIs, type ChatAlerts, type REACTIONS } from "@/lib/chat";
import { chatPictures, chatReactions, db, leagueMessages, privateChatMembers, privateChats, teams, type Conn } from "@/lib/db";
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

/* ---------- who can see what ---------- */

/** Where something is said: the league's chat, where `privateChatId` is null, or a conversation between two teams. */
export type Room = { leagueId: string; privateChatId: string | null };
export const leagueRoom = (league: Pick<League, "id">): Room => ({ leagueId: league.id, privateChatId: null });

const inRoom = (room: Room) => and(eq(leagueMessages.leagueId, room.leagueId), room.privateChatId ? eq(leagueMessages.privateChatId, room.privateChatId) : isNull(leagueMessages.privateChatId));

/** Messages this team can see: the league's, and its own private ones. Being the commissioner makes no difference. */
const visibleTo = (league: Pick<League, "id">, teamId: string) =>
  and(
    eq(leagueMessages.leagueId, league.id),
    or(isNull(leagueMessages.privateChatId), inArray(leagueMessages.privateChatId, db.select({ id: privateChats.id }).from(privateChats).where(or(eq(privateChats.firstTeamId, teamId), eq(privateChats.secondTeamId, teamId))))),
  );

const pair = (a: string, b: string) => (a < b ? { firstTeamId: a, secondTeamId: b } : { firstTeamId: b, secondTeamId: a });

/** This team's conversation with another, or null when neither has said anything yet. */
export async function privateRoom(league: Pick<League, "id">, teamId: string, otherId: string): Promise<Room | null> {
  const { firstTeamId, secondTeamId } = pair(teamId, otherId);
  const [chat] = await db.select({ id: privateChats.id }).from(privateChats).where(and(eq(privateChats.leagueId, league.id), eq(privateChats.firstTeamId, firstTeamId), eq(privateChats.secondTeamId, secondTeamId)));
  return chat ? { leagueId: league.id, privateChatId: chat.id } : null;
}

async function openPrivateRoom(league: Pick<League, "id">, teamId: string, otherId: string): Promise<Room> {
  await db.insert(privateChats).values({ leagueId: league.id, ...pair(teamId, otherId) }).onConflictDoNothing();
  const room = await privateRoom(league, teamId, otherId);
  if (!room) throw new GameError("That team isn't in this league anymore.");
  await db.insert(privateChatMembers).values([teamId, otherId].map((id) => ({ chatId: room.privateChatId!, teamId: id }))).onConflictDoNothing();
  return room;
}

/* ---------- writing ---------- */

export type Draft = { body: string; key?: string; replyTo?: number | null; pictures?: string[]; media?: Media | null; /** The team it's for, when it's private. */ to?: string | null };

/** Returns the new message's id. Sending the same key twice posts it once. */
export async function sendMessage(league: League, teamId: string, draft: Draft): Promise<number> {
  const { key, replyTo, pictures = [], media = null, to = null } = draft;
  if (!draft.body && !pictures.length && !media) throw new GameError("Write something first.");
  const everyone = await db.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.leagueId, league.id));
  if (to === teamId || (to && !everyone.some((t) => t.id === to))) throw new GameError("That team isn't in this league anymore.");
  // Made before the lock below. Two managers writing to each other for the first time would otherwise wait on each other.
  const room = to ? await openPrivateRoom(league, teamId, to) : leagueRoom(league);
  const names = to ? everyone.filter((t) => t.id === to || t.id === teamId) : everyone;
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
    const [answers] = replyTo ? await tx.select({ id: leagueMessages.id }).from(leagueMessages).where(and(eq(leagueMessages.id, replyTo), inRoom(room))) : [];
    const [sent] = await tx.insert(leagueMessages).values({ ...room, teamId, key, body: encodeMentions(draft.body, names), replyTo: answers?.id, media }).returning({ id: leagueMessages.id });
    for (const [position, id] of pictures.entries()) {
      const added = await tx.update(chatPictures).set({ messageId: sent!.id, position }).where(and(eq(chatPictures.id, id), eq(chatPictures.teamId, teamId), eq(chatPictures.leagueId, league.id), isNull(chatPictures.messageId))).returning({ id: chatPictures.id });
      if (!added.length) throw new GameError("One of those pictures is gone. Add it again.");
    }
    if (room.privateChatId) await tx.update(privateChatMembers).set({ seen: sent!.id, typingAt: null }).where(and(eq(privateChatMembers.chatId, room.privateChatId), eq(privateChatMembers.teamId, teamId)));
    else await tx.update(teams).set({ chatSeen: sent!.id, typingAt: null }).where(eq(teams.id, teamId));
    return sent!.id;
  });
}

/** Managers can reword their own messages. */
export async function editMessage(league: League, teamId: string, id: number, body: string) {
  const everyone = await db.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.leagueId, league.id));
  const [chat] = await db.select({ a: privateChats.firstTeamId, b: privateChats.secondTeamId }).from(privateChats).innerJoin(leagueMessages, eq(leagueMessages.privateChatId, privateChats.id)).where(eq(leagueMessages.id, id));
  const names = chat ? everyone.filter((t) => t.id === chat.a || t.id === chat.b) : everyone;
  const mine = and(eq(leagueMessages.id, id), visibleTo(league, teamId), eq(leagueMessages.teamId, teamId), eq(leagueMessages.news, false));
  const hasMore = or(isNotNull(leagueMessages.media), sql`exists (select 1 from ${chatPictures} where ${chatPictures.messageId} = ${leagueMessages.id})`);
  const changed = await db.update(leagueMessages).set({ body: encodeMentions(body, names), editedAt: new Date() }).where(and(mine, body ? undefined : hasMore)).returning({ id: leagueMessages.id });
  if (!changed.length) throw new GameError(body ? "That message can't be changed." : "Write something, or delete the message instead.");
}

/** Managers can take back their own messages, and the commissioner can remove anyone's from the league's chat. */
export async function deleteMessage(league: League, teamId: string, isCommissioner: boolean, id: number) {
  const gone = await db
    .delete(leagueMessages)
    .where(and(eq(leagueMessages.id, id), visibleTo(league, teamId), eq(leagueMessages.news, false), or(eq(leagueMessages.teamId, teamId), isCommissioner ? isNull(leagueMessages.privateChatId) : undefined)))
    .returning({ id: leagueMessages.id });
  if (!gone.length) throw new GameError("That message can't be deleted.");
}

/** Adds the reaction, or takes it away. Saying which one means a double tap can't undo itself. */
export async function react(league: League, teamId: string, id: number, emoji: (typeof REACTIONS)[number], on: boolean) {
  if (!on) return void (await db.delete(chatReactions).where(and(eq(chatReactions.messageId, id), eq(chatReactions.teamId, teamId), eq(chatReactions.emoji, emoji))));
  const [message] = await db.select({ mine: sql<number>`(select count(*)::int from ${chatReactions} where ${chatReactions.messageId} = ${leagueMessages.id} and ${chatReactions.teamId} = ${teamId})` }).from(leagueMessages).where(and(eq(leagueMessages.id, id), visibleTo(league, teamId)));
  if (!message) throw new GameError("That message was deleted.");
  if (message.mine >= PER_MESSAGE) throw new GameError(`You can add up to ${PER_MESSAGE} reactions to a message.`);
  await db.insert(chatReactions).values({ messageId: id, teamId, emoji }).onConflictDoNothing();
}

/* ---------- pictures ---------- */

/** The longest side, in pixels. Enough to read a screenshot at full size. */
const PICTURE_SIZE = 1600;
const PER_HOUR = 40;
/** Room for all leagues together. Neon's free plan holds 500 MB, and race data needs some of it. */
const ROOM = 300_000_000;
export async function hasRoom(conn: Conn, bytes: number) {
  const [used] = await conn.select({ bytes: sum(chatPictures.bytes) }).from(chatPictures);
  return Number(used!.bytes) + bytes <= ROOM;
}

export async function savePicture(league: League, teamId: string, upload: Buffer) {
  const { data: image, info } = await redraw(upload, (picture) => picture.resize(PICTURE_SIZE, PICTURE_SIZE, { fit: "inside", withoutEnlargement: true }).webp({ quality: 78 }));
  return db.transaction(async (tx) => {
    await tx.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId)).for("update");
    const [recent] = await tx.select({ n: count() }).from(chatPictures).where(and(eq(chatPictures.teamId, teamId), gte(chatPictures.createdAt, new Date(Date.now() - 3600_000))));
    if (recent!.n >= PER_HOUR) throw new GameError("That's a lot of pictures. Wait a while and try again.");
    if (!(await hasRoom(tx, image.length))) throw new GameError("There's no room left for pictures. Deleting old messages with pictures makes some.");
    const [saved] = await tx.insert(chatPictures).values({ leagueId: league.id, teamId, image, bytes: image.length, width: info.width, height: info.height }).returning({ id: chatPictures.id, width: chatPictures.width, height: chatPictures.height });
    return saved!;
  });
}

/** Until it's sent, only whoever added a picture can see it. After that it's for whoever can see its message. */
export async function getPicture(league: Pick<League, "id">, teamId: string, id: string) {
  const [row] = await db
    .select({ image: chatPictures.image })
    .from(chatPictures)
    .leftJoin(leagueMessages, eq(leagueMessages.id, chatPictures.messageId))
    .where(and(eq(chatPictures.id, id), eq(chatPictures.leagueId, league.id), or(and(isNull(chatPictures.messageId), eq(chatPictures.teamId, teamId)), and(isNotNull(chatPictures.messageId), visibleTo(league, teamId)))));
  return row?.image ?? null;
}

/** Clears out pictures that were added but never sent. */
export const sweepPictures = () => db.delete(chatPictures).where(and(isNull(chatPictures.messageId), lt(chatPictures.createdAt, new Date(Date.now() - 24 * 3600_000))));

/* ---------- reading ---------- */

/** The latest messages, oldest first. */
export async function getMessages(room: Room, show: number) {
  const found = await db.select().from(leagueMessages).where(inRoom(room)).orderBy(desc(leagueMessages.id)).limit(show + 1);
  const rows = found.slice(0, show).reverse();
  const ids = rows.map((m) => m.id);
  const quotedIds = [...new Set(rows.flatMap((m) => m.replyTo ?? []))];
  const [pictures, reactions, quoted] = await Promise.all([
    db.select({ id: chatPictures.id, messageId: chatPictures.messageId, width: chatPictures.width, height: chatPictures.height }).from(chatPictures).where(inArray(chatPictures.messageId, [...ids, ...quotedIds])).orderBy(asc(chatPictures.position)),
    db.select().from(chatReactions).where(inArray(chatReactions.messageId, ids)).orderBy(asc(chatReactions.createdAt), asc(chatReactions.emoji)),
    db.select().from(leagueMessages).where(and(inRoom(room), inArray(leagueMessages.id, quotedIds))),
  ]);
  const picturesOf = Map.groupBy(pictures, (p) => p.messageId!);
  const reactionsOf = Map.groupBy(reactions, (r) => r.messageId);
  const quotes = new Map(quoted.map((q) => [q.id, q]));
  const quote = (id: number) => {
    const q = quotes.get(id);
    return q ? { id, teamId: q.teamId, news: q.news, body: q.body.slice(0, 240), kind: whatItIs({ pictures: picturesOf.get(id)?.length ?? 0, media: q.media }) } : { id, gone: true as const };
  };
  return {
    messages: rows.map((m) => ({
      id: m.id, teamId: m.teamId, news: m.news, recapWeek: m.recapWeek, body: m.body, at: m.createdAt.toISOString(), key: m.key, edited: m.editedAt !== null, media: m.media,
      reply: m.replyTo ? quote(m.replyTo) : null,
      pictures: (picturesOf.get(m.id) ?? []).map(({ id, width, height }) => ({ id, width, height })),
      reactions: [...Map.groupBy(reactionsOf.get(m.id) ?? [], (r) => r.emoji)].map(([emoji, by]) => ({ emoji, teams: by.map((r) => r.teamId) })),
    })),
    more: found.length > show,
  };
}
export type ChatMessage = Awaited<ReturnType<typeof getMessages>>["messages"][number];

/** Someone counts as typing for this long after a key press. */
const TYPING_MS = 7000;

/** The messages, with how far each team has read and who's writing something. A conversation that hasn't started is empty. */
export async function getChat(room: Room | null, show: number) {
  if (!room) return { messages: [], more: false, seen: {} as Record<string, number>, typing: [] as string[] };
  const recently = (at: typeof teams.typingAt | typeof privateChatMembers.typingAt) => sql<boolean>`coalesce(${at} > now() - ${`${TYPING_MS} milliseconds`}::interval, false)`;
  const [page, people] = await Promise.all([
    getMessages(room, show),
    room.privateChatId
      ? db.select({ id: privateChatMembers.teamId, seen: privateChatMembers.seen, typing: recently(privateChatMembers.typingAt) }).from(privateChatMembers).where(eq(privateChatMembers.chatId, room.privateChatId))
      : db.select({ id: teams.id, seen: teams.chatSeen, typing: recently(teams.typingAt) }).from(teams).where(eq(teams.leagueId, room.leagueId)),
  ]);
  return { ...page, seen: Object.fromEntries(people.map((p) => [p.id, p.seen])), typing: people.filter((p) => p.typing).map((p) => p.id) };
}
export type ChatPage = Awaited<ReturnType<typeof getChat>>;

const member = (room: Room, teamId: string) => and(eq(privateChatMembers.chatId, room.privateChatId!), eq(privateChatMembers.teamId, teamId));

export async function setTyping(room: Room, teamId: string) {
  const now = { typingAt: new Date() };
  if (room.privateChatId) await db.update(privateChatMembers).set(now).where(member(room, teamId));
  else await db.update(teams).set(now).where(eq(teams.id, teamId));
}

export async function markSeen(room: Room, teamId: string, messageId: number) {
  if (room.privateChatId) await db.update(privateChatMembers).set({ seen: messageId }).where(and(member(room, teamId), lt(privateChatMembers.seen, messageId)));
  else await db.update(teams).set({ chatSeen: messageId }).where(and(eq(teams.id, teamId), lt(teams.chatSeen, messageId)));
}

/** Private messages from other people that this team hasn't seen, by who sent them. */
const privateUnread = (teamId: string) =>
  db
    .select({ from: leagueMessages.teamId, n: count() })
    .from(leagueMessages)
    .innerJoin(privateChatMembers, and(eq(privateChatMembers.chatId, leagueMessages.privateChatId), eq(privateChatMembers.teamId, teamId)))
    .where(and(gt(leagueMessages.id, privateChatMembers.seen), ne(leagueMessages.teamId, teamId)))
    .groupBy(leagueMessages.teamId);

export type Unread = { league: number; private: number };
export async function countUnread(team: Pick<Team, "id" | "leagueId" | "createdAt">): Promise<Unread> {
  const [league, senders] = await Promise.all([leagueUnread(team), privateUnread(team.id)]);
  return { league, private: senders.reduce((n, s) => n + s.n, 0) };
}

/** Everyone this team can write to, latest conversations first, then the rest of the league in order. */
export async function getConversations(league: Pick<League, "id">, teamId: string) {
  const mine = await db.select().from(privateChats).where(and(eq(privateChats.leagueId, league.id), or(eq(privateChats.firstTeamId, teamId), eq(privateChats.secondTeamId, teamId))));
  const ids = mine.map((c) => c.id);
  const [everyone, latest, unread] = await Promise.all([
    db.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.leagueId, league.id)).orderBy(asc(teams.createdAt), asc(teams.id)),
    db
      .selectDistinctOn([leagueMessages.privateChatId], { chatId: leagueMessages.privateChatId, id: leagueMessages.id, teamId: leagueMessages.teamId, body: leagueMessages.body, media: leagueMessages.media, at: leagueMessages.createdAt, pictures: sql<number>`(select count(*)::int from chat_pictures p where p.message_id = league_messages.id)` })
      .from(leagueMessages)
      .where(inArray(leagueMessages.privateChatId, ids))
      .orderBy(leagueMessages.privateChatId, desc(leagueMessages.id)),
    privateUnread(teamId),
  ]);
  const nameOf = (id: string) => everyone.find((t) => t.id === id)?.name;
  return everyone
    .filter((t) => t.id !== teamId)
    .map(({ id }) => {
      const chat = mine.find((c) => c.firstTeamId === id || c.secondTeamId === id);
      const last = chat && latest.find((m) => m.chatId === chat.id);
      return { teamId: id, unread: unread.find((u) => u.from === id)?.n ?? 0, last: last ? { id: last.id, mine: last.teamId === teamId, text: plainText(last.body, nameOf).slice(0, 120) || whatItIs(last), at: last.at.toISOString() } : null };
    })
    .sort((a, b) => (b.last?.id ?? 0) - (a.last?.id ?? 0));
}
export type Conversation = Awaited<ReturnType<typeof getConversations>>[number];

/** Messages in the league's chat from other people since this team last looked. What was said before they joined doesn't count. */
async function leagueUnread(team: Pick<Team, "id" | "leagueId" | "createdAt">): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(leagueMessages)
    .where(
      and(
        inRoom({ leagueId: team.leagueId, privateChatId: null }),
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

/** Tells whoever was mentioned or answered, and anyone who wants to hear about every message. A private message is only for whoever it was sent to. */
export async function alertChat(league: League, id: number): Promise<{ sent: number; failed: number }> {
  const [all, [message], [answered], [pictures]] = await Promise.all([
    db.select().from(teams).where(eq(teams.leagueId, league.id)),
    db.select({ body: leagueMessages.body, media: leagueMessages.media, teamId: leagueMessages.teamId, chat: privateChats }).from(leagueMessages).leftJoin(privateChats, eq(privateChats.id, leagueMessages.privateChatId)).where(and(eq(leagueMessages.id, id), eq(leagueMessages.leagueId, league.id))),
    db.select({ teamId: leagueMessages.teamId }).from(leagueMessages).where(eq(leagueMessages.id, sql`(select ${leagueMessages.replyTo} from ${leagueMessages} where ${leagueMessages.id} = ${id})`)),
    db.select({ n: count() }).from(chatPictures).where(eq(chatPictures.messageId, id)),
  ]);
  const from = all.find((t) => t.id === message?.teamId);
  if (!message || !from) return { sent: 0, failed: 0 };
  const named = mentions(message.body);
  const wants = (t: (typeof all)[number]) => t.chatAlerts === "all" || (t.chatAlerts === "mentions" && (named.everyone || named.teams.includes(t.id) || answered?.teamId === t.id));
  const nameOf = (teamId: string) => all.find((t) => t.id === teamId)?.name;
  const text = plainText(message.body, nameOf) || whatItIs({ pictures: pictures!.n, media: message.media });
  const body = text.length > 180 ? `${text.slice(0, 179)}…` : text;
  if (message.chat) {
    const { id: chatId, firstTeamId, secondTeamId } = message.chat;
    const to = all.find((t) => t.id !== from.id && (t.id === firstTeamId || t.id === secondTeamId));
    if (!to || to.chatAlerts === "off") return { sent: 0, failed: 0 };
    return notify([to.userId], { title: `${from.name}, privately`, body, url: `/leagues/${league.id}/chat/private/${from.id}`, tag: `private-${chatId}` });
  }
  return notify(all.filter((t) => t.id !== from.id && wants(t)).map((t) => t.userId), {
    title: `${from.name} in ${league.name}`, body, url: `/leagues/${league.id}/chat`, tag: `chat-${league.id}`,
  });
}
