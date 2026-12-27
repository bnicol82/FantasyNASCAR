import { refreshLive } from "@/lib/nascar/sync";
import { getUser } from "@/lib/auth";
import { settleLeague } from "@/lib/services/lineups";
import { requireMember } from "@/lib/services/leagues";
import { getRaceView } from "@/lib/services/live";
import { getPointsRaces } from "@/lib/services/races";

type Params = { params: Promise<{ id: string }> };

async function load(request: Request, { params }: Params) {
  if (!(await getUser())) return Response.json({ error: "Sign in again to keep watching." }, { status: 401 });
  const { league, team } = await requireMember((await params).id);
  const raceId = Number(new URL(request.url).searchParams.get("race"));
  const race = (await getPointsRaces(league.seriesId, league.season)).find((r) => r.id === raceId);
  if (!race) return Response.json({ error: "Race not found" }, { status: 404 });
  return { league, team, race };
}

/** The race as last stored. Only reads, so previews, prefetches and checks can't change anything. */
export async function GET(request: Request, ctx: Params) {
  const found = await load(request, ctx);
  if (found instanceof Response) return found;
  return Response.json(await getRaceView(found.league, found.race, found.team.id));
}

/** Polled during a race: brings in new laps from NASCAR (at most every 10 seconds), settles the league, then returns the race. */
export async function POST(request: Request, ctx: Params) {
  const found = await load(request, ctx);
  if (found instanceof Response) return found;
  const fresh = (await refreshLive(found.race.id)) ?? found.race;
  await settleLeague(found.league);
  return Response.json(await getRaceView(found.league, fresh, found.team.id));
}
