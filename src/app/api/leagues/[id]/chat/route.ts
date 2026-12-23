import { getUser } from "@/lib/auth";
import { countUnread, getMessages, markSeen } from "@/lib/services/chat";
import { requireMember } from "@/lib/services/leagues";

const MOST = 1000;

/** The league's chat, or with ?unread just how many messages this manager hasn't seen. Reading the chat marks it as seen. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getUser())) return Response.json({ error: "Sign in again to see the chat." }, { status: 401 });
  const { league, team } = await requireMember((await params).id);
  const query = new URL(request.url).searchParams;
  if (query.has("unread")) return Response.json({ unread: await countUnread(team) });
  const show = Math.min(MOST, Math.max(1, Math.trunc(Number(query.get("show"))) || 50));
  const page = await getMessages(league.id, show);
  const last = page.messages.at(-1);
  if (last) await markSeen(team.id, last.id);
  return Response.json({ ...page, more: page.more && show < MOST });
}
