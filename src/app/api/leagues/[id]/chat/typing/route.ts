import { getUser } from "@/lib/auth";
import { leagueRoom, privateRoom, setTyping } from "@/lib/services/chat";
import { requireMember } from "@/lib/services/leagues";

/** Sent every few seconds while someone is writing, with ?with=<team id> in a private conversation. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getUser())) return new Response(null, { status: 401 });
  const { league, team } = await requireMember((await params).id);
  const other = new URL(request.url).searchParams.get("with");
  const room = other === null ? leagueRoom(league) : /^[0-9a-f-]{36}$/i.test(other) ? await privateRoom(league, team.id, other) : null;
  // Nobody can tell someone is typing until a conversation has its first message.
  if (room) await setTyping(room, team.id);
  return new Response(null, { status: 204 });
}
