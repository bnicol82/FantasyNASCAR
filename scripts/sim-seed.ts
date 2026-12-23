import "./env";
import { eq } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { account, chatPictures, chatReactions, chatVotes, db, draftPicks, fullTimeDrivers, leagueMessages, leagues, lineups, races, scoreAdjustments, teams, user } from "@/lib/db";
import { shuffle } from "@/lib/game/draft";
import { SCORING_PRESETS } from "@/lib/game/scoring";
import { DEFAULT_SETTINGS, type LeagueFormat, type LeagueSettings } from "@/lib/game/settings";
import { refreshAll } from "@/lib/nascar/sync";
import { getCurrentDraft, startDraft, tickDraft } from "@/lib/services/drafts";
import { createLeague, getLeague, getTeams, joinLeague } from "@/lib/services/leagues";
import { offerTrade } from "@/lib/services/moves";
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

const LOOKS = [["icon:flag:7", "Finish first, or finish trying"], ["icon:wrench:1", "Tighten this"], [null, "Turn left. Repeat."], ["icon:rocket:5", null], ["icon:swords:0", "If you ain't rubbin', you ain't racin'"], ["icon:turtle:3", "Slow and steady wins absolutely nothing"]] as const;
const dress = (list: { id: string }[]) => Promise.all(list.map((t, i) => db.update(teams).set({ logo: LOOKS[i]![0], catchphrase: LOOKS[i]![1] }).where(eq(teams.id, t.id))));

const cap = DEFAULT_SETTINGS.weekly_starts.startCap;
const starts = await build("Sunday Drivers", "weekly_starts", "nascar", true, { startCap: { ...cap, fullTime: 2 }, playoffs: { ...DEFAULT_SETTINGS.weekly_starts.playoffs, enabled: true, teams: 4 } });
await dress(starts.teams);
// Everyone named one before the season, and the demo manager has a spot to fill.
for (const [i, t] of starts.teams.entries()) await db.insert(fullTimeDrivers).values({ teamId: t.id, driverId: pool[i]!, addedAt: t.createdAt });
for (const race of [...past, next]) {
  for (const t of starts.teams) {
    // The demo manager still has a decision to make for the next race.
    if (race === next && t.userId === ids[0]) continue;
    const picks = shuffle(pool.slice(0, 24)).slice(0, 6);
    await db.insert(lineups).values({ teamId: t.id, raceId: race.id, starters: picks.slice(0, 5), garage: picks.slice(5) });
  }
}

const dynasty = await build("Backstretch Keepers", "season_draft", "stats", true, { standings: "head_to_head", playoffs: { ...DEFAULT_SETTINGS.season_draft.playoffs, enabled: true, championship: "points" }, waivers: { bids: true, budget: 100, day: 3 } });
await dress(dynasty.teams);
const draft = await tickDraft(dynasty.league, await startDraft(dynasty.league, (await getCurrentDraft(dynasty.league))!), new Date(Date.now() + 86_400_000));
const picks = await db.select().from(draftPicks).where(eq(draftPicks.draftId, draft.id));
for (const race of [...past, next]) {
  for (const t of dynasty.teams) {
    const mine = shuffle(picks.filter((p) => p.teamId === t.id).map((p) => p.driverId));
    await db.insert(lineups).values({ teamId: t.id, raceId: race.id, starters: mine.slice(0, 3), garage: mine.slice(3, 4) });
  }
}

// A trade offer to answer, one still waiting on someone else, and a conversation with something new in it.
const teamOf = (person: number) => dynasty.teams.find((t) => t.userId === ids[person])!.id;
const owned = (person: number) => picks.filter((p) => p.teamId === teamOf(person)).map((p) => p.driverId);
const offer = (from: number, to: number, note: string | null) => offerTrade(dynasty.league, teamOf(from), { toTeamId: teamOf(to), gives: [owned(from)[1]!], gets: [owned(to)[0]!], note });
await offer(1, 0, "You need help on the short tracks");
await offer(0, 3, null);
await db.insert(scoreAdjustments).values({ teamId: teamOf(2), raceId: past.at(-1)!.id, points: -5, reason: "Late to set a lineup three weeks running" });
type Said = { by: number | null; body: string; to?: number; poll?: string[]; votes?: [number, number][]; faces?: [number, string][]; picture?: string };
const TALK: Said[] = [
  { by: 1, body: "Who else had their best driver wreck on lap 12?", faces: [[2, "😭"], [4, "😂"], [5, "😂"]] },
  { by: 2, body: "Me. Every single week.", to: 0 },
  { by: 2, body: "I should start picking whoever I like least" },
  { by: 0, body: "Highlights are up if you can stand to watch: https://www.nascar.com/videos." },
  { by: null, body: `The commissioner changed ${TEAMS[2]}'s score for ${past.at(-1)!.name} by -5. Reason: Late to set a lineup three weeks running`, faces: [[1, "👏"]] },
  { by: 2, body: "Harsh but fair", to: 4 },
  { by: 5, body: "Anyone want to talk trade?\nI have two guys who are great on road courses and no room for them." },
  { by: 4, body: "My view last Sunday", picture: "#14408c", faces: [[0, "🔥"], [3, "🔥"], [1, "👀"]] },
  { by: 3, body: "Where are we watching the next one?", poll: ["My garage", "The usual place", "At the track"], votes: [[0, 1], [1, 2], [4, 2], [5, 0]] },
  { by: 1, body: `<@${teamOf(0)}> you still owe me an answer on that trade` },
  { by: 4, body: "🍻" },
];
const said: number[] = [];
for (const [n, line] of TALK.entries()) {
  const [{ id }] = await db.insert(leagueMessages).values({
    leagueId: dynasty.league.id, teamId: line.by == null ? null : teamOf(line.by), news: line.by == null, body: line.body, replyTo: line.to == null ? null : said[line.to], poll: line.poll,
    createdAt: new Date(Date.now() - (TALK.length - n) * (n > 6 ? 9 : 160) * 60_000),
  }).returning({ id: leagueMessages.id }) as [{ id: number }];
  said.push(id);
  for (const [i, emoji] of line.faces ?? []) await db.insert(chatReactions).values({ messageId: id, teamId: teamOf(i), emoji });
  for (const [i, choice] of line.votes ?? []) await db.insert(chatVotes).values({ messageId: id, teamId: teamOf(i), choice });
  if (line.picture) {
    const track = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="${line.picture}"/><ellipse cx="600" cy="420" rx="480" ry="250" fill="none" stroke="#fff" stroke-width="90" opacity=".85"/><rect x="560" y="625" width="80" height="90" fill="#ffd23f"/></svg>`);
    const image = await sharp(track).webp().toBuffer();
    await db.insert(chatPictures).values({ leagueId: dynasty.league.id, teamId: teamOf(line.by!), messageId: id, image, bytes: image.length, width: 1200, height: 800 });
  }
}
// Everyone else has read most of it.
for (const [i, upTo] of [[1, 9], [2, 8], [3, 8], [4, 10], [5, 6]] as const) await db.update(teams).set({ chatSeen: said[upTo]! }).where(eq(teams.id, teamOf(i)));

await build("Thursday Night Draft", "weekly_draft", "nascar", false);

const chop = await build("Last Team Rolling", "weekly_starts", "nascar", true, { standings: "chopped", chopped: { every: 2, out: 1 } });
const once = await build("Thirty-Six Pack", "one_and_done", "nascar", true, {});
for (const { teams: entered, starters } of [{ ...chop, starters: 5 }, { ...once, starters: 1 }]) {
  await dress(entered);
  const orders = entered.map(() => shuffle(pool.slice(0, 30)));
  for (const [week, race] of past.entries()) {
    for (const [i, t] of entered.entries()) {
      const mine = starters === 1 ? [orders[i]![week]!] : shuffle(pool.slice(0, 24)).slice(0, 6);
      await db.insert(lineups).values({ teamId: t.id, raceId: race.id, starters: mine.slice(0, starters), garage: mine.slice(starters) });
    }
  }
}

const [first] = await db.select().from(races).where(eq(races.id, next.id));
console.log(`Demo ready. Sign in as demo@example.com with password "${PASSWORD}". Next race: ${first!.name}.`);
process.exit(0);
