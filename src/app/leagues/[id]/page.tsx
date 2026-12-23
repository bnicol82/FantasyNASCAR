import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LineupEditor, type LineupDriver } from "@/components/lineup-editor";
import { AVERAGE, AVERAGE_NOTE, MatchupStrip, standingNote } from "@/components/matchup";
import { RaceBanner } from "@/components/race-banner";
import { RaceGarage } from "@/components/race-room";
import { WeekPicker } from "@/components/week-picker";
import { db } from "@/lib/db";
import { lineupLocked } from "@/lib/game/race-window";
import { startsLeft } from "@/lib/game/lineup";
import { garageSlots } from "@/lib/game/settings";
import { getCurrentDraft } from "@/lib/services/drafts";
import { requireMember, type League, type Team } from "@/lib/services/leagues";
import { ownedDrivers, settleLeague, startsUsed } from "@/lib/services/lineups";
import { getRaceView } from "@/lib/services/live";
import { getOdds } from "@/lib/services/odds";
import { getPairings } from "@/lib/services/matchups";
import { getDriverPool, getEntries, getPointsRaces } from "@/lib/services/races";
import { getLeagueScores } from "@/lib/services/scores";
import { pickRace, teamNames, toBanner } from "@/lib/services/view";

export const metadata: Metadata = { title: "Lineup" };

export default async function LineupPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ week?: string }> }) {
  const { league, team, teams, isCommissioner } = await requireMember((await params).id);
  await settleLeague(league);
  const base = `/leagues/${league.id}`;

  // Nothing to line up until there's a roster.
  if (league.format === "season_draft" && (await getCurrentDraft(league))?.status !== "complete") redirect(`${base}/draft`);

  const races = (await getPointsRaces(league.seriesId, league.season)).filter((r) => r.week! >= league.startWeek);
  const race = pickRace(races, (await searchParams).week);
  if (!race) return <p className="mx-auto max-w-6xl px-4 py-10 text-muted">NASCAR hasn&apos;t published this season&apos;s schedule yet.</p>;

  const picker = <WeekPicker base={base} week={race.week!} weeks={races.map((r) => ({ week: r.week!, name: r.name }))} />;
  const slots = garageSlots(league.settings);
  if (lineupLocked(race, new Date())) {
    return <RaceGarage key={race.id} leagueId={league.id} initial={await getRaceView(league, race, team.id)} teams={teamNames(teams)} myTeamId={team.id} usesGarage={slots > 0} picker={picker} />;
  }

  const [saved, owned, used, pool, entries, odds] = await Promise.all([
    db.query.lineups.findFirst({ where: (l, { and, eq }) => and(eq(l.teamId, team.id), eq(l.raceId, race.id)) }),
    ownedDrivers(league, team.id, race.id),
    startsUsed(league, team.id, race),
    getDriverPool(league.seriesId, league.season),
    getEntries(race.id),
    getOdds(league.id, race.id),
  ]);
  const eligible = new Set(owned);
  const entered = new Map(entries.map((e) => [e.entry.driverId, e.entry]));
  const drivers: LineupDriver[] = pool.drivers
    .filter((d) => eligible.has(d.id))
    .map((d) => ({
      id: d.id, first: d.first, last: d.last, name: d.name, photo: d.photo, car: entered.get(d.id)?.carNumber ?? d.car, team: entered.get(d.id)?.team ?? d.team,
      avgFinish: d.avgFinish, points: d.points, top10: d.top10, starts: d.starts, recent: d.recent,
      startsLeft: startsLeft({ settings: league.settings, startsUsed: used }, d.id),
      entered: entered.size === 0 || entered.has(d.id),
      odds: odds?.lines.get(d.id) ?? null,
    }));

  return (
    <>
      <RaceBanner race={toBanner(race)} garage={slots > 0} started={false}>{picker}</RaceBanner>
      <UpcomingMatchup league={league} raceId={race.id} myTeamId={team.id} teams={teams} />
      <LineupEditor
        key={`${race.id}-${saved?.updatedAt.getTime() ?? 0}`}
        leagueId={league.id}
        raceId={race.id}
        starterSlots={league.settings.starters}
        garageSlots={slots}
        startCap={league.settings.startCap.enabled ? league.settings.startCap.max : null}
        drivers={drivers}
        initial={{ starters: saved?.starters ?? [], garage: saved?.garage ?? [] }}
        auto={saved?.auto ?? false}
        ownedOnly={league.format !== "weekly_starts"}
        oddsAt={odds?.updatedAt.toISOString() ?? null}
        canEditOdds={isCommissioner}
        oldStats={pool.statsSeason < league.season ? pool.statsSeason : null}
      />
    </>
  );
}

/** Who you face next. Their lineup stays hidden until the race locks. */
async function UpcomingMatchup({ league, raceId, myTeamId, teams }: { league: League; raceId: number; myTeamId: string; teams: Team[] }) {
  const pair = (await getPairings(league.id)).get(raceId)?.find((p) => p.includes(myTeamId));
  if (!pair) return null;
  const { standings } = await getLeagueScores(league.id);
  const side = (id: string | null) =>
    id ? { name: teams.find((t) => t.id === id)!.name, note: standingNote(standings.find((s) => s.teamId === id)!), points: null } : { name: AVERAGE, note: AVERAGE_NOTE, points: null };
  return <MatchupStrip you={side(myTeamId)} opponent={side(pair[0] === myTeamId ? pair[1] : pair[0])} result="Lineups are hidden until they lock" />;
}
