import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { db, drivers, raceEntries, races, syncState } from "@/lib/db";
import { FeedError, feed, RUN_TYPE_RACE } from "./feed";
import { FLAG } from "./flags";
import { cleanName, lapsLedCount, makeName, parseSchedule, readLive, stageLengths } from "./parse";

type Race = typeof races.$inferSelect;
type EntryInsert = typeof raceEntries.$inferInsert;

const excluded = (column: string) => sql.raw(`excluded."${column}"`);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/* ---------- coordination ---------- */

/** Claim a refresh. Only one caller gets `true` per interval, however many requests arrive together. */
async function claim(key: string, everyMs: number): Promise<boolean> {
  const rows = await db
    .insert(syncState)
    .values({ key, attemptedAt: new Date() })
    .onConflictDoUpdate({
      target: syncState.key,
      set: { attemptedAt: new Date() },
      setWhere: lt(syncState.attemptedAt, new Date(Date.now() - everyMs)),
    })
    .returning({ key: syncState.key });
  return rows.length > 0;
}

async function track<T>(key: string, work: () => Promise<T>): Promise<T | null> {
  try {
    const result = await work();
    await db.update(syncState).set({ succeededAt: new Date(), error: null }).where(eq(syncState.key, key));
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!(error instanceof FeedError)) console.error(`[sync] ${key}`, error);
    await db.update(syncState).set({ error: message.slice(0, 500) }).where(eq(syncState.key, key));
    return null;
  }
}

/* ---------- schedule and drivers ---------- */

export async function syncSchedule(season: number) {
  const rows = parseSchedule(await feed.schedule(season));
  if (!rows.length) return 0;
  await db
    .insert(races)
    .values(rows.map((r) => ({ ...r, status: r.winnerDriverId ? ("final" as const) : ("scheduled" as const) })))
    .onConflictDoUpdate({
      target: races.id,
      set: {
        week: excluded("week"), name: excluded("name"), trackName: excluded("track_name"), scheduledAt: excluded("scheduled_at"),
        startTbd: excluded("start_tbd"),
        tv: excluded("tv"), laps: excluded("laps"), distance: excluded("distance"), isPlayoff: excluded("is_playoff"),
        winnerDriverId: excluded("winner_driver_id"),
        // The race weekend feed can list a stage the schedule doesn't; keep the fuller list.
        stageLaps: sql`case when jsonb_array_length(excluded.stage_laps) >= jsonb_array_length(${races.stageLaps}) then excluded.stage_laps else ${races.stageLaps} end`,
        // A winner ends the race. Otherwise the live sync owns the status.
        status: sql`case when excluded.winner_driver_id is not null then 'final'::race_status else ${races.status} end`,
      },
    });
  return rows.length;
}

export async function syncDriverPhotos() {
  const known = new Set((await db.select({ id: drivers.id }).from(drivers)).map((d) => d.id));
  const seen = new Map<number, string>();
  for (const d of await feed.drivers()) {
    // "Image" is usually the driver's helmet, so it's the last choice.
    const photo = [d.Firesuit_Image, d.Image_Transparent, d.Image].find((u) => /^https:\/\//.test(u) && !/default\.|silhouette/i.test(u));
    if (photo && known.has(d.Nascar_Driver_ID)) seen.set(d.Nascar_Driver_ID, photo);
  }
  if (seen.size) {
    const values = sql.join([...seen].map(([id, url]) => sql`(${id}::int, ${url}::text)`), sql`, `);
    await db.execute(sql`update drivers set photo_url = v.url from (values ${values}) as v(id, url) where drivers.id = v.id and drivers.photo_url is distinct from v.url`);
  }
  return seen.size;
}

/* ---------- results ---------- */

/**
 * Several races sync at once and share most of their drivers. Writing rows in one fixed order means two syncs can
 * wait for each other but never deadlock.
 */
async function upsertDrivers(rows: { id: number; name: string }[]) {
  const values = [...new Map(rows.map((r) => [r.id, r])).values()].sort((a, b) => a.id - b.id).map((r) => {
    const n = cleanName(r.name);
    return { id: r.id, fullName: n.full, firstName: n.first, lastName: n.last };
  });
  if (!values.length) return;
  await db.insert(drivers).values(values).onConflictDoUpdate({
    target: drivers.id,
    set: { fullName: excluded("full_name"), firstName: excluded("first_name"), lastName: excluded("last_name") },
  });
}

const byDriver = (a: EntryInsert, b: EntryInsert) => a.driverId - b.driverId;

/** NASCAR lists only stages that pay points: never the last one, but always the third in a four-stage race. */
const stagesByDriver = (stages: { stage: number; results: { driverId: number; position: number }[] }[]) => {
  const out = new Map<number, Record<string, number>>();
  for (const s of stages) {
    if (s.stage < 1) continue;
    for (const r of s.results) {
      if (!r.driverId || !r.position) continue;
      out.set(r.driverId, { ...out.get(r.driverId), [String(s.stage)]: r.position });
    }
  }
  return out;
};

const fetchStages = async (race: Race, lap = Infinity) => {
  const rows = (await feed.stagePoints(race.season, race.seriesId, race.id).catch(() => []))
    // Mid-race, count a stage only once it's over.
    .filter((s) => race.stageLaps.slice(0, s.stage_number).reduce((a, b) => a + b, 0) <= lap);
  return stagesByDriver(rows.map((s) => ({ stage: s.stage_number, results: s.results.map((r) => ({ driverId: r.driver_id, position: r.position })) })));
};

/** Entry list before the race, full results after it. Marks the race final once NASCAR posts a race time. */
export async function syncWeekend(race: Race) {
  const weekend = await feed.weekend(race.season, race.seriesId, race.id);
  // A driver can be listed in two cars after failing to qualify one of them. The car that raced counts.
  const raced = (r: { finishing_position: number; starting_position: number }) => Number(r.finishing_position > 0) * 2 + Number(r.starting_position > 0);
  const byId = new Map<number, NonNullable<typeof weekend>["results"][number]>();
  for (const r of weekend?.results ?? []) {
    const other = byId.get(r.driver_id);
    if (r.driver_id > 0 && (!other || raced(r) > raced(other))) byId.set(r.driver_id, r);
  }
  const results = [...byId.values()];
  if (!weekend || !results.length) return false;
  const finished = weekend.total_race_time !== "" && results.some((r) => r.finishing_position === 1);

  let stages = stagesByDriver(
    weekend.stage_results.map((s) => ({
      stage: s.stage_number,
      results: s.results.map((r) => ({ driverId: r.driver_id, position: r.finishing_position })),
    })),
  );
  const bestLaps = new Map<number, number>();
  if (finished) {
    if (!stages.size) stages = await fetchStages(race);
    const archive = await feed.liveArchive(race.seriesId, race.id).catch(() => null);
    // Practice and qualifying snapshots are filed under the same race id.
    if (archive?.race_id === race.id && archive.run_type === RUN_TYPE_RACE) {
      for (const v of archive.vehicles) if (v.best_lap_time > 0) bestLaps.set(v.driver.driver_id, v.best_lap_time);
    }
  }

  await upsertDrivers(results.map((r) => ({ id: r.driver_id, name: r.driver_fullname })));
  const rows: EntryInsert[] = results.map((r) => ({
    raceId: race.id,
    driverId: r.driver_id,
    carNumber: r.car_number,
    team: r.team_name || null,
    manufacturer: makeName(r.car_make),
    start: r.starting_position || null,
    finish: finished ? r.finishing_position || null : null,
    lapsCompleted: finished ? r.laps_completed : 0,
    lapsLed: finished ? r.laps_led : 0,
    stages: stages.get(r.driver_id) ?? {},
    pole: weekend.pole_winner_driver_id ? r.driver_id === weekend.pole_winner_driver_id : r.starting_position === 1,
    status: r.finishing_status || null,
    disqualified: r.disqualified,
    bestLapTime: bestLaps.get(r.driver_id) ?? null,
    officialPoints: finished ? r.points_earned : null,
  })).sort(byDriver);

  await db.transaction(async (tx) => {
    // A withdrawn car must not linger on the entry list or in the results.
    await tx.delete(raceEntries).where(
      and(eq(raceEntries.raceId, race.id), sql`${raceEntries.driverId} <> all(${sql.param(rows.map((r) => r.driverId))}::int[])`),
    );
    await tx.insert(raceEntries).values(rows).onConflictDoUpdate({
      target: [raceEntries.raceId, raceEntries.driverId],
      set: {
        carNumber: excluded("car_number"), team: excluded("team"), manufacturer: excluded("manufacturer"), start: excluded("start"), pole: excluded("pole"),
        ...(finished && {
          finish: excluded("finish"), lapsCompleted: excluded("laps_completed"), lapsLed: excluded("laps_led"),
          stages: sql`case when excluded.stages <> '{}'::jsonb then excluded.stages else ${raceEntries.stages} end`,
          status: excluded("status"), disqualified: excluded("disqualified"), officialPoints: excluded("official_points"),
          // The live feed may already have given us this when the archive is missing.
          bestLapTime: sql`coalesce(excluded.best_lap_time, ${raceEntries.bestLapTime})`,
        }),
      },
    });
    const stageLaps = stageLengths(weekend);
    await tx.update(races).set({ resultsSyncedAt: new Date(), ...(stageLaps.length >= race.stageLaps.length && { stageLaps }), ...(finished && { status: "final" as const }) }).where(eq(races.id, race.id));
  });
  return finished;
}

/* ---------- live ---------- */

/**
 * Read the live feed for a race that should be running. Everyone watching shares one request per
 * `maxAgeMs`; garage swaps pass 0 because they need to know the stage right now.
 */
export async function refreshLive(raceId: number, maxAgeMs = 10_000): Promise<Race | null> {
  const cutoff = new Date(Date.now() - maxAgeMs);
  const [race] = await db
    .update(races)
    .set({ liveAttemptedAt: new Date() })
    .where(
      and(
        eq(races.id, raceId),
        ne(races.status, "final"),
        lte(races.scheduledAt, new Date()),
        maxAgeMs > 0 ? or(isNull(races.liveAttemptedAt), lt(races.liveAttemptedAt, cutoff)) : undefined,
      ),
    )
    .returning();
  if (race) {
    try {
      await syncLive(race);
    } catch (error) {
      console.warn(`[live] ${(error as Error).message}`);
    }
  }
  return (await db.query.races.findFirst({ where: eq(races.id, raceId) })) ?? null;
}

async function syncLive(race: Race) {
  const live = await feed.live();
  const now = readLive(live, race.id);
  if (!now) {
    // The feed has moved on to another session. If ours has finished, the results are posted by now.
    if (await claim(`finish:${race.id}`, 5 * MINUTE)) await track(`finish:${race.id}`, () => syncWeekend(race));
    return;
  }
  if (now.phase === "waiting") {
    await db.update(races).set({ liveCheckedAt: new Date(), flag: now.flag }).where(eq(races.id, race.id));
    return;
  }

  const cars = live.vehicles.filter((v) => v.driver.driver_id > 0);
  const stages = now.lap >= (race.stageLaps[0] ?? Infinity) || (now.stage ?? 1) > 1 || now.phase === "checkered" ? await fetchStages(race, now.lap) : new Map();
  await upsertDrivers(cars.map((v) => ({ id: v.driver.driver_id, name: v.driver.full_name })));
  if (cars.length) {
    const rows: EntryInsert[] = cars.map((v) => ({
      raceId: race.id,
      driverId: v.driver.driver_id,
      carNumber: v.vehicle_number,
      manufacturer: makeName(v.vehicle_manufacturer),
      start: v.starting_position || null,
      finish: v.running_position || null,
      lapsCompleted: v.laps_completed,
      lapsLed: lapsLedCount(v.laps_led),
      stages: stages.get(v.driver.driver_id) ?? {},
      pole: v.starting_position === 1,
      bestLapTime: v.best_lap_time || null,
    })).sort(byDriver);
    await db.insert(raceEntries).values(rows).onConflictDoUpdate({
      target: [raceEntries.raceId, raceEntries.driverId],
      set: {
        carNumber: excluded("car_number"), start: excluded("start"), finish: excluded("finish"),
        lapsCompleted: excluded("laps_completed"), lapsLed: excluded("laps_led"), bestLapTime: excluded("best_lap_time"),
        stages: sql`case when excluded.stages <> '{}'::jsonb then excluded.stages else ${raceEntries.stages} end`,
      },
    });
  }
  await db
    .update(races)
    .set({
      status: "live",
      // Never step backwards: a late response from a slow request must not reopen the garage.
      currentLap: sql`greatest(${races.currentLap}, ${now.lap}::int)`,
      currentStage: sql`greatest(${races.currentStage}, ${now.stage}::int)`,
      flag: now.flag,
      liveCheckedAt: new Date(),
    })
    .where(and(eq(races.id, race.id), ne(races.status, "final")));

  if (now.flag === FLAG.checkered || now.phase === "checkered") {
    if (await claim(`finish:${race.id}`, MINUTE)) await track(`finish:${race.id}`, () => syncWeekend(race));
  }
}

/* ---------- keeping everything current ---------- */

export function activeSeasons(now = new Date()): number[] {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  // Next year's schedule comes out in the fall. Last year's results rank drivers until new ones exist.
  return [year, ...(month >= 8 ? [year + 1] : []), ...(month <= 2 ? [year - 1] : [])];
}

async function refreshSchedules(force: boolean) {
  await Promise.all(
    activeSeasons().map(async (season) => {
      const key = `schedule:${season}`;
      if (await claim(key, force ? 0 : 6 * HOUR)) await track(key, () => syncSchedule(season));
    }),
  );
}

/** Races whose entry list or results need another look, soonest-relevant first. */
async function racesNeedingData(limit: number) {
  const now = Date.now();
  return db
    .select()
    .from(races)
    .where(
      or(
        and(lt(races.scheduledAt, new Date(now)), isNull(races.resultsSyncedAt)),
        and(lt(races.scheduledAt, new Date(now - 3 * HOUR)), ne(races.status, "final"), gte(races.scheduledAt, new Date(now - 14 * DAY))),
        // Penalties and disqualifications are applied in the days after a race.
        and(eq(races.status, "final"), gte(races.scheduledAt, new Date(now - 8 * DAY)), lt(races.resultsSyncedAt, new Date(now - 12 * HOUR))),
        and(gte(races.scheduledAt, new Date(now)), lt(races.scheduledAt, new Date(now + 6 * DAY))),
      ),
    )
    .orderBy(asc(races.seriesId), desc(races.scheduledAt))
    .limit(limit);
}

/**
 * Bring stored data up to date within a time budget. Safe to call from every request: each piece of
 * work is claimed first, so repeated calls do nothing until the interval passes.
 */
export async function refreshAll({ budgetMs = 40_000, force = false } = {}) {
  const deadline = Date.now() + budgetMs;
  await refreshSchedules(force);
  const queue = await racesNeedingData(250);
  let done = 0;
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let race = queue.shift(); race && Date.now() < deadline; race = queue.shift()) {
        const key = `results:${race.id}`;
        const upcoming = race.scheduledAt.getTime() > Date.now();
        if (!(await claim(key, upcoming ? 3 * HOUR : 20 * MINUTE))) continue;
        const target = race;
        await track(key, () => syncWeekend(target));
        done++;
      }
    }),
  );
  if (Date.now() < deadline && (await claim("driver-photos", 20 * HOUR))) await track("driver-photos", syncDriverPhotos);
  return { racesRefreshed: done, remaining: queue.length };
}

/** First visit after a deploy: there is nothing to show until the schedule arrives, so wait for it. */
export async function ensureBootstrapped() {
  const any = await db.select({ id: races.id }).from(races).limit(1);
  if (!any.length) await refreshSchedules(false);
}

export async function syncHealth() {
  const keys = activeSeasons().map((s) => `schedule:${s}`);
  const rows = await db.select().from(syncState).where(inArray(syncState.key, keys));
  const ok = rows.map((r) => r.succeededAt).filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  const current = rows.find((r) => r.key === keys[0]);
  return { updatedAt: ok, error: current?.error ?? null };
}
