import { refreshLive } from "@/lib/nascar/sync";
import { getUser } from "@/lib/auth";
import { settleLeague } from "@/lib/services/lineups";
import { requireMember } from "@/lib/services/leagues";
import { getRaceView } from "@/lib/services/live";
import { getPointsRaces } from "@/lib/services/races";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getUser())) return Response.json({ error: "Sign in again to keep watching." }, { status: 401 });
  const { league, team } = await requireMember((await params).id);
  const raceId = Number(new URL(request.url).searchParams.get("race"));
  const race = (await getPointsRaces(league.seriesId, league.season)).find((r) => r.id === raceId);
  if (!race) return Response.json({ error: "Race not found" }, { status: 404 });
  const fresh = (await refreshLive(race.id)) ?? race;
  await settleLeague(league);
  return Response.json(await getRaceView(league, fresh, team.id));
}
