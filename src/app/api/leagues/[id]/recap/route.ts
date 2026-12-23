import { getUser } from "@/lib/auth";
import { requireMember } from "@/lib/services/leagues";
import { getRecap, recapNames } from "@/lib/services/recap";
import { drawRecap } from "@/lib/services/recap-picture";
import { countedRaces, getLeagueScores } from "@/lib/services/scores";

/** One race's recap as a picture to share: ?week=8 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getUser())) return Response.json({ error: "Sign in again to see the recap." }, { status: 401 });
  const { league } = await requireMember((await params).id);
  const scores = await getLeagueScores(league.id);
  const race = countedRaces(scores).find((r) => r.week === Number(new URL(request.url).searchParams.get("week")));
  if (!race) return Response.json({ error: "That race doesn't have a recap yet." }, { status: 404 });
  const { png } = await drawRecap(league, await getRecap(league, scores, race), await recapNames(league, race));
  // Penalties and the commissioner can still change a result, so it isn't kept for long.
  return new Response(new Uint8Array(png), { headers: { "content-type": "image/png", "cache-control": "private, max-age=300" } });
}
