import { getUser } from "@/lib/auth";
import { setTyping } from "@/lib/services/chat";
import { requireMember } from "@/lib/services/leagues";

/** Sent every few seconds while someone is writing. */
export async function POST(_: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getUser())) return new Response(null, { status: 401 });
  const { team } = await requireMember((await params).id);
  await setTyping(team.id);
  return new Response(null, { status: 204 });
}
