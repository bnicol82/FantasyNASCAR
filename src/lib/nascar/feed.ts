import { z } from "zod";

/**
 * NASCAR's public JSON feeds, the same ones nascar.com reads. They are undocumented, so every
 * field we rely on is parsed here and nowhere else. If NASCAR changes something, this is the file to fix.
 */
const BASE = (process.env.NASCAR_FEED_BASE || "https://cf.nascar.com").replace(/\/$/, "");

export class FeedError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "FeedError";
  }
}

async function get<T>(path: string, schema: z.ZodType<T>, timeoutMs = 10_000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/${path}`, {
      cache: "no-store",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (cause) {
    throw new FeedError(`NASCAR feed unreachable: ${path} (${(cause as Error).message})`);
  }
  if (!res.ok) throw new FeedError(`NASCAR feed returned ${res.status}: ${path}`, res.status);
  const parsed = schema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) {
    throw new FeedError(`NASCAR feed changed shape: ${path} (${z.prettifyError(parsed.error).slice(0, 300)})`);
  }
  return parsed.data;
}

const num = z.coerce.number().catch(0);
const str = z.string().nullish().transform((v) => v?.trim() ?? "");
const list = <T extends z.ZodType>(item: T) => z.array(item).nullish().transform((v) => v ?? []);

const scheduleRace = z.object({
  race_id: z.number(),
  series_id: num,
  race_season: num,
  race_name: str,
  /** 1 is a points race. Exhibitions and qualifying races use other values. */
  race_type_id: num,
  track_name: str,
  race_date: str,
  date_scheduled: str,
  scheduled_distance: num,
  scheduled_laps: num,
  stage_1_laps: num,
  stage_2_laps: num,
  stage_3_laps: num,
  stage_4_laps: num,
  winner_driver_id: num,
  playoff_round: num,
  television_broadcaster: str,
  schedule: list(z.object({ event_name: str, run_type: num, start_time_utc: str })),
});
export type FeedScheduleRace = z.infer<typeof scheduleRace>;

const weekendFeed = z.object({
  weekend_race: list(
    z.object({
      race_id: z.number(),
      pole_winner_driver_id: num,
      total_race_time: str,
      stage_1_laps: num,
      stage_2_laps: num,
      stage_3_laps: num,
      stage_4_laps: num,
      results: list(
        z.object({
          driver_id: num,
          driver_fullname: str,
          car_number: str,
          team_name: str,
          car_make: str,
          starting_position: num,
          finishing_position: num,
          laps_completed: num,
          laps_led: num,
          points_earned: num,
          finishing_status: str,
          disqualified: z.boolean().nullish().transform(Boolean),
        }),
      ),
      stage_results: list(
        z.object({
          stage_number: num,
          results: list(z.object({ driver_id: num, finishing_position: num })),
        }),
      ),
    }),
  ),
});

const stagePoints = list(
  z.object({
    race_id: num,
    stage_number: num,
    results: list(z.object({ driver_id: num, position: num })),
  }),
);

const liveFeed = z.object({
  race_id: z.number(),
  series_id: num,
  /** 1 practice, 2 qualifying, 3 race. */
  run_type: num,
  lap_number: num,
  laps_in_race: num,
  /** 1 green, 2 caution, 3 red, 4 checkered, 8 warm-up, 9 not active. */
  flag_state: num,
  stage: z.object({ stage_num: num }).nullish(),
  vehicles: list(
    z.object({
      vehicle_number: str,
      vehicle_manufacturer: str,
      running_position: num,
      starting_position: num,
      laps_completed: num,
      best_lap_time: num,
      laps_led: list(z.object({ start_lap: num, end_lap: num })),
      driver: z.object({ driver_id: num, full_name: str }),
    }),
  ),
});
export type LiveFeed = z.infer<typeof liveFeed>;

const driversFeed = z.object({
  response: list(
    z.object({
      Nascar_Driver_ID: num,
      First_Name: str,
      Last_Name: str,
      Full_Name: str,
      Team: str,
      Badge: str,
      Image: str,
      Firesuit_Image: str,
      Image_Transparent: str,
      Driver_Page: str,
    }),
  ),
});

export const RUN_TYPE_QUALIFYING = 2;
export const RUN_TYPE_RACE = 3;

export const feed = {
  async schedule(season: number): Promise<FeedScheduleRace[]> {
    const data = await get(`cacher/${season}/race_list_basic.json`, z.record(z.string(), list(scheduleRace)));
    return Object.entries(data).filter(([key]) => /^series_[123]$/.test(key)).flatMap(([, races]) => races);
  },
  weekend: (season: number, series: number, raceId: number) =>
    get(`cacher/${season}/${series}/${raceId}/weekend-feed.json`, weekendFeed).then((d) => d.weekend_race[0] ?? null),
  stagePoints: (season: number, series: number, raceId: number) =>
    get(`cacher/${season}/${series}/${raceId}/live-stage-points.json`, stagePoints),
  /** Whatever session is on track right now, in any series. Check race_id before using it. */
  live: () => get("live/feeds/live-feed.json", liveFeed, 5_000),
  /** The last live snapshot NASCAR kept for a finished race. */
  liveArchive: (series: number, raceId: number) =>
    get(`cacher/live/series_${series}/${raceId}/live-feed.json`, liveFeed),
  drivers: () => get("cacher/drivers.json", driversFeed, 20_000).then((d) => d.response),
};
