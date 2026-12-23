import type { BannerLock, BannerRace } from "@/components/race-banner";
import { lineupPhase, locksAt } from "@/lib/game/race-window";
import { lateRules } from "@/lib/game/settings";
import type { League, Team } from "./leagues";
import { focusRace, type Race } from "./races";

export const toBanner = (r: Race): BannerRace => ({
  name: r.name, track: r.trackName, scheduledAt: r.scheduledAt.toISOString(), startTbd: r.startTbd, tv: r.tv, week: r.week, status: r.status,
  laps: r.laps, currentLap: r.currentLap, flag: r.flag, stageLaps: r.stageLaps,
});

/** For the banner, in leagues whose lineups lock at qualifying. */
export function bannerLock(league: League, race: Race): BannerLock | undefined {
  if (!lateRules(league.settings)) return undefined;
  const at = locksAt(race, true);
  return { at: at < race.scheduledAt ? at.toISOString() : null, passed: lineupPhase(race, true, new Date()) !== "open" };
}

export const teamNames = (teams: Team[]) => Object.fromEntries(teams.map((t) => [t.id, { id: t.id, name: t.name, manager: t.managerName, logo: t.logo, catchphrase: t.catchphrase }]));

/** Race chosen by ?week=, otherwise the current one, otherwise the season's last. */
export function pickRace(races: Race[], week: string | undefined): Race | null {
  return races.find((r) => r.week === Number(week)) ?? focusRace(races) ?? races.at(-1) ?? null;
}
