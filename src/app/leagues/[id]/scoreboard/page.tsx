import type { Metadata } from "next";
import { RaceBanner } from "@/components/race-banner";
import { Scoreboard } from "@/components/race-room";
import { WeekPicker } from "@/components/week-picker";
import { lineupLocked } from "@/lib/game/race-window";
import { garageSlots } from "@/lib/game/settings";
import { requireMember } from "@/lib/services/leagues";
import { getRaceView } from "@/lib/services/live";
import { getPointsRaces } from "@/lib/services/races";
import { pickRace, toBanner } from "@/lib/services/view";

export const metadata: Metadata = { title: "Scoreboard" };

export default async function ScoreboardPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ week?: string }> }) {
  const { league, team, teams } = await requireMember((await params).id);
  const races = (await getPointsRaces(league.seriesId, league.season)).filter((r) => r.week! >= league.startWeek);
  const now = new Date();
  // Open on the race with scores: the one under way, otherwise the last one run.
  const started = races.filter((r) => lineupLocked(r, now));
  const race = pickRace(races, (await searchParams).week ?? String(started.at(-1)?.week ?? ""));
  if (!race) return <p className="mx-auto max-w-6xl px-4 py-10 text-muted">NASCAR hasn&apos;t published this season&apos;s schedule yet.</p>;

  const usesGarage = garageSlots(league.settings) > 0;
  const picker = <WeekPicker base={`/leagues/${league.id}/scoreboard`} week={race.week!} weeks={races.map((r) => ({ week: r.week!, name: r.name }))} />;
  if (!lineupLocked(race, now)) {
    return (
      <>
        <RaceBanner race={toBanner(race)} garage={usesGarage} started={false}>{picker}</RaceBanner>
        <p className="mx-auto max-w-6xl px-4 py-8 text-muted">Scores start at the green flag. Everyone&apos;s lineup stays hidden until then.</p>
      </>
    );
  }
  return (
    <Scoreboard
      key={race.id}
      leagueId={league.id}
      initial={await getRaceView(league, race, team.id)}
      teams={Object.fromEntries(teams.map((t) => [t.id, { name: t.name, manager: t.managerName }]))}
      myTeamId={team.id}
      usesGarage={usesGarage}
      picker={picker}
    />
  );
}
