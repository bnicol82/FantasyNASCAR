import "./env";
import { eq } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { randomUUID } from "node:crypto";
import { account, db, draftPicks, leagues, lineups, races, teams, user } from "@/lib/db";
import { shuffle } from "@/lib/game/draft";
import { SCORING_PRESETS } from "@/lib/game/scoring";
import { DEFAULT_SETTINGS, type LeagueFormat, type LeagueSettings } from "@/lib/game/settings";
import { refreshAll } from "@/lib/nascar/sync";
import { getCurrentDraft, startDraft, tickDraft } from "@/lib/services/drafts";
import { createLeague, getLeague, getTeams, joinLeague } from "@/lib/services/leagues";
import { focusRace, getDriverPool, getPointsRaces } from "@/lib/services/races";

/** Fills a development database with a demo login and leagues that are partway through a simulated season. */
if (!/^http:\/\/(localhost|127\.0\.0\.1)/.test(process.env.NASCAR_FEED_BASE ?? "")) {
  console.error("Demo data goes with the simulator only. Start `npm run sim:feed` and set NASCAR_FEED_BASE=http://localhost:4010 first.");
  process.exit(1);
}

const PASSWORD = "demo-password";
const PEOPLE = [["demo", "Demo Manager"], ["rosa", "Rosa"], ["marcus", "Marcus"], ["priya", "Priya"], ["owen", "Owen"], ["tess", "Tess"]] as const;
const TEAMS = ["Checkered Past", "Loose Lug Nuts", "Turn Four Trouble", "Drafting Partners", "Rubbin' Is Racin'", "Marbles Up High"];

await refreshAll();
const ids: string[] = [];
for (const [handle, name] of PEOPLE) {
  const email = `${handle}@example.com`;
  const existing = await db.query.user.findFirst({ where: eq(user.email, email) });
  const id = existing?.id ?? randomUUID();
  if (!existing) {
    await db.insert(user).values({ id, name, email });
    await db.insert(account).values({ id: randomUUID(), accountId: id, providerId: "credential", userId: id, password: await hashPassword(PASSWORD) });
  }
  ids.push(id);
}

const season = new Date().getUTCFullYear();
const all = await getPointsRaces(1, season);
const past = all.filter((r) => r.status === "final");
const next = focusRace(all)!;
const pool = (await getDriverPool(1, season)).drivers.map((d) => d.id);

async function build(name: string, format: LeagueFormat, scoring: keyof typeof SCORING_PRESETS, backdate: boolean, tweak: Partial<LeagueSettings> = {}) {
  const id = await createLeague(ids[0]!, {
    name, teamName: TEAMS[0]!, seriesId: 1, season, format, scoring: SCORING_PRESETS[scoring], maxTeams: 6, draftAt: null, settings: { ...DEFAULT_SETTINGS[format], ...tweak },
  });
  const { inviteCode } = (await getLeague(id))!;
  for (const [i, uid] of ids.entries()) if (i) await joinLeague(uid, inviteCode, TEAMS[i]!);
  const created = new Date(all[0]!.scheduledAt.getTime() - 7 * 86_400_000);
  await db.update(teams).set({ createdAt: created }).where(eq(teams.leagueId, id));
  if (backdate) await db.update(leagues).set({ startWeek: 1, createdAt: created }).where(eq(leagues.id, id));
  return { league: (await getLeague(id))!, teams: await getTeams(id) };
}

const starts = await build("Sunday Drivers", "weekly_starts", "nascar", true);
for (const race of [...past, next]) {
  for (const t of starts.teams) {
    // The demo manager still has a decision to make for the next race.
    if (race === next && t.userId === ids[0]) continue;
    const picks = shuffle(pool.slice(0, 24)).slice(0, 6);
    await db.insert(lineups).values({ teamId: t.id, raceId: race.id, starters: picks.slice(0, 5), garage: picks.slice(5) });
  }
}

const dynasty = await build("Backstretch Keepers", "season_draft", "stats", true, { standings: "head_to_head" });
const draft = await tickDraft(dynasty.league, await startDraft(dynasty.league, (await getCurrentDraft(dynasty.league))!), new Date(Date.now() + 86_400_000));
const picks = await db.select().from(draftPicks).where(eq(draftPicks.draftId, draft.id));
for (const race of [...past, next]) {
  for (const t of dynasty.teams) {
    const mine = shuffle(picks.filter((p) => p.teamId === t.id).map((p) => p.driverId));
    await db.insert(lineups).values({ teamId: t.id, raceId: race.id, starters: mine.slice(0, 3), garage: mine.slice(3, 4) });
  }
}

await build("Thursday Night Draft", "weekly_draft", "nascar", false);
const [first] = await db.select().from(races).where(eq(races.id, next.id));
console.log(`Demo ready. Sign in as demo@example.com with password "${PASSWORD}". Next race: ${first!.name}.`);
process.exit(0);
