import { getUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getDraftState, tickDraft } from "@/lib/services/drafts";
import { requireMember } from "@/lib/services/leagues";

/** Polled by the draft room. Reading the draft also plays out any clock that has expired. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getUser())) return Response.json({ error: "Sign in again to keep drafting." }, { status: 401 });
  const { league, team } = await requireMember((await params).id);
  const id = new URL(request.url).searchParams.get("draft") ?? "";
  const draft = /^[0-9a-f-]{36}$/i.test(id) ? await db.query.drafts.findFirst({ where: (d, { and, eq }) => and(eq(d.id, id), eq(d.leagueId, league.id)) }) : null;
  if (!draft) return Response.json({ error: "Draft not found" }, { status: 404 });
  return Response.json(await getDraftState(league, await tickDraft(league, draft), team.id));
}
