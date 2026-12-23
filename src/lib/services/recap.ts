import { and, eq, inArray, isNull } from "drizzle-orm";
import { chatPictures, db, leagueMessages, leagueRaces } from "@/lib/db";
import { plural, points } from "@/lib/format";
import { chopOfficialAt } from "@/lib/game/chopped";
import { buildRecap, recapDueAt, type Recap, type RecapTeam } from "@/lib/game/recap";
import { scoreDriver } from "@/lib/game/scoring";
import { chopRules } from "@/lib/game/settings";
import { hasRoom } from "./chat";
import { getTeams, type League } from "./leagues";
import { getEntries, getPointsRaces, getRaceStats, seasonOver, type Race } from "./races";
import { activeLeagues } from "./lineups";
import { drawRecap } from "./recap-picture";
import { championsOf, computeLeagueScores, countedRaces, orderAfter, type LeagueScores } from "./scores";

export type RaceRecap = Recap & {
  race: Race;
  /** Sent home after this race. */
  chopped: string[];
  /** Out of the playoffs after this race. */
  knockedOut: string[];
  /** Set when this race decided the league. */
  champions: string[];
};

/** What happened in one of `countedRaces`. */
export async function getRecap(league: League, scores: LeagueScores, race: Race): Promise<RaceRecap> {
  const { byRace, matchups, regular, postseason, regularStandings, playoffs, chopped } = scores;
  const [season, stats, [locked]] = await Promise.all([
    getPointsRaces(league.seriesId, league.season),
    getRaceStats([race.id]).then((all) => all.get(race.id)),
    db.select({ rosters: leagueRaces.rosters }).from(leagueRaces).where(and(eq(leagueRaces.leagueId, league.id), eq(leagueRaces.raceId, race.id))),
  ]);
  const round = postseason.findIndex((r) => r.id === race.id) + 1;
  /** Teams that had already been sent home are only going through the motions. */
  const playing = (id: string) =>
    chopped ? (chopped.teams.find((t) => t.teamId === id)?.outAfter ?? Infinity) >= race.week!
      : round && playoffs ? playoffs.teams.some((t) => t.teamId === id && (t.outAfter ?? Infinity) >= round) : true;
  const raced = (id: number) => stats?.has(id) ?? false;
  const teams = regularStandings.filter((s) => playing(s.teamId)).flatMap(({ teamId }): RecapTeam[] => {
    const score = byRace.get(race.id)?.get(teamId);
    if (!score) return [];
    const used = new Set([...score.starters, ...score.garage].map((d) => d.driverId));
    // With a cap on starts, sitting someone can be the only choice, so only the garage counts against you.
    const bench = league.settings.startCap.enabled ? [] : (locked?.rosters?.[teamId] ?? []).filter((id) => !used.has(id) && raced(id));
    return [{
      teamId, points: score.points,
      starters: score.starters.map((d) => ({ driverId: d.driverId, points: d.score.total })),
      spare: [
        ...score.garage.filter((d) => raced(d.driverId)).map((d) => ({ driverId: d.driverId, points: d.score.total, from: "garage" as const })),
        ...bench.map((id) => ({ driverId: id, points: scoreDriver(stats!.get(id)!, league.scoring).total, from: "bench" as const })),
      ],
    }];
  });
  // Places only move in a season that's played out race by race.
  const place = chopped ? 0 : regular.filter((r) => r.status === "final").findIndex((r) => r.id === race.id) + 1;
  const all = countedRaces(scores);
  return {
    ...buildRecap({ teams, matchups: matchups.get(race.id) ?? [], before: place ? orderAfter(league, scores, place - 1) : new Map(), after: place ? orderAfter(league, scores, place) : new Map() }),
    race,
    chopped: chopped?.teams.filter((t) => t.state === "out" && t.outAfter === race.week).map((t) => t.teamId) ?? [],
    knockedOut: round && playoffs ? playoffs.teams.filter((t) => t.outAfter === round).map((t) => t.teamId) : [],
    champions: all.at(-1)?.id === race.id ? championsOf(scores, seasonOver(season.filter((r) => r.week! >= league.startWeek))) : [],
  };
}

const list = (names: string[]) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** The short version, for the chat. */
export function recapNews(recap: RaceRecap, nameOf: (teamId: string) => string): string {
  const { race, champions, top } = recap;
  const won = champions.length ? ` ${list(champions.map(nameOf))} won the league!` : "";
  const best = top ? ` ${list(top.teamIds.map(nameOf))} had the top score with ${plural(top.points, "point").replace(String(top.points), points(top.points))}.` : "";
  return `${race.name} recap.${won}${best}`;
}

/** Everyone who's named in a recap, for finding their names. */
export async function recapNames(league: League, race: Race) {
  const [teams, field] = await Promise.all([getTeams(league.id), getEntries(race.id)]);
  const byId = new Map(teams.map((t) => [t.id, t]));
  const cars = new Map(field.map((e) => [e.driver.id, e]));
  return {
    team: (id: string) => byId.get(id)!,
    teamName: (id: string) => byId.get(id)?.name ?? "A team that left",
    driver: (id: number) => cars.get(id) ?? null,
    driverName: (id: number) => cars.get(id)?.driver.fullName ?? `Driver ${id}`,
  };
}

/** Old enough that nobody is waiting to hear about it, so a league never gets a pile of them at once. */
const STALE_MS = 5 * 24 * 3600_000;

/** Puts the recap of each new race in the league's chat, once. Safe to run as often as you like. */
export async function postRecaps(league: League, now = new Date()): Promise<{ posted: number }> {
  const season = (await getPointsRaces(league.seriesId, league.season)).filter((r) => r.week! >= league.startWeek);
  const chopping = chopRules(league.settings);
  const due = season.filter((r, i) => {
    if (r.status !== "final" || now.getTime() - r.scheduledAt.getTime() > STALE_MS || now < recapDueAt(r)) return false;
    // Wait until it's certain who went home.
    return !chopping || (i + 1) % chopping.every !== 0 || now >= chopOfficialAt(r, season);
  });
  if (!due.length) return { posted: 0 };
  const waiting = new Set((await db.select({ id: leagueRaces.raceId }).from(leagueRaces).where(and(eq(leagueRaces.leagueId, league.id), inArray(leagueRaces.raceId, due.map((r) => r.id)), isNull(leagueRaces.recapAt)))).map((r) => r.id));
  if (!waiting.size) return { posted: 0 };
  const scores = await computeLeagueScores(league);
  if (scores.regularStandings.length < 2) return { posted: 0 };

  let posted = 0;
  for (const race of countedRaces(scores).filter((r) => waiting.has(r.id))) {
    const recap = await getRecap(league, scores, race);
    const names = await recapNames(league, race);
    const picture = await drawRecap(league, recap, names).catch((e) => void console.error("[recap] The picture couldn't be drawn.", e));
    posted += await db.transaction(async (tx) => {
      // Taking the race first means two runs at once can't both post it.
      const claimed = await tx.update(leagueRaces).set({ recapAt: now }).where(and(eq(leagueRaces.leagueId, league.id), eq(leagueRaces.raceId, race.id), isNull(leagueRaces.recapAt))).returning({ id: leagueRaces.raceId });
      if (!claimed.length) return 0;
      const [message] = await tx.insert(leagueMessages).values({ leagueId: league.id, news: true, recapWeek: race.week, body: recapNews(recap, names.teamName) }).returning({ id: leagueMessages.id });
      // With no room left, the link in the message still opens it.
      if (picture && (await hasRoom(tx, picture.webp.length))) await tx.insert(chatPictures).values({ leagueId: league.id, messageId: message!.id, image: picture.webp, bytes: picture.webp.length, width: picture.width, height: picture.height });
      return 1;
    });
  }
  return { posted };
}

/** For the scheduled job. One league's trouble shouldn't keep the others waiting. */
export async function postAllRecaps(): Promise<{ recaps: number }> {
  let recaps = 0;
  for (const { league } of await activeLeagues()) recaps += (await postRecaps(league).catch((e) => void console.error(`[recap] league ${league.id}`, e)))?.posted ?? 0;
  return { recaps };
}
