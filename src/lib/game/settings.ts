import { z } from "zod";

export const FORMATS = ["season_draft", "weekly_starts", "weekly_draft", "one_and_done"] as const;
export type LeagueFormat = (typeof FORMATS)[number];

export const FORMAT_INFO: Record<LeagueFormat, { name: string; short: string; summary: string; details: string[] }> = {
  season_draft: {
    name: "Season draft",
    short: "Draft once, keep your drivers all year",
    summary: "Each driver belongs to one team. Draft before the season, then set a lineup from your roster every week.",
    details: ["Live snake draft", "Exclusive rosters", "Free agent pickups"],
  },
  weekly_starts: {
    name: "Weekly starts",
    short: "Pick anyone, but only so many times",
    summary: "Choose any drivers each week. Every driver has a limited number of starts, so spend the favorites wisely.",
    details: ["Any driver, any week", "Start cap per driver", "Join at any time"],
  },
  weekly_draft: {
    name: "Weekly draft",
    short: "A fresh draft before every race",
    summary: "Rosters reset each week. Draft again before every race, with the order set by standings, rotation or luck.",
    details: ["New draft each race", "Exclusive for the week", "Flexible draft order"],
  },
  one_and_done: {
    name: "36 for 36",
    short: "One driver a race, each driver once",
    summary: "Pick one driver for each race. Once you've used a driver, they're gone for the season. The highest total at the end wins.",
    details: ["One pick per race", "No repeats all season", "Nobody gets knocked out"],
  },
};

/** Formats where any driver in the field can be picked, instead of drivers a team drafted. */
export const isOpenPool = (f: LeagueFormat) => f === "weekly_starts" || f === "one_and_done";

export const STANDINGS = ["points", "head_to_head", "chopped"] as const;
export const STANDINGS_INFO: Record<(typeof STANDINGS)[number], { name: string; summary: string }> = {
  points: { name: "Total points", summary: "Every team's points add up all season. The highest total wins the league." },
  head_to_head: { name: "Head to head", summary: "Face one other team each race. The higher score gets the win, and the best record leads the league. Total points break ties." },
  chopped: { name: "Chopped", summary: "The lowest score goes home, race after race, until one team is left. Also known as a guillotine league." },
};

export const CHAMPIONSHIP = ["race", "points"] as const;
export const CHAMPIONSHIP_INFO: Record<(typeof CHAMPIONSHIP)[number], { name: string; summary: string }> = {
  race: { name: "Win the last race", summary: "Of the three teams left, whoever scores the most in the championship race wins it all." },
  points: { name: "Most playoff points", summary: "Of the three teams left, whoever has the most total points from the whole playoffs wins it all." },
};
export const DEFAULT_PLAYOFFS = { enabled: false, teams: 6, bonus: [50, 40, 30, 20, 10, 0], championship: "race" as (typeof CHAMPIONSHIP)[number] };

export const DEFAULT_CHOPPED = { every: 1, out: 1 };

/** What can still change between the start of qualifying and the green flag, in leagues that lock at qualifying. */
export type LateRules = { changes: number; from: "any" | "garage"; garageOpen: boolean };
export const DEFAULT_LOCK = { at: "race" as "race" | "qualifying", changes: 0, from: "any" as LateRules["from"], garageOpen: false };

/** How free agents change hands. With bids, drivers nobody owns are held back after each race until sealed bids are opened. */
export const DEFAULT_WAIVERS = { bids: false, budget: 100, day: 3 };
/** Days bids can be opened. Races are mostly at weekends, and results settle for a day afterwards. */
export const BID_DAYS = { 2: "Tuesday", 3: "Wednesday", 4: "Thursday", 5: "Friday" } as const;

export const TRADE_REVIEW = ["commissioner", "none"] as const;
export const TRADE_DEADLINE = ["none", "playoffs"] as const;
export const DEFAULT_TRADES = { enabled: true, review: "commissioner" as (typeof TRADE_REVIEW)[number], deadline: "none" as (typeof TRADE_DEADLINE)[number] };

export const settingsSchema = z
  .object({
    /**
     * Leagues made before a setting existed don't have it stored, whatever the types say. Those settings have a
     * default here and are read with a helper: isHeadToHead, chopRules, playoffRules, fullTimeSlots, lateRules, bidRules,
     * tradeRules.
     */
    standings: z.enum(STANDINGS).default("points"),
    chopped: z
      .object({
        /** Races between chops. Scores add up until the next one. */
        every: z.number().int().min(1).max(12),
        /** Teams sent home each time. */
        out: z.number().int().min(1).max(10),
      })
      .default(DEFAULT_CHOPPED),
    playoffs: z
      .object({
        enabled: z.boolean(),
        teams: z.number().int().min(4).max(16),
        /** Points each team starts the playoffs with, best regular season first. */
        bonus: z.array(z.number().min(0).max(10_000)).max(16),
        championship: z.enum(CHAMPIONSHIP),
      })
      .default(DEFAULT_PLAYOFFS),
    lineupLock: z
      .object({
        at: z.enum(["race", "qualifying"]),
        /** Drivers each team can still change once qualifying starts. */
        changes: z.number().int().min(0).max(10),
        /** Where the replacements can come from. */
        from: z.enum(["any", "garage"]),
        /** The garage can be refilled until the green flag, without using up a change. */
        garageOpen: z.boolean(),
      })
      .default(DEFAULT_LOCK),
    starters: z.number().int().min(1).max(10),
    garage: z.object({ enabled: z.boolean(), slots: z.number().int().min(1).max(3) }),
    /** Extra roster spots that never score. Only used by season drafts. */
    bench: z.number().int().min(0).max(8),
    startCap: z.object({
      enabled: z.boolean(),
      max: z.number().int().min(1).max(38),
      /** Give everyone a fresh set of starts when the postseason begins. */
      resetForPlayoffs: z.boolean(),
      /** Drivers each team can name who don't count toward the cap. */
      fullTime: z.number().int().min(0).max(10).default(0),
    }),
    draft: z.object({
      pickSeconds: z.number().int().min(15).max(86_400),
      order: z.enum(["random", "reverse_standings", "rotate"]),
      /** Weekly drafts open this long before the scheduled green flag. */
      hoursBeforeRace: z.number().int().min(1).max(120),
    }),
    freeAgents: z.boolean(),
    waivers: z
      .object({
        bids: z.boolean(),
        /** What each team can spend on bids all season. */
        budget: z.number().int().min(1).max(10_000),
        /** Day of the week bids are opened, at noon Eastern. Sunday is 0. */
        day: z.number().int().min(2).max(5),
      })
      .default(DEFAULT_WAIVERS),
    trades: z.object({ enabled: z.boolean(), review: z.enum(TRADE_REVIEW), deadline: z.enum(TRADE_DEADLINE) }).default(DEFAULT_TRADES),
    /** Reuse last week's lineup when someone forgets to set one. */
    carryOver: z.boolean(),
  })
  .strict();

export type LeagueSettings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: Record<LeagueFormat, LeagueSettings> = {
  season_draft: {
    standings: "points",
    chopped: DEFAULT_CHOPPED,
    playoffs: DEFAULT_PLAYOFFS,
    lineupLock: DEFAULT_LOCK,
    starters: 3,
    garage: { enabled: true, slots: 1 },
    bench: 1,
    startCap: { enabled: false, max: 10, resetForPlayoffs: true, fullTime: 0 },
    draft: { pickSeconds: 90, order: "random", hoursBeforeRace: 24 },
    freeAgents: true,
    waivers: DEFAULT_WAIVERS,
    trades: DEFAULT_TRADES,
    carryOver: true,
  },
  weekly_starts: {
    standings: "points",
    chopped: DEFAULT_CHOPPED,
    playoffs: DEFAULT_PLAYOFFS,
    lineupLock: DEFAULT_LOCK,
    starters: 5,
    garage: { enabled: true, slots: 1 },
    bench: 0,
    startCap: { enabled: true, max: 10, resetForPlayoffs: true, fullTime: 0 },
    draft: { pickSeconds: 90, order: "random", hoursBeforeRace: 24 },
    freeAgents: false,
    waivers: DEFAULT_WAIVERS,
    trades: DEFAULT_TRADES,
    carryOver: false,
  },
  weekly_draft: {
    standings: "points",
    chopped: DEFAULT_CHOPPED,
    playoffs: DEFAULT_PLAYOFFS,
    lineupLock: DEFAULT_LOCK,
    starters: 3,
    garage: { enabled: true, slots: 1 },
    bench: 0,
    startCap: { enabled: false, max: 10, resetForPlayoffs: true, fullTime: 0 },
    draft: { pickSeconds: 60, order: "reverse_standings", hoursBeforeRace: 24 },
    freeAgents: false,
    waivers: DEFAULT_WAIVERS,
    trades: DEFAULT_TRADES,
    carryOver: false,
  },
  one_and_done: {
    standings: "points",
    chopped: DEFAULT_CHOPPED,
    playoffs: DEFAULT_PLAYOFFS,
    lineupLock: DEFAULT_LOCK,
    starters: 1,
    garage: { enabled: false, slots: 1 },
    bench: 0,
    startCap: { enabled: true, max: 1, resetForPlayoffs: false, fullTime: 0 },
    draft: { pickSeconds: 90, order: "random", hoursBeforeRace: 24 },
    freeAgents: false,
    waivers: DEFAULT_WAIVERS,
    trades: DEFAULT_TRADES,
    carryOver: false,
  },
};

export type PlayoffRules = LeagueSettings["playoffs"];
/** Null when the league doesn't have playoffs. Chopped leagues never do, since they knock teams out all season. */
export const playoffRules = (s: LeagueSettings): PlayoffRules | null => (s.playoffs?.enabled && s.standings !== "chopped" ? s.playoffs : null);
export type ChopRules = LeagueSettings["chopped"];
/** Null unless the lowest scores get knocked out. */
export const chopRules = (s: LeagueSettings): ChopRules | null => (s.standings === "chopped" ? (s.chopped ?? DEFAULT_CHOPPED) : null);
export const fullTimeSlots = (s: LeagueSettings) => (s.startCap.enabled ? (s.startCap.fullTime ?? 0) : 0);
/** Null when lineups stay open until the race starts. */
export const lateRules = (s: LeagueSettings): LateRules | null =>
  s.lineupLock?.at === "qualifying"
    ? { changes: s.lineupLock.changes, from: s.garage.enabled ? s.lineupLock.from : "any", garageOpen: s.garage.enabled && s.lineupLock.garageOpen }
    : null;
export const describeLate = (r: LateRules) =>
  [
    r.changes ? `${r.changes} driver${r.changes === 1 ? "" : "s"} can change${r.from === "garage" ? ", only from the garage" : ""}` : r.garageOpen ? "Starters are locked" : "Nothing can change",
    r.garageOpen && "the garage stays open",
  ].filter(Boolean).join(", ");
export const isHeadToHead = (s: LeagueSettings) => s.standings === "head_to_head";

export type BidRules = LeagueSettings["waivers"];
/** Null unless managers have to bid for free agents. */
export const bidRules = (format: LeagueFormat, s: LeagueSettings): BidRules | null =>
  format === "season_draft" && s.freeAgents && s.waivers?.bids ? s.waivers : null;
export type TradeRules = LeagueSettings["trades"];
/** Null when teams can't trade. Only season drafts have rosters to trade from. */
export const tradeRules = (format: LeagueFormat, s: LeagueSettings): TradeRules | null => {
  const rules = s.trades ?? DEFAULT_TRADES;
  return format === "season_draft" && rules.enabled ? rules : null;
};

export const garageSlots = (s: LeagueSettings) => (s.garage.enabled ? s.garage.slots : 0);

/** 36 for 36 is a fixed game, so only the lock, the scoring and the team limit are up to the commissioner. */
export const fitSettings = (format: LeagueFormat, s: LeagueSettings): LeagueSettings =>
  format !== "one_and_done" ? s : { ...DEFAULT_SETTINGS.one_and_done, lineupLock: s.lineupLock };

/** How a league is played, for the line under its name. */
export const describeLeague = (format: LeagueFormat, s: LeagueSettings) =>
  `${FORMAT_INFO[format].name}${isHeadToHead(s) ? ", head to head" : chopRules(s) ? ", chopped" : ""}`;

/** Drivers each team ends up with after a draft. */
export function rosterSize(format: LeagueFormat, s: LeagueSettings) {
  return s.starters + garageSlots(s) + (format === "season_draft" ? s.bench : 0);
}
