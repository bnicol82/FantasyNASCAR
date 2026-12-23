import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LineupEditor, type LineupDriver } from "@/components/lineup-editor";
import { AVERAGE_NOTE, MatchupStrip } from "@/components/matchup";
import { RaceBanner } from "@/components/race-banner";
import { RaceGarage } from "@/components/race-room";
import { LocalTime } from "@/components/time";
import { WeekPicker } from "@/components/week-picker";
import { db } from "@/lib/db";
import { lineupLocked, lineupPhase } from "@/lib/game/race-window";
import { startsLeft } from "@/lib/game/lineup";
import { garageSlots, isOpenPool, lateRules } from "@/lib/game/settings";
import { getCurrentDraft } from "@/lib/services/drafts";
import { getFullTime } from "@/lib/services/full-time";
import { requireMember, type League, type Team } from "@/lib/services/leagues";
import { lineupBefore, ownedDrivers, settleLeague, startUsage } from "@/lib/services/lineups";
import { getRaceView } from "@/lib/services/live";
import { getOdds } from "@/lib/services/odds";
import { getPairings } from "@/lib/services/matchups";
import { getDriverPool, getEntries, getPointsRaces } from "@/lib/services/races";
import { getLeagueScores } from "@/lib/services/scores";
import { bannerLock, pickRace, teamNames, toBanner } from "@/lib/services/view";
import { standingNote } from "@/lib/standing";
import { plural } from "@/lib/format";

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

  // Their season is over, so there's no lineup to set.
  const { standings: table, chopped } = await getLeagueScores(league.id);
  const mine = table.find((s) => s.teamId === team.id)!.chop;
  if (mine && (mine.state === "out" || chopped!.champion)) {
    return (
      <>
        <RaceBanner race={toBanner(race)} garage={slots > 0} started={false}>{picker}</RaceBanner>
        <div className="mx-auto max-w-6xl px-4 py-6">
          <div className="panel p-6">
            <h2 className="display text-3xl uppercase">{mine.state === "champion" ? "You won the league" : mine.state === "alive" ? "The season is over" : mine.official ? "Your team was chopped" : "You had the lowest score"}</h2>
            <p className="mt-2 text-muted">
              {mine.state === "champion" ? "Every other team has been chopped. There's nothing left to set."
                : mine.state === "alive" ? "This league has a winner."
                : mine.official ? `Race ${mine.outAfter} was your last. You can still follow the teams that are left.`
                : <>Your team is out after race {mine.outAfter}, unless NASCAR changes the results. It becomes official <LocalTime at={chopped!.pendingUntil!.toISOString()} />.</>}
            </p>
            <Link href={`${base}/standings`} className="btn btn-quiet mt-4">See standings</Link>
          </div>
        </div>
      </>
    );
  }

  const [saved, owned, usage, pool, entries, odds, fullTime, { standings }] = await Promise.all([
    db.query.lineups.findFirst({ where: (l, { and, eq }) => and(eq(l.teamId, team.id), eq(l.raceId, race.id)) }),
    ownedDrivers(league, team.id, race.id),
    startUsage(league, team.id, race),
    getDriverPool(league.seriesId, league.season),
    getEntries(race.id),
    getOdds(league.id, race.id),
    getFullTime(league, team.id),
    getLeagueScores(league.id),
  ]);
  const eligible = new Set(owned);
  const rules = lateRules(league.settings);
  const late = rules && lineupPhase(race, true, new Date()) === "late" ? { rules, before: await lineupBefore(league, team.id, race, owned) } : null;
  const shown = saved ?? late?.before;
  const { playoff } = standings.find((s) => s.teamId === team.id)!;
  const out = race.isPlayoff && playoff && (playoff === "missed" || playoff.state === "out");
  const openSpots = fullTime.slots - (fullTime.active.get(team.id)?.length ?? 0);
  const entered = new Map(entries.map((e) => [e.entry.driverId, e.entry]));
  const drivers: LineupDriver[] = pool.drivers
    .filter((d) => eligible.has(d.id))
    .map((d) => ({
      id: d.id, first: d.first, last: d.last, name: d.name, photo: d.photo, car: entered.get(d.id)?.carNumber ?? d.car, team: entered.get(d.id)?.team ?? d.team,
      avgFinish: d.avgFinish, points: d.points, top10: d.top10, starts: d.starts, recent: d.recent,
      startsLeft: startsLeft({ settings: league.settings, ...usage }, d.id),
      fullTime: usage.fullTime.has(d.id),
      entered: entered.size === 0 || entered.has(d.id),
      odds: odds?.lines.get(d.id) ?? null,
    }));

  return (
    <>
      <RaceBanner race={toBanner(race)} garage={slots > 0} started={false} lock={bannerLock(league, race)}>{picker}</RaceBanner>
      <UpcomingMatchup league={league} raceId={race.id} myTeamId={team.id} teams={teams} />
      {(out || openSpots > 0) && (
        <div className="mx-auto max-w-6xl px-4 pt-5">
          {out ? <p className="rounded-md bg-you px-3 py-2">Your team is out of the playoffs. You can still set a lineup for fun, but it won&apos;t change the standings.</p>
            : <p className="rounded-md bg-you px-3 py-2">You have {plural(openSpots, "full-time driver spot")} open. Full-time drivers can start every race. <Link href={`${base}/team#full-time`} className="font-bold text-action underline underline-offset-4">Pick yours</Link></p>}
        </div>
      )}
      <LineupEditor
        key={race.id}
        leagueId={league.id}
        raceId={race.id}
        starterSlots={league.settings.starters}
        garageSlots={slots}
        startCap={league.settings.startCap.enabled ? league.settings.startCap.max : null}
        drivers={drivers}
        initial={{ starters: shown?.starters ?? [], garage: shown?.garage ?? [] }}
        late={late}
        auto={saved?.auto ?? false}
        ownedOnly={!isOpenPool(league.format)}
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
    id ? { team: teamNames(teams)[id]!, note: standingNote(standings.find((s) => s.teamId === id)!), points: null } : { team: null, note: AVERAGE_NOTE, points: null };
  return <MatchupStrip you={side(myTeamId)} opponent={side(pair[0] === myTeamId ? pair[1] : pair[0])} result="Lineups are hidden until the race starts" />;
}
