import { z } from "zod";

export const FORMATS = ["season_draft", "weekly_starts", "weekly_draft"] as const;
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
};

export const STANDINGS = ["points", "head_to_head"] as const;
export const STANDINGS_INFO: Record<(typeof STANDINGS)[number], { name: string; summary: string }> = {
  points: { name: "Total points", summary: "Every team's points add up all season. The highest total wins the league." },
  head_to_head: { name: "Head to head", summary: "Face one other team each race. The higher score gets the win, and the best record leads the league. Total points break ties." },
};

export const settingsSchema = z
  .object({
    /** Leagues made before this was a choice don't have it stored, so read it with isHeadToHead. */
    standings: z.enum(STANDINGS).default("points"),
    starters: z.number().int().min(1).max(10),
    garage: z.object({ enabled: z.boolean(), slots: z.number().int().min(1).max(3) }),
    /** Extra roster spots that never score. Only used by season drafts. */
    bench: z.number().int().min(0).max(8),
    startCap: z.object({
      enabled: z.boolean(),
      max: z.number().int().min(1).max(38),
      /** Give everyone a fresh set of starts when the postseason begins. */
      resetForPlayoffs: z.boolean(),
    }),
    draft: z.object({
      pickSeconds: z.number().int().min(15).max(86_400),
      order: z.enum(["random", "reverse_standings", "rotate"]),
      /** Weekly drafts open this long before the scheduled green flag. */
      hoursBeforeRace: z.number().int().min(1).max(120),
    }),
    freeAgents: z.boolean(),
    /** Reuse last week's lineup when someone forgets to set one. */
    carryOver: z.boolean(),
  })
  .strict();

export type LeagueSettings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: Record<LeagueFormat, LeagueSettings> = {
  season_draft: {
    standings: "points",
    starters: 3,
    garage: { enabled: true, slots: 1 },
    bench: 1,
    startCap: { enabled: false, max: 10, resetForPlayoffs: true },
    draft: { pickSeconds: 90, order: "random", hoursBeforeRace: 24 },
    freeAgents: true,
    carryOver: true,
  },
  weekly_starts: {
    standings: "points",
    starters: 5,
    garage: { enabled: true, slots: 1 },
    bench: 0,
    startCap: { enabled: true, max: 10, resetForPlayoffs: true },
    draft: { pickSeconds: 90, order: "random", hoursBeforeRace: 24 },
    freeAgents: false,
    carryOver: false,
  },
  weekly_draft: {
    standings: "points",
    starters: 3,
    garage: { enabled: true, slots: 1 },
    bench: 0,
    startCap: { enabled: false, max: 10, resetForPlayoffs: true },
    draft: { pickSeconds: 60, order: "reverse_standings", hoursBeforeRace: 24 },
    freeAgents: false,
    carryOver: false,
  },
};

export const isHeadToHead = (s: LeagueSettings) => s.standings === "head_to_head";

export const garageSlots = (s: LeagueSettings) => (s.garage.enabled ? s.garage.slots : 0);

/** Drivers each team ends up with after a draft. */
export function rosterSize(format: LeagueFormat, s: LeagueSettings) {
  return s.starters + garageSlots(s) + (format === "season_draft" ? s.bench : 0);
}
