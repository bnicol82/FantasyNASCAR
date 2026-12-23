import { desc, eq } from "drizzle-orm";
import { cache } from "react";
import { db, drivers, raceEntries, races } from "@/lib/db";
import { scoreDriver, SCORING_PRESETS } from "@/lib/game/scoring";
import { getDriverPool, getRaceStats, type Entry, type PoolDriver, type Race } from "./races";

export type DriverResult = {
  race: Race;
  entry: Entry;
  /** NASCAR points by the app's scoring. Null for exhibitions, which pay none. */
  points: number | null;
};

export const getDriver = cache(async (id: number) => (Number.isSafeInteger(id) && id > 0 && id < 2 ** 31 ? ((await db.query.drivers.findFirst({ where: eq(drivers.id, id) })) ?? null) : null));

/**
 * One driver's season numbers and every finished race we have, newest first, for one series at a time.
 * Opens on the series they race most unless another one they've raced in is asked for.
 */
export async function getDriverView(id: number, wantedSeries?: number) {
  const driver = await getDriver(id);
  if (!driver) return null;
  const rows = await db
    .select({ race: races, entry: raceEntries })
    .from(raceEntries)
    .innerJoin(races, eq(races.id, raceEntries.raceId))
    .where(eq(raceEntries.driverId, id))
    .orderBy(desc(races.scheduledAt));
  const finished = rows.filter((r) => r.race.status === "final" && r.entry.finish != null);

  const latest = finished[0]?.race.season;
  const count = (s: number) => finished.filter((r) => r.race.seriesId === s && r.race.season === latest).length;
  const seriesIds = [...new Set((finished.length ? finished : rows).map((r) => r.race.seriesId))].sort((a, b) => a - b);
  const series = wantedSeries && seriesIds.includes(wantedSeries) ? wantedSeries : ([...seriesIds].sort((a, b) => count(b) - count(a))[0] ?? 1);

  const inSeries = finished.filter((r) => r.race.seriesId === series);
  const stats = await getRaceStats(inSeries.filter((r) => r.race.week != null).map((r) => r.race.id));
  const results: DriverResult[] = inSeries.map((r) => {
    const s = stats.get(r.race.id)?.get(id);
    return { ...r, points: s ? scoreDriver(s, SCORING_PRESETS.nascar).total : null };
  });

  const season = inSeries[0]?.race.season;
  const summary: PoolDriver | null = season ? ((await getDriverPool(series, season)).drivers.find((d) => d.id === id) ?? null) : null;
  const newest = rows.find((r) => r.race.seriesId === series)?.entry;
  return {
    driver, series, seriesIds, season: season ?? null, results, summary,
    car: newest?.carNumber ?? "", team: rows.find((r) => r.race.seriesId === series && r.entry.team)?.entry.team ?? null, make: newest?.manufacturer ?? null,
  };
}
export type DriverView = NonNullable<Awaited<ReturnType<typeof getDriverView>>>;
