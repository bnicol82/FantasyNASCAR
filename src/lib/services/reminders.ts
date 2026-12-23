import { and, eq, gt, inArray, lt } from "drizzle-orm";
import { db, leagues, pushSubscriptions, races, remindersSent, teams } from "@/lib/db";
import { duration } from "@/lib/format";
import { lineupPhase, locksAt } from "@/lib/game/race-window";
import { lateRules } from "@/lib/game/settings";
import { getCurrentDraft } from "./drafts";
import type { League } from "./leagues";
import { notify } from "./push";
import type { Race } from "./races";
import { computeLeagueScores } from "./scores";
import { lineupProblem, stillPlaying } from "./todo";

const HOUR = 3600_000;
/** How long before the lock each reminder goes out. The scheduled job runs hourly, give or take a quarter of an hour. */
export const REMINDERS = [{ kind: "last", within: 3 * HOUR }, { kind: "day", within: 24 * HOUR }] as const;
export type ReminderKind = (typeof REMINDERS)[number]["kind"];

/** Which reminder is due this long before the lock, if any. */
export const reminderDue = (msLeft: number): ReminderKind | null => (msLeft <= 0 ? null : (REMINDERS.find((r) => msLeft <= r.within)?.kind ?? null));

/** "3 hours", "45 minutes". */
const roughly = (ms: number) => duration(ms >= 1.5 * HOUR ? Math.round(ms / HOUR) * 3600 : Math.max(5, Math.round(ms / 300_000) * 5) * 60);

type Due = { league: League; team: typeof teams.$inferSelect; race: Race; kind: ReminderKind; msLeft: number };

/** Teams whose manager wants reminders and whose lineups lock within a day. */
async function upcoming(now: Date): Promise<Due[]> {
  // Qualifying can be days before the race, so look further ahead than a day.
  const rows = await db
    .selectDistinct({ league: leagues, team: teams, race: races })
    .from(teams)
    .innerJoin(pushSubscriptions, eq(pushSubscriptions.userId, teams.userId))
    .innerJoin(leagues, eq(leagues.id, teams.leagueId))
    .innerJoin(races, and(eq(races.seriesId, leagues.seriesId), eq(races.season, leagues.season)))
    .where(and(eq(races.status, "scheduled"), gt(races.scheduledAt, now), lt(races.scheduledAt, new Date(now.getTime() + 12 * 24 * HOUR))));
  return rows.flatMap(({ league, team, race }) => {
    const atQualifying = lateRules(league.settings) !== null;
    if (race.week == null || race.week < league.startWeek || lineupPhase(race, atQualifying, now) !== "open") return [];
    const msLeft = locksAt(race, atQualifying).getTime() - now.getTime();
    const kind = reminderDue(msLeft);
    return kind ? [{ league, team, race, kind, msLeft }] : [];
  });
}

/**
 * Tells managers who still have something to fix, a day before lineups lock and again in the last few hours. Someone in
 * several leagues gets one message for each race. Safe to run as often as you like.
 */
export async function sendReminders(now = new Date()): Promise<{ reminded: number }> {
  const waiting: (Due & { problem: string })[] = [];
  for (const [, due] of Map.groupBy(await upcoming(now), (d) => d.league.id)) {
    const { league } = due[0]!;
    const { standings } = await computeLeagueScores(league);
    // Until the draft is over there's no lineup to set, and nothing to set it from.
    const draft = await getCurrentDraft(league);
    for (const d of due) {
      if (!stillPlaying(standings.find((s) => s.teamId === d.team.id), d.race)) continue;
      if (draft && draft.status !== "complete" && (draft.raceId == null || draft.raceId === d.race.id)) continue;
      const problem = await lineupProblem(league, d.team.id, d.race);
      if (problem) waiting.push({ ...d, problem });
    }
  }

  let reminded = 0;
  for (const [, list] of Map.groupBy(waiting, (d) => `${d.team.userId} ${d.race.id} ${d.kind}`)) {
    // Taking the row first means two runs at once can't both send it.
    const claimed = await db.insert(remindersSent).values(list.map((d) => ({ teamId: d.team.id, raceId: d.race.id, kind: d.kind }))).onConflictDoNothing().returning();
    const fresh = list.filter((d) => claimed.some((c) => c.teamId === d.team.id));
    if (!fresh.length) continue;
    fresh.sort((a, b) => a.msLeft - b.msLeft);
    const [first] = fresh as [(typeof fresh)[number]];
    const others = fresh.length - 1;
    const { sent, failed } = await notify([first.team.userId], {
      title: first.problem,
      body: `${first.league.name}${others ? ` and ${others} other league${others === 1 ? "" : "s"}` : ""}: lineups lock in about ${roughly(first.msLeft)}.`,
      url: others ? "/" : `/leagues/${first.league.id}?week=${first.race.week}`,
      tag: `lineup-${first.race.id}`,
    });
    reminded += sent;
    // Nothing got through, so leave it for the next run.
    if (!sent && failed) await db.delete(remindersSent).where(and(eq(remindersSent.raceId, first.race.id), eq(remindersSent.kind, first.kind), inArray(remindersSent.teamId, fresh.map((d) => d.team.id))));
  }
  return { reminded };
}
