import type { FeedScheduleRace, LiveFeed } from "./feed";
import { RUN_TYPE_QUALIFYING, RUN_TYPE_RACE } from "./feed";
import { FLAG } from "./flags";

/** Races in each series' postseason, used when the schedule doesn't label them. */
const POSTSEASON_RACES: Record<number, number> = { 1: 10, 2: 9, 3: 7 };

/** Convert a wall-clock time in New York to UTC. Schedule dates come without an offset and are Eastern. */
export function easternToUtc(local: string): Date | null {
  const wall = new Date(`${local.replace(/Z$/, "")}Z`);
  if (Number.isNaN(wall.getTime())) return null;
  const offsetAt = (d: Date) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York", hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(d);
    const p = Object.fromEntries(parts.map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year!, p.month! - 1, p.day, p.hour, p.minute, p.second) - d.getTime();
  };
  // Second pass settles times near a daylight saving change.
  const guess = new Date(wall.getTime() - offsetAt(wall));
  return new Date(wall.getTime() - offsetAt(guess));
}

/** Races are listed at midnight until NASCAR announces when they start. */
const startUnknown = (r: FeedScheduleRace) =>
  /T00:00(:00)?$/.test(r.race_date || r.date_scheduled) && !r.schedule.some((e) => e.run_type === RUN_TYPE_RACE && e.start_time_utc);

export function raceStart(r: FeedScheduleRace): Date | null {
  const race = r.schedule.find((e) => e.run_type === RUN_TYPE_RACE && e.start_time_utc);
  if (race) {
    const d = new Date(`${race.start_time_utc.replace(/Z$/, "")}Z`);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return easternToUtc(r.race_date || r.date_scheduled);
}

type StageFields = Pick<FeedScheduleRace, "stage_1_laps" | "stage_2_laps" | "stage_3_laps" | "stage_4_laps">;
export const stageLengths = (r: StageFields) => [r.stage_1_laps, r.stage_2_laps, r.stage_3_laps, r.stage_4_laps].filter((n) => n > 0);

/** The schedule leaves out the Coca-Cola 600's fourth stage, so three stages that stop well short mean there's one more. */
function scheduleStages(r: FeedScheduleRace) {
  const stages = stageLengths(r);
  const left = r.scheduled_laps - stages.reduce((a, b) => a + b, 0);
  // Races cut short by rain also come up short, but only once they're over.
  return stages.length === 3 && !r.winner_driver_id && left > r.scheduled_laps * 0.15 ? [...stages, left] : stages;
}

export type ParsedRace = {
  id: number; seriesId: number; season: number; week: number | null; name: string; trackName: string;
  scheduledAt: Date; startTbd: boolean; qualifyingAt: Date | null; tv: string | null; laps: number; distance: number; stageLaps: number[];
  isPlayoff: boolean; winnerDriverId: number | null;
};

/** The first qualifying session of the weekend. At Daytona that's days before the race. */
function qualifyingStart(r: FeedScheduleRace, race: Date): Date | null {
  const times = r.schedule
    .filter((s) => s.run_type === RUN_TYPE_QUALIFYING && s.start_time_utc)
    .map((s) => new Date(`${s.start_time_utc.replace(/Z$/, "")}Z`))
    .filter((d) => d < race && race.getTime() - d.getTime() < 10 * 86_400_000);
  return times.length ? new Date(Math.min(...times.map(Number))) : null;
}

export function parseSchedule(rows: FeedScheduleRace[]): ParsedRace[] {
  const out: ParsedRace[] = [];
  for (const seriesId of [1, 2, 3]) {
    const races = rows
      .filter((r) => r.series_id === seriesId)
      .map((r) => ({ r, at: raceStart(r) }))
      .filter((x): x is { r: FeedScheduleRace; at: Date } => x.at !== null)
      .sort((a, b) => a.at.getTime() - b.at.getTime());
    const points = races.filter(({ r }) => r.race_type_id === 1);
    const labelled = points.some(({ r }) => r.playoff_round > 0);
    const firstPostseason = points.length - POSTSEASON_RACES[seriesId]!;
    let week = 0;
    for (const { r, at } of races) {
      const isPoints = r.race_type_id === 1;
      if (isPoints) week++;
      out.push({
        id: r.race_id,
        seriesId,
        season: r.race_season,
        week: isPoints ? week : null,
        name: r.race_name,
        trackName: r.track_name,
        scheduledAt: at,
        startTbd: startUnknown(r),
        qualifyingAt: qualifyingStart(r, at),
        tv: r.television_broadcaster || null,
        laps: r.scheduled_laps,
        distance: r.scheduled_distance,
        stageLaps: scheduleStages(r),
        isPlayoff: isPoints && (labelled ? r.playoff_round > 0 : firstPostseason > 0 && week > firstPostseason),
        winnerDriverId: r.winner_driver_id || null,
      });
    }
  }
  return out;
}

export const lapsLedCount = (segments: { start_lap: number; end_lap: number }[]) =>
  segments.reduce((sum, s) => (s.end_lap >= s.start_lap && s.end_lap > 0 ? sum + s.end_lap - Math.max(s.start_lap, 1) + 1 : sum), 0);

/** What the live feed says about one race, or null when it is showing something else. */
export function readLive(live: LiveFeed, raceId: number): { phase: "waiting" | "racing" | "checkered"; lap: number; stage: number | null; flag: number } | null {
  if (live.race_id !== raceId) return null;
  const base = { lap: live.lap_number, stage: live.stage?.stage_num || null, flag: live.flag_state };
  // Practice and qualifying share the race's id.
  if (live.run_type !== RUN_TYPE_RACE) return { phase: "waiting", lap: 0, stage: null, flag: FLAG.inactive };
  if (live.flag_state === FLAG.checkered) return { phase: "checkered", ...base };
  if (live.flag_state === FLAG.inactive && live.laps_in_race > 0 && live.lap_number >= live.laps_in_race) {
    return { phase: "checkered", ...base };
  }
  const started = live.lap_number > 0 || live.flag_state === FLAG.green;
  return { phase: started ? "racing" : "waiting", ...base };
}

const SUFFIX = /^(jr|sr|ii|iii|iv)\.?$/i;

/** Feeds decorate names with markers such as "#" for rookies and "(i)" for ineligible drivers. */
export function cleanName(raw: string): { full: string; first: string; last: string } {
  const full = raw.replace(/\([^)]*\)/g, " ").replace(/[*#]/g, " ").replace(/\s+/g, " ").trim();
  const words = full.split(" ");
  let tail = words.length > 2 && SUFFIX.test(words.at(-1)!) ? 2 : 1;
  // "van Gisbergen", which some feeds write as "Van Gisbergen".
  while (words.length - tail > 1 && /^(van|von|der|de|di|da|del|la)$/i.test(words[words.length - tail - 1]!)) tail++;
  return { full, first: words.slice(0, -tail).join(" "), last: words.slice(-tail).join(" ") };
}

const MAKES: Record<string, string> = { chv: "Chevrolet", chevrolet: "Chevrolet", chevy: "Chevrolet", frd: "Ford", ford: "Ford", tyt: "Toyota", toyota: "Toyota", ram: "Ram" };
export const makeName = (raw: string) => MAKES[raw.toLowerCase()] ?? (raw || null);
