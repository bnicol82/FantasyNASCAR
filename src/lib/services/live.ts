import { and, eq } from "drizzle-orm";
import { db, garageSwaps, lineups } from "@/lib/db";
import { garageWindow } from "@/lib/game/race-window";
import { fieldAwards, scoreDriver } from "@/lib/game/scoring";
import { chopRules } from "@/lib/game/settings";
import { chopNote, standingNote } from "@/lib/standing";
import { getTeams, type League } from "./leagues";
import { getEntries, getPointsRaces, toStats, type Race } from "./races";
import { getLeagueScores } from "./scores";

/** Everything the scoreboard and the in-race garage need, shaped for polling. */
export async function getRaceView(league: League, race: Race, myTeamId: string) {
  const [entries, { byRace, matchups, standings, postseason, playoffs, chopped }, mine, swaps, members, season] = await Promise.all([
    getEntries(race.id),
    getLeagueScores(league.id),
    db.query.lineups.findFirst({ where: and(eq(lineups.teamId, myTeamId), eq(lineups.raceId, race.id)) }),
    db.select().from(garageSwaps).where(eq(garageSwaps.raceId, race.id)),
    getTeams(league.id),
    getPointsRaces(league.seriesId, league.season),
  ]);
  const chopping = chopRules(league.settings);
  const awards = fieldAwards(entries.map((e) => e.entry));
  const scored = byRace.get(race.id);
  const round = playoffs ? postseason.findIndex((r) => r.id === race.id) : -1;
  return {
    race: {
      id: race.id, week: race.week!, name: race.name, track: race.trackName, scheduledAt: race.scheduledAt.toISOString(), startTbd: race.startTbd, tv: race.tv,
      status: race.status, laps: race.laps, currentLap: race.currentLap, currentStage: race.currentStage, flag: race.flag, stageLaps: race.stageLaps,
    },
    garage: garageWindow(race, new Date()),
    field: entries.map(({ entry, driver }) => ({
      driverId: driver.id, first: driver.firstName, last: driver.lastName, name: driver.fullName, photo: driver.photoUrl,
      car: entry.carNumber, team: entry.team, start: entry.start, finish: entry.finish, lapsLed: entry.lapsLed, lapsCompleted: entry.lapsCompleted,
      status: entry.status, disqualified: entry.disqualified, score: scoreDriver(toStats(entry, awards), league.scoring),
    })),
    teams: standings
      .map((s) => ({
        teamId: s.teamId, note: standingNote(s),
        /** Whether this race does anything for the team. It doesn't for teams that were already knocked out. */
        counts: s.chop ? s.chop.outAfter == null || s.chop.outAfter >= race.week! : round < 0 || (s.playoff !== null && s.playoff !== "missed" && (s.playoff.outAfter ?? Infinity) > round),
        risk: s.chop?.atRisk ?? false,
        points: scored?.get(s.teamId)?.points ?? 0,
        starters: scored?.get(s.teamId)?.starters.map((d) => d.driverId) ?? [],
        garage: scored?.get(s.teamId)?.garage.map((d) => d.driverId) ?? [],
        auto: scored?.get(s.teamId)?.auto ?? false,
        adjustments: scored?.get(s.teamId)?.adjustments ?? [],
        swaps: swaps.filter((w) => w.teamId === s.teamId).map((w) => ({ out: w.outDriverId, in: w.inDriverId, lap: w.lap })),
      }))
      .sort((a, b) => b.points - a.points),
    /** Heading for teams this race does nothing for. */
    outLabel: chopping ? "Already chopped" : "Out of the playoffs",
    /** What this race means in a chopped league. */
    chop: chopped && chopping ? chopNote(chopped, chopping, race, season.filter((r) => r.week! >= league.startWeek), (id) => members.find((t) => t.id === id)?.name ?? "A team") : null,
    /** Empty unless the league is head to head and the race has locked. */
    matchups: matchups.get(race.id) ?? [],
    myPoints: scored?.get(myTeamId)?.points ?? 0,
    myLineup: mine ? { starters: mine.starters, garage: mine.garage, auto: mine.auto } : null,
  };
}
export type RaceView = Awaited<ReturnType<typeof getRaceView>>;
