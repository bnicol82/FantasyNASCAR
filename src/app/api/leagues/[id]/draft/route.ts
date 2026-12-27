import { getUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getDraftState, tickDraft } from "@/lib/services/drafts";
import { requireMember } from "@/lib/services/leagues";

type Params = { params: Promise<{ id: string }> };

async function load(request: Request, { params }: Params) {
  if (!(await getUser())) return Response.json({ error: "Sign in again to keep drafting." }, { status: 401 });
  const { league, team } = await requireMember((await params).id);
  const id = new URL(request.url).searchParams.get("draft") ?? "";
  const draft = /^[0-9a-f-]{36}$/i.test(id) ? await db.query.drafts.findFirst({ where: (d, { and, eq }) => and(eq(d.id, id), eq(d.leagueId, league.id)) }) : null;
  if (!draft) return Response.json({ error: "Draft not found" }, { status: 404 });
  return { league, team, draft };
}

/** Polled by the draft room. Only reads: a clock that has run out stays as it is until someone POSTs. */
export async function GET(request: Request, ctx: Params) {
  const found = await load(request, ctx);
  if (found instanceof Response) return found;
  return Response.json(await getDraftState(found.league, found.draft, found.team.id));
}

/**
 * Sent by the draft room when its clock shows a start or a pick is due. Plays out every clock that has run out,
 * each timed from the one before, so the picks come out the same whenever this arrives.
 */
export async function POST(request: Request, ctx: Params) {
  const found = await load(request, ctx);
  if (found instanceof Response) return found;
  return Response.json(await getDraftState(found.league, await tickDraft(found.league, found.draft), found.team.id));
}
