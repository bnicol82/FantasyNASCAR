import { z } from "zod";

/**
 * Scoring rules for a league. Everything is a plain number so a commissioner can
 * edit any of it; the presets below are just starting points.
 */
export const scoringSchema = z.object({
  preset: z.enum(["nascar", "stats", "custom"]),
  /** Points for finishing 1st, 2nd, 3rd … Positions past the end of the list score 0. */
  finish: z.array(z.number().min(-100).max(1000)).max(40),
  /** Points for the running order at the end of each stage (1st, 2nd, …). */
  stage: z.array(z.number().min(-100).max(1000)).max(20),
  stageWinBonus: z.number().min(-100).max(1000),
  perLapCompleted: z.number().min(-10).max(10),
  perLapLed: z.number().min(-10).max(10),
  mostLapsLedBonus: z.number().min(-100).max(1000),
  winBonus: z.number().min(-100).max(1000),
  top3Bonus: z.number().min(-100).max(1000),
  top5Bonus: z.number().min(-100).max(1000),
  top10Bonus: z.number().min(-100).max(1000),
  /** When true a winner also collects the top 3, 5 and 10 bonuses. When false only the best one counts. */
  stackBonuses: z.boolean(),
  poleBonus: z.number().min(-100).max(1000),
  fastestLapBonus: z.number().min(-100).max(1000),
  /** Per position gained from the starting spot. Losing positions costs the same amount. */
  perPositionGained: z.number().min(-10).max(10),
  /** Added when a driver does not finish. Usually zero or negative. */
  dnfPenalty: z.number().min(-1000).max(100),
});

export type Scoring = z.infer<typeof scoringSchema>;

const NASCAR_FINISH = [
  55,
  // 2nd is 35 and each spot after that is one fewer, with a floor of 1.
  ...Array.from({ length: 39 }, (_, i) => Math.max(35 - i, 1)),
];
const NASCAR_STAGE = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];

const NONE = {
  stageWinBonus: 0,
  perLapCompleted: 0,
  perLapLed: 0,
  mostLapsLedBonus: 0,
  winBonus: 0,
  top3Bonus: 0,
  top5Bonus: 0,
  top10Bonus: 0,
  stackBonuses: true,
  poleBonus: 0,
  fastestLapBonus: 0,
  perPositionGained: 0,
  dnfPenalty: 0,
};

export const SCORING_PRESETS: Record<"nascar" | "stats", Scoring> = {
  nascar: {
    ...NONE,
    preset: "nascar",
    finish: NASCAR_FINISH,
    stage: NASCAR_STAGE,
    fastestLapBonus: 1,
  },
  stats: {
    ...NONE,
    preset: "stats",
    finish: Array.from({ length: 40 }, (_, i) => 40 - i),
    stage: NASCAR_STAGE,
    perLapCompleted: 0.001,
    perLapLed: 0.01,
    winBonus: 5,
    top3Bonus: 3,
    top5Bonus: 2,
    top10Bonus: 1,
  },
};

export type DriverRaceStats = {
  finish: number | null;
  start: number | null;
  lapsCompleted: number;
  lapsLed: number;
  /** Stage number → position at the end of that stage. */
  stages: Record<string, number>;
  pole: boolean;
  dnf: boolean;
  disqualified: boolean;
  mostLapsLed: boolean;
  fastestLap: boolean;
};

export type ScoreLine = { key: string; label: string; points: number };
export type DriverScore = { total: number; lines: ScoreLine[] };

/** Fractional rules (0.001 per lap) would otherwise leave float dust in the totals. */
export const roundPoints = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;

const ordinal = (n: number) => {
  const rem = n % 100;
  if (rem >= 11 && rem <= 13) return `${n}th`;
  return `${n}${{ 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th"}`;
};

/** Tables go to 40th. Daytona can start 41 or more, and they score like the last spot listed. */
const finishPoints = (finish: number, rules: Pick<Scoring, "finish">) => rules.finish[finish - 1] ?? rules.finish.at(-1) ?? 0;

export function scoreDriver(stats: DriverRaceStats, rules: Scoring): DriverScore {
  const lines: ScoreLine[] = [];
  const add = (key: string, label: string, points: number) => {
    if (points !== 0) lines.push({ key, label, points: roundPoints(points) });
  };

  const { finish } = stats;
  if (finish != null && finish > 0) {
    add("finish", `${ordinal(finish)} place`, finishPoints(finish, rules));

    const tiers = [
      { key: "win", label: "Race win", hit: finish === 1, points: rules.winBonus },
      { key: "top3", label: "Top 3", hit: finish <= 3, points: rules.top3Bonus },
      { key: "top5", label: "Top 5", hit: finish <= 5, points: rules.top5Bonus },
      { key: "top10", label: "Top 10", hit: finish <= 10, points: rules.top10Bonus },
    ].filter((t) => t.hit && t.points !== 0);
    for (const t of rules.stackBonuses ? tiers : tiers.slice(0, 1)) add(t.key, `${t.label} bonus`, t.points);
  }

  // A disqualified driver keeps the last-place finish NASCAR assigns but loses what they earned on track.
  if (!stats.disqualified) {
    for (const [stage, position] of Object.entries(stats.stages).sort(([a], [b]) => Number(a) - Number(b))) {
      if (position < 1) continue;
      add(`stage${stage}`, `Stage ${stage}, ${ordinal(position)}`, rules.stage[position - 1] ?? 0);
      if (position === 1) add(`stage${stage}win`, `Stage ${stage} win bonus`, rules.stageWinBonus);
    }
    add("lapsCompleted", `${stats.lapsCompleted} laps completed`, stats.lapsCompleted * rules.perLapCompleted);
    add("lapsLed", `${stats.lapsLed} laps led`, stats.lapsLed * rules.perLapLed);
    if (stats.mostLapsLed) add("mostLapsLed", "Most laps led", rules.mostLapsLedBonus);
    if (stats.pole) add("pole", "Pole", rules.poleBonus);
    if (stats.fastestLap) add("fastestLap", "Fastest lap", rules.fastestLapBonus);
    if (finish && stats.start) {
      const gained = stats.start - finish;
      add("positions", `${Math.abs(gained)} positions ${gained >= 0 ? "gained" : "lost"}`, gained * rules.perPositionGained);
    }
  }
  if (stats.dnf) add("dnf", "Did not finish", rules.dnfPenalty);

  return { total: roundPoints(lines.reduce((sum, l) => sum + l.points, 0)), lines };
}

type FieldEntry = {
  driverId: number; finish: number | null; lapsLed: number; bestLapTime: number | null;
  stages?: Record<string, number>; officialPoints?: number | null;
};

/**
 * NASCAR never publishes who got the fastest-lap point, but once official points are in, that driver has exactly
 * one more than finish and stages explain.
 */
function fastestByPoints<T extends FieldEntry>(field: T[]): T | null {
  const { nascar } = SCORING_PRESETS;
  const extra = field.filter((e) => {
    if (!e.officialPoints || !e.finish) return false;
    const stages = Object.values(e.stages ?? {}).reduce((sum, position) => sum + (nascar.stage[position - 1] ?? 0), 0);
    return e.officialPoints === finishPoints(e.finish, nascar) + stages + 1;
  });
  return extra.length === 1 ? extra[0]! : null;
}

/** Used live, and when a driver who can't score official points was quickest. */
function fastestByTime<T extends FieldEntry>(field: T[]): T | null {
  const timed = field.filter((e) => e.bestLapTime && e.bestLapTime > 0).sort((a, b) => a.bestLapTime! - b.bestLapTime!);
  if (!timed.length || timed.length < field.filter((e) => e.finish).length / 2) return null;
  // The timing data has glitches, such as a 7-second lap of a road course. Nobody is 15% quicker than the field.
  const typical = timed[Math.floor(timed.length / 2)]!.bestLapTime!;
  return timed.find((e) => e.bestLapTime! >= typical * 0.85) ?? null;
}

/** Awards that depend on the whole field rather than one car. */
export function fieldAwards<T extends FieldEntry>(field: T[]): { mostLapsLed: number | null; fastestLap: number | null } {
  let most: T | null = null;
  for (const e of field) {
    if (e.lapsLed <= 0) continue;
    if (!most || e.lapsLed > most.lapsLed || (e.lapsLed === most.lapsLed && (e.finish ?? 99) < (most.finish ?? 99))) most = e;
  }
  return { mostLapsLed: most?.driverId ?? null, fastestLap: (fastestByPoints(field) ?? fastestByTime(field))?.driverId ?? null };
}
