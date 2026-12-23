import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DraftRoom } from "@/components/draft-room";
import { isOpenPool } from "@/lib/game/settings";
import { draftPool, getCurrentDraft, getDraftState } from "@/lib/services/drafts";
import { requireMember } from "@/lib/services/leagues";
import { settleLeague } from "@/lib/services/lineups";
import { getDriverPool, getRace } from "@/lib/services/races";

export const metadata: Metadata = { title: "Draft" };

export default async function DraftPage({ params }: { params: Promise<{ id: string }> }) {
  const { league, team, teams, isCommissioner } = await requireMember((await params).id);
  if (isOpenPool(league.format)) notFound();
  await settleLeague(league);
  const draft = await getCurrentDraft(league);
  if (!draft) return <p className="mx-auto max-w-6xl px-4 py-10 text-muted">There&apos;s nothing left to draft this season.</p>;

  const [state, ids, pool, race] = await Promise.all([
    getDraftState(league, draft, team.id), draftPool(league, draft.raceId), getDriverPool(league.seriesId, league.season), draft.raceId ? getRace(draft.raceId) : null,
  ]);
  const inPool = new Set([...ids, ...state.picks.map((p) => p.driverId)]);
  return (
    <DraftRoom
      key={draft.id}
      leagueId={league.id}
      inviteCode={league.inviteCode}
      initial={state}
      race={race && { name: race.name, week: race.week! }}
      teams={teams.map((t) => ({ id: t.id, name: t.name, manager: t.managerName, logo: t.logo }))}
      myTeamId={team.id}
      isCommissioner={isCommissioner}
      statsSeason={pool.statsSeason}
      drivers={pool.drivers.filter((d) => inPool.has(d.id)).map((d) => ({ id: d.id, name: d.name, last: d.last, car: d.car, team: d.team, rank: d.rank, points: d.points, avgFinish: d.avgFinish, wins: d.wins, top10: d.top10 }))}
    />
  );
}
