import { createHash } from "node:crypto";
import { getUser } from "@/lib/auth";
import { countUnread, getChat, leagueRoom, markSeen, privateRoom } from "@/lib/services/chat";
import { requireMember } from "@/lib/services/leagues";

const MOST = 1000;
const UUID = /^[0-9a-f-]{36}$/i;

/**
 * The league's chat, or with ?with=<team id> this manager's private conversation with another. Reading either marks it as
 * seen. With ?unread it's just how many messages they haven't seen in both kinds.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getUser())) return Response.json({ error: "Sign in again to see the chat." }, { status: 401 });
  const { league, team } = await requireMember((await params).id);
  const query = new URL(request.url).searchParams;
  if (query.has("unread")) return Response.json(await countUnread(team));
  const show = Math.min(MOST, Math.max(1, Math.trunc(Number(query.get("show"))) || 50));
  const other = query.get("with");
  // The room is always looked up from the signed-in manager's own team, so there's no way to ask for anyone else's.
  const room = other === null ? leagueRoom(league) : UUID.test(other) ? await privateRoom(league, team.id, other) : null;
  const page = await getChat(room, show);
  const last = page.messages.at(-1);
  if (room && last) await markSeen(room, team.id, last.id);
  const body = JSON.stringify({ ...page, more: page.more && show < MOST });
  // An open chat asks every few seconds and usually nothing has changed, so don't send it all again.
  const etag = `"${createHash("sha1").update(body).digest("base64url")}"`;
  const headers = { etag, "cache-control": "private, no-cache", "content-type": "application/json" };
  if (request.headers.get("if-none-match")?.includes(etag)) return new Response(null, { status: 304, headers });
  return new Response(body, { headers });
}
