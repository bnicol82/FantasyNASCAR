import { getUser } from "@/lib/auth";
import { getConversations } from "@/lib/services/chat";
import { requireMember } from "@/lib/services/leagues";

/** This manager's own private conversations, for keeping the list up to date. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getUser())) return Response.json({ error: "Sign in again to see your messages." }, { status: 401 });
  const { league, team } = await requireMember((await params).id);
  return Response.json(await getConversations(league, team.id), { headers: { "cache-control": "private, no-cache" } });
}
