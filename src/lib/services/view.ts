import type { BannerRace } from "@/components/race-banner";
import type { Team } from "./leagues";
import { focusRace, type Race } from "./races";

export const toBanner = (r: Race): BannerRace => ({
  name: r.name, track: r.trackName, scheduledAt: r.scheduledAt.toISOString(), startTbd: r.startTbd, tv: r.tv, week: r.week, status: r.status,
  laps: r.laps, currentLap: r.currentLap, flag: r.flag, stageLaps: r.stageLaps,
});

export const teamNames = (teams: Team[]) => Object.fromEntries(teams.map((t) => [t.id, { id: t.id, name: t.name, manager: t.managerName, logo: t.logo, catchphrase: t.catchphrase }]));

/** Race chosen by ?week=, otherwise the current one, otherwise the season's last. */
export function pickRace(races: Race[], week: string | undefined): Race | null {
  return races.find((r) => r.week === Number(week)) ?? focusRace(races) ?? races.at(-1) ?? null;
}
