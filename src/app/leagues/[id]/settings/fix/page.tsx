import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { chopRules, garageSlots } from "@/lib/game/settings";
import { fixableRaces, getFix } from "@/lib/services/commissioner";
import { requireMember } from "@/lib/services/leagues";
import { settleLeague } from "@/lib/services/lineups";
import { getEntries } from "@/lib/services/races";
import { getLeagueScores } from "@/lib/services/scores";
import { AdjustScore, FixLineup, PickTeamAndRace } from "./fix";

export const metadata: Metadata = { title: "Fix a result" };

export default async function FixPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ team?: string; week?: string }> }) {
  const { league, teams, isCommissioner } = await requireMember((await params).id);
  if (!isCommissioner) notFound();
  // The layout does this too, but the two render side by side. It only runs once.
  await settleLeague(league);
  const query = await searchParams;
  const races = await fixableRaces(league);
  const race = races.find((r) => r.week === Number(query.week)) ?? races.at(-1);
  const team = teams.find((t) => t.id === query.team) ?? teams[0]!;
  const head = (
    <>
      <Link href={`/leagues/${league.id}/settings`} className="mb-3 inline-flex items-center gap-1.5 font-semibold text-muted hover:text-action"><ArrowLeft className="size-4" aria-hidden />League settings</Link>
      <h2 className="display text-3xl uppercase">Fix a result</h2>
    </>
  );
  if (!race) {
    return <div className="mx-auto max-w-3xl px-4 py-6">{head}<p className="mt-2 text-muted">There&apos;s nothing to fix yet. You can change a race&apos;s lineups and scores once it has started. Until then every lineup is private, even from you.</p></div>;
  }
  const [fix, field, { byRace }] = await Promise.all([getFix(league, team.id, race), getEntries(race.id), getLeagueScores(league.id)]);
  const drivers = new Map(field.map((e) => [e.entry.driverId, e]));
  const options = fix.pool
    .map((id) => { const d = drivers.get(id); return { id, name: d ? `${d.driver.fullName} (${d.entry.carNumber})` : `Driver ${id}`, sort: d?.driver.lastName ?? "", owned: fix.owned.includes(id) }; })
    .sort((a, b) => a.sort.localeCompare(b.sort));
  // A fresh form for every team and race, and after every save.
  const key = JSON.stringify([team.id, race.id, fix.lineup]);
  return (
    <div className="mx-auto max-w-3xl px-4 py-6">
      {head}
      <p className="mt-1 mb-4 text-muted">
        Everything you change here is posted in the league chat with your reason. Scores, standings{league.settings.standings === "head_to_head" && " and matchups"} update right away.
        {chopRules(league.settings) && " Teams that have already been chopped stay out."}
      </p>
      <PickTeamAndRace leagueId={league.id} team={team.id} week={race.week!} teams={teams.map((t) => ({ id: t.id, name: t.name }))} races={races.map((r) => ({ week: r.week!, name: r.name })).reverse()} />
      <div className="mt-6 space-y-6">
        <FixLineup key={key} leagueId={league.id} teamId={team.id} raceId={race.id} starters={league.settings.starters} garage={garageSlots(league.settings)} lineup={fix.lineup} options={options} live={race.status === "live"} />
        <AdjustScore key={`${team.id} ${race.id}`} leagueId={league.id} teamId={team.id} raceId={race.id} started={race.status !== "scheduled"} score={byRace.get(race.id)?.get(team.id)?.points ?? 0} adjustments={fix.adjustments} />
      </div>
    </div>
  );
}
