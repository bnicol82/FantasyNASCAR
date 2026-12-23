import { and, asc, desc, eq, gt, inArray, isNotNull, or } from "drizzle-orm";
import { cache } from "react";
import { db, drivers, raceEntries, races } from "@/lib/db";
import { fieldAwards, scoreDriver, SCORING_PRESETS, type DriverRaceStats } from "@/lib/game/scoring";

export type Race = typeof races.$inferSelect;
export type Entry = typeof raceEntries.$inferSelect;

export const getRace = cache(async (id: number) => (await db.query.races.findFirst({ where: eq(races.id, id) })) ?? null);

export const getSeasonRaces = cache(async (seriesId: number, season: number) =>
  db.select().from(races).where(and(eq(races.seriesId, seriesId), eq(races.season, season))).orderBy(asc(races.scheduledAt)),
);

/** Points races only: the ones leagues play. */
export const getPointsRaces = cache(async (seriesId: number, season: number) =>
  (await getSeasonRaces(seriesId, season)).filter((r) => r.week != null),
);

/** The race on track now, otherwise the next one up. */
export function focusRace<T extends Pick<Race, "status" | "scheduledAt">>(list: T[], now = new Date()): T | null {
  // Rain can push a race back a day or two, and it's still the one people care about until it's run.
  const pending = list.find((r) => r.status === "live" || (r.status === "scheduled" && r.scheduledAt.getTime() > now.getTime() - 48 * 3600_000));
  return pending ?? null;
}

/** Whether every race has been run, or never will be. */
export const seasonOver = (list: Pick<Race, "status" | "scheduledAt">[], now = new Date()) => list.length > 0 && focusRace(list, now) === null;

/** Season people are playing now: the one with the next points race, or the latest if none is scheduled. */
export const currentSeason = cache(async (seriesId: number) => {
  const [next] = await db
    .select({ season: races.season })
    .from(races)
    .where(and(eq(races.seriesId, seriesId), isNotNull(races.week), or(eq(races.status, "live"), and(eq(races.status, "scheduled"), gt(races.scheduledAt, new Date())))))
    .orderBy(asc(races.scheduledAt))
    .limit(1);
  if (next) return next.season;
  const [last] = await db.select({ season: races.season }).from(races).where(eq(races.seriesId, seriesId)).orderBy(desc(races.season)).limit(1);
  return last?.season ?? new Date().getUTCFullYear();
});

export const getEntries = cache(async (raceId: number) =>
  db
    .select({ entry: raceEntries, driver: drivers })
    .from(raceEntries)
    .innerJoin(drivers, eq(drivers.id, raceEntries.driverId))
    .where(eq(raceEntries.raceId, raceId))
    .orderBy(asc(raceEntries.finish), asc(raceEntries.start), asc(raceEntries.driverId)),
);

const NOT_A_DNF = new Set(["", "running"]);

export function toStats(entry: Entry, awards: ReturnType<typeof fieldAwards>): DriverRaceStats {
  return {
    finish: entry.finish,
    start: entry.start,
    lapsCompleted: entry.lapsCompleted,
    lapsLed: entry.lapsLed,
    stages: entry.stages,
    pole: entry.pole,
    dnf: !entry.disqualified && !NOT_A_DNF.has((entry.status ?? "").toLowerCase()),
    disqualified: entry.disqualified,
    mostLapsLed: awards.mostLapsLed === entry.driverId,
    fastestLap: awards.fastestLap === entry.driverId,
  };
}

/** Race id → driver id → the numbers scoring needs. */
export async function getRaceStats(raceIds: number[]) {
  const out = new Map<number, Map<number, DriverRaceStats>>();
  if (!raceIds.length) return out;
  const rows = await db.select().from(raceEntries).where(inArray(raceEntries.raceId, raceIds));
  const byRace = Map.groupBy(rows, (r) => r.raceId);
  for (const [raceId, field] of byRace) {
    const awards = fieldAwards(field);
    out.set(raceId, new Map(field.map((e) => [e.driverId, toStats(e, awards)])));
  }
  return out;
}

export type PoolDriver = {
  id: number;
  name: string;
  first: string;
  last: string;
  photo: string | null;
  car: string;
  team: string | null;
  make: string | null;
  rank: number;
  starts: number;
  wins: number;
  top5: number;
  top10: number;
  avgFinish: number | null;
  points: number;
  lapsLed: number;
  /** Up to five most recent finishes, newest first. */
  recent: number[];
};

/**
 * Everyone who has raced in the series this season with their numbers so far, best first.
 * Until this season has a result, last season's drivers and stats stand in so preseason drafts work.
 */
export const getDriverPool = cache(async (seriesId: number, season: number): Promise<{ drivers: PoolDriver[]; statsSeason: number }> => {
  const load = (s: number) =>
    db
      .select({ entry: raceEntries, driver: drivers, week: races.week, status: races.status })
      .from(raceEntries)
      .innerJoin(races, eq(races.id, raceEntries.raceId))
      .innerJoin(drivers, eq(drivers.id, raceEntries.driverId))
      .where(and(eq(races.seriesId, seriesId), eq(races.season, s), isNotNull(races.week)))
      .orderBy(desc(races.scheduledAt));

  const current = await load(season);
  const hasResults = current.some((r) => r.status === "final" && r.entry.finish != null);
  const rows = hasResults ? current : [...current, ...(await load(season - 1))];
  const byRace = Map.groupBy(rows, (r) => r.entry.raceId);
  const awards = new Map([...byRace].map(([id, field]) => [id, fieldAwards(field.map((f) => f.entry))]));

  const pool = [...Map.groupBy(rows, (r) => r.driver.id).values()].map((list) => {
    const latest = list[0]!;
    const done = list.filter((r) => r.status === "final" && r.entry.finish != null);
    const finishes = done.map((r) => r.entry.finish!);
    const within = (n: number) => finishes.filter((f) => f <= n).length;
    return {
      id: latest.driver.id,
      name: latest.driver.fullName,
      first: latest.driver.firstName,
      last: latest.driver.lastName,
      photo: latest.driver.photoUrl,
      car: latest.entry.carNumber,
      team: list.find((r) => r.entry.team)?.entry.team ?? null,
      make: latest.entry.manufacturer,
      rank: 0,
      starts: done.length,
      wins: within(1),
      top5: within(5),
      top10: within(10),
      avgFinish: finishes.length ? finishes.reduce((a, b) => a + b, 0) / finishes.length : null,
      points: done.reduce((sum, r) => sum + scoreDriver(toStats(r.entry, awards.get(r.entry.raceId)!), SCORING_PRESETS.nascar).total, 0),
      lapsLed: done.reduce((sum, r) => sum + r.entry.lapsLed, 0),
      recent: finishes.slice(0, 5),
    };
  });
  pool.sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
  pool.forEach((d, i) => (d.rank = i + 1));
  return { drivers: pool, statsSeason: hasResults ? season : season - 1 };
});
