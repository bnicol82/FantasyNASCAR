import type { Metadata } from "next";
import { Newspaper } from "lucide-react";
import Link from "next/link";
import { AVERAGE, AVERAGE_NOTE } from "@/components/matchup";
import { RaceBanner } from "@/components/race-banner";
import { Scoreboard } from "@/components/race-room";
import { TeamBadge } from "@/components/team-badge";
import { WeekPicker } from "@/components/week-picker";
import { lineupLocked } from "@/lib/game/race-window";
import { garageSlots } from "@/lib/game/settings";
import { requireMember } from "@/lib/services/leagues";
import { getRaceView } from "@/lib/services/live";
import { getPairings } from "@/lib/services/matchups";
import { getPointsRaces } from "@/lib/services/races";
import { countedRaces, getLeagueScores } from "@/lib/services/scores";
import { bannerLock, pickRace, teamNames, toBanner } from "@/lib/services/view";
import { standingNote } from "@/lib/standing";

export const metadata: Metadata = { title: "Scores" };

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
    const [pairs, { standings }] = await Promise.all([getPairings(league.id).then((all) => all.get(race.id) ?? []), getLeagueScores(league.id)]);
    const side = (id: string | null) => {
      const t = teams.find((x) => x.id === id);
      return (
        <div key={id ?? "average"} className={`flex items-center gap-3 px-4 py-3 ${id === team.id ? "bg-you" : ""}`}>
          {t && <TeamBadge team={t} />}
          <div className="min-w-0">
            <p className="truncate font-bold">{t?.name ?? AVERAGE}</p>
            <p className="text-sm text-muted">{t ? standingNote(standings.find((s) => s.teamId === id)!) : AVERAGE_NOTE}</p>
          </div>
        </div>
      );
    };
    return (
      <>
        <RaceBanner race={toBanner(race)} garage={usesGarage} started={false} lock={bannerLock(league, race)}>{picker}</RaceBanner>
        <div className="mx-auto max-w-6xl px-4 py-6">
          {pairs.length > 0 && (
            <>
              <h2 className="display mb-3 text-3xl uppercase">Matchups</h2>
              <ul className="mb-5 grid gap-3 md:grid-cols-2">
                {[...pairs].sort((x, y) => Number(y.includes(team.id)) - Number(x.includes(team.id))).map((p) => (
                  <li key={p[0]} className={`panel divide-y divide-line overflow-hidden ${p.includes(team.id) ? "border-action" : ""}`}>{(p[1] === team.id ? [p[1], p[0]] : p).map(side)}</li>
                ))}
              </ul>
            </>
          )}
          <p className="text-muted">Scores start at the green flag. Everyone&apos;s lineup stays hidden until then.{pairs.length > 0 && teams.length < league.maxTeams && " These matchups can change if a team joins or leaves before then."}</p>
        </div>
      </>
    );
  }
  const hasRecap = race.status === "final" && countedRaces(await getLeagueScores(league.id)).some((r) => r.id === race.id);
  return (
    <Scoreboard
      key={race.id}
      leagueId={league.id}
      initial={await getRaceView(league, race, team.id)}
      teams={teamNames(teams)}
      myTeamId={team.id}
      usesGarage={usesGarage}
      picker={hasRecap ? (
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">{picker}</div>
          <Link href={`/leagues/${league.id}/scoreboard/recap?week=${race.week}`} className="btn min-h-9 shrink-0 bg-flag-yellow px-3 text-pit hover:brightness-105"><Newspaper className="size-4" aria-hidden />Recap</Link>
        </div>
      ) : picker}
    />
  );
}
