import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createSim } from "../scripts/sim/feed";

/** Stands in for Apple's, Google's and Mozilla's servers. */
const phones = vi.hoisted(() => ({ got: [] as { endpoint: string; title: string; body: string; url: string }[], status: 201 }));
vi.mock("web-push", async (original) => ({
  ...(await original<typeof import("web-push")>()),
  sendNotification: async (to: { endpoint: string }, payload: string) => {
    if (phones.status !== 201) throw Object.assign(new Error("refused"), { statusCode: phones.status });
    phones.got.push({ endpoint: to.endpoint, ...JSON.parse(payload) });
  },
}));

/**
 * Plays whole leagues against a real Postgres and the simulated feed. Set TEST_DATABASE_URL to a throwaway
 * database to run it; its contents are erased first.
 */
const url = process.env.TEST_DATABASE_URL;

type Race = import("@/lib/services/races").Race;
type Team = import("@/lib/services/leagues").Team;

describe.skipIf(!url)("leagues, end to end", () => {
  const season = new Date().getUTCFullYear();
  const sim = createSim({ season, completed: 3, startsIn: 3 * 86_400, lapMs: 1000 });
  let m: Awaited<ReturnType<typeof load>>;
  const users = ["ann", "ben", "cat"];
  let nextRace: { id: number; week: number | null };

  async function load() {
    const [dbm, sync, leagues, drafts, lineups, scores, races, settings, scoring, starts, driver, news, odds, live, matchups, fullTime, teams, window, rosters, moves, waivers, chat, commissioner, reminders, chops, todo, push, recap, recapRules, trophies, seasons, trophyRules] = await Promise.all([
      import("@/lib/db"), import("@/lib/nascar/sync"), import("@/lib/services/leagues"), import("@/lib/services/drafts"),
      import("@/lib/services/lineups"), import("@/lib/services/scores"), import("@/lib/services/races"), import("@/lib/game/settings"), import("@/lib/game/scoring"),
      import("@/lib/services/starts"), import("@/lib/services/drivers"), import("@/lib/services/news"), import("@/lib/services/odds"),
      import("@/lib/services/live"), import("@/lib/services/matchups"), import("@/lib/services/full-time"), import("@/lib/services/teams"), import("@/lib/game/race-window"),
      import("@/lib/services/rosters"), import("@/lib/services/moves"), import("@/lib/services/waivers"), import("@/lib/services/chat"), import("@/lib/services/commissioner"),
      import("@/lib/services/reminders"), import("@/lib/services/chops"), import("@/lib/services/todo"), import("@/lib/services/push"),
      import("@/lib/services/recap"), import("@/lib/game/recap"), import("@/lib/services/trophies"), import("@/lib/services/seasons"), import("@/lib/game/trophies"),
    ]);
    return { ...dbm, ...sync, ...leagues, ...drafts, ...lineups, ...scores, ...races, ...settings, ...scoring, ...starts, ...driver, ...news, ...odds, ...live, ...matchups, ...fullTime, ...teams, ...window, ...rosters, ...moves, ...waivers, ...chat, ...commissioner, ...reminders, ...chops, ...todo, ...push, ...recap, ...recapRules, ...trophies, ...seasons, ...trophyRules };
  }

  beforeAll(async () => {
    const client = new Client({ connectionString: url });
    await client.connect();
    await client.query("drop schema public cascade; create schema public; drop schema if exists drizzle cascade");
    await migrate(drizzle(client), { migrationsFolder: "drizzle" });
    await client.end();
    process.env.DATABASE_URL = url;
    process.env.BETTER_AUTH_SECRET = "integration tests";
    process.env.NASCAR_FEED_BASE = `http://localhost:${await sim.listen(0)}`;
    m = await load();
    await m.db.insert(m.user).values(users.map((id) => ({ id, name: id, email: `${id}@example.com` })));
    await m.refreshAll();
    nextRace = m.focusRace(await m.getPointsRaces(1, season))!;
  }, 30_000);
  afterAll(() => sim.close());

  const league = async (format: import("@/lib/game/settings").LeagueFormat, tweak: (s: import("@/lib/game/settings").LeagueSettings) => void = () => {}, members = users) => {
    const settings = structuredClone(m.DEFAULT_SETTINGS[format]);
    tweak(settings);
    const id = await m.createLeague(members[0]!, {
      name: `${format} league`, teamName: `${members[0]} racing`, seriesId: 1, season, format, settings, scoring: m.SCORING_PRESETS.nascar, maxTeams: 3, draftAt: null,
    });
    const l = (await m.getLeague(id))!;
    for (const u of members.slice(1)) await m.joinLeague(u, l.inviteCode.toLowerCase(), `${u} racing`);
    const teams = await m.getTeams(id);
    return { l, team: (u: string) => teams.find((t) => t.userId === u)!.id, teams };
  };
  const setStart = (raceId: number, minutesFromNow: number) =>
    m.db.update(m.races).set({ scheduledAt: new Date(Date.now() + minutesFromNow * 60_000) }).where(eq(m.races.id, raceId));
  const raceRow = async (id: number) => (await m.db.query.races.findFirst({ where: eq(m.races.id, id) }))!;
  const lineupOf = (teamId: string, raceId: number) => m.db.query.lineups.findFirst({ where: and(eq(m.lineups.teamId, teamId), eq(m.lineups.raceId, raceId)) });

  it("syncs several races at once without deadlocking on their shared drivers", async () => {
    const done = (await m.getPointsRaces(1, season)).filter((r) => r.status === "final");
    for (let i = 0; i < 25; i++) {
      // Start from an empty table, as after a first deploy, so every sync inserts the same new drivers.
      await m.db.delete(m.raceEntries);
      await m.db.delete(m.drivers);
      await Promise.all([...done, ...done].map((r) => m.syncWeekend(r)));
    }
    await m.syncWeekend(await raceRow(nextRace.id));
  }, 20_000);

  it("imports the schedule, results and the next entry list", async () => {
    const points = await m.getPointsRaces(1, season);
    expect(points).toHaveLength(36);
    expect(points.filter((r) => r.status === "final")).toHaveLength(3);
    expect(nextRace.week).toBe(4);
    const pool = await m.getDriverPool(1, season);
    expect(pool.drivers).toHaveLength(36);
    expect(pool.drivers[0]!.starts).toBe(3);
    const entries = await m.getEntries(points[0]!.id);
    expect(entries.map((e) => e.entry.finish)).toEqual(Array.from({ length: 36 }, (_, i) => i + 1));
    expect(entries[0]!.entry.stages).toHaveProperty("2");
    expect(entries[0]!.entry.stages).not.toHaveProperty("3");
    expect(entries.reduce((n, e) => n + e.entry.lapsLed, 0)).toBe(200);
    // Next year's schedule isn't published yet; that must not count as a failure of this year's.
    expect((await m.syncHealth()).error).toBeNull();
  });

  it("shows a driver's results newest first, with news that mentions them", async () => {
    const view = (await m.getDriverView(4113))!;
    expect(view).toMatchObject({ series: 1, seriesIds: [1], season, car: "7", driver: { fullName: "Daniel Suárez" } });
    expect(view.results.map((r) => r.race.week)).toEqual([3, 2, 1]);
    expect(view.results.reduce((sum, r) => sum + r.points!, 0)).toBe(view.summary!.points);
    expect(await m.getDriverView(1)).toBeNull();
    expect(await m.getDriverView(Number.NaN)).toBeNull();
    const news = await m.getDriverNews(view.driver.fullName);
    expect(news).toHaveLength(3);
    expect(news[0]!.publishedAt.getTime()).toBeGreaterThan(news[1]!.publishedAt.getTime());
    expect(news.every((s) => s.title.includes("Suárez"))).toBe(true);
    // Reading the feeds again adds nothing new.
    const count = () => m.db.$count(m.newsStories);
    const before = await count();
    await m.refreshAll({ force: true });
    expect(await count()).toBe(before);
  });

  it("enforces invites and league size", async () => {
    await expect(m.joinLeague("ann", "NOPE", "x")).rejects.toThrow(/doesn't match/);
    const { l } = await league("weekly_starts");
    await m.db.insert(m.user).values({ id: "dan", name: "dan", email: "dan@example.com" }).onConflictDoNothing();
    await expect(m.joinLeague("dan", l.inviteCode, "late")).rejects.toThrow(/full/);
    expect(await m.joinLeague("ben", l.inviteCode, "again")).toBe(l.id);
    expect(await m.getTeams(l.id)).toHaveLength(3);
  });

  it("runs a season draft with turns, a clock, a queue, exclusive rosters and free agents", async () => {
    const { l, team, teams } = await league("season_draft");
    let d = await m.startDraft(l, (await m.getCurrentDraft(l))!);
    expect(d.rounds).toBe(5);
    await expect(m.joinLeague("dan", l.inviteCode, "late")).rejects.toThrow(/full|already drafted/);
    const pool = await m.draftPool(l, null);
    const [first, second] = d.order as [string, string, string];

    await expect(m.makePick(l, d.id, second, pool[0]!)).rejects.toThrow(/isn't your turn/);
    // A double click must land once.
    const double = await Promise.allSettled([m.makePick(l, d.id, first, pool[0]!), m.makePick(l, d.id, first, pool[1]!)]);
    expect(double.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const [made] = await m.db.select().from(m.draftPicks).where(eq(m.draftPicks.draftId, d.id));
    await expect(m.makePick(l, d.id, second, made!.driverId)).rejects.toThrow(/just taken/);

    // Second team queued a long shot, then let the clock run out.
    await m.db.insert(m.draftQueues).values({ draftId: d.id, teamId: second, driverIds: [made!.driverId, pool[20]!] });
    d = (await m.getCurrentDraft(l))!;
    d = await m.tickDraft(l, d, new Date(d.deadline!.getTime() + 1));
    expect(d.currentPick).toBe(3);
    const picks = await m.db.select().from(m.draftPicks).where(eq(m.draftPicks.draftId, d.id)).orderBy(m.draftPicks.pick);
    expect(picks[1]).toMatchObject({ teamId: second, driverId: pool[20], auto: true });

    await m.commissionerDraftAction(l, d.id, "pause");
    const paused = (await m.getCurrentDraft(l))!;
    expect((await m.tickDraft(l, paused, new Date(Date.now() + 86_400_000))).status).toBe("paused");
    d = await m.commissionerDraftAction(l, d.id, "resume");
    // Everyone walks away: the rest plays out on its own, however late someone looks.
    d = await m.tickDraft(l, d, new Date(Date.now() + 86_400_000));
    expect(d.status).toBe("complete");
    const rosters = await m.getRosters(l.id);
    expect(rosters).toHaveLength(15);
    for (const t of teams) expect(rosters.filter((r) => r.teamId === t.id)).toHaveLength(5);

    const free = pool.find((id) => !rosters.some((r) => r.driverId === id))!;
    const mine = rosters.filter((r) => r.teamId === team("ann")).map((r) => r.driverId);
    const theirs = rosters.filter((r) => r.teamId === team("ben")).map((r) => r.driverId);
    await m.saveLineup(l, team("ann"), nextRace.id, { starters: mine.slice(0, 3), garage: [mine[3]!] });
    await expect(m.saveLineup(l, team("ann"), nextRace.id, { starters: [theirs[0]!], garage: [] })).rejects.toThrow(/isn't available/);
    await expect(m.addDrop(l, team("ann"), free, null)).rejects.toThrow(/full/);
    await expect(m.addDrop(l, team("ann"), theirs[0]!, mine[0]!)).rejects.toThrow(/already has/);
    expect((await m.getRosters(l.id)).filter((r) => r.teamId === team("ann"))).toHaveLength(5);
    const race = await Promise.allSettled([m.addDrop(l, team("ann"), free, mine[0]!), m.addDrop(l, team("ben"), free, theirs[0]!)]);
    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    if (race[0]!.status === "fulfilled") expect((await lineupOf(team("ann"), nextRace.id))!.starters).not.toContain(mine[0]);

    // With lineups locked at qualifying, nobody new can join a team until the race starts.
    const locking = { ...l, settings: { ...l.settings, lineupLock: { at: "qualifying" as const, changes: 0, from: "any" as const, garageOpen: false } } };
    const spare = (await m.draftPool(l, null)).at(-1)!;
    await m.db.update(m.races).set({ qualifyingAt: sql`now() - interval '1 minute'` }).where(eq(m.races.id, nextRace.id));
    await expect(m.addDrop(locking, team("cat"), spare, null)).rejects.toThrow(/between the start of qualifying/);
    await m.db.update(m.races).set({ qualifyingAt: null }).where(eq(m.races.id, nextRace.id));
    await expect(m.addDrop(locking, team("cat"), spare, null)).rejects.toThrow(/full/);
  });

  it("caps starts across weeks and frees them when a lineup changes", async () => {
    const { l, team } = await league("weekly_starts", (s) => { s.startCap.max = 1; s.starters = 2; });
    const [, , , w4, w5] = await m.getPointsRaces(1, season);
    const [a, b, c] = (await m.draftPool(l, w4!.id)) as [number, number, number];
    await m.saveLineup(l, team("ann"), w4!.id, { starters: [a], garage: [b] });
    await expect(m.saveLineup(l, team("ann"), w5!.id, { starters: [a], garage: [] })).rejects.toThrow(/no starts left/);
    // A garage driver who never runs costs nothing.
    await m.saveLineup(l, team("ann"), w5!.id, { starters: [b], garage: [] });
    await m.saveLineup(l, team("ann"), w4!.id, { starters: [c], garage: [] });
    await m.saveLineup(l, team("ann"), w5!.id, { starters: [a, b], garage: [] });
    // Two tabs spending the same start: one wins.
    const [, , , , , w6, w7] = await m.getPointsRaces(1, season);
    const tabs = await Promise.allSettled([w6!, w7!].map((w) => m.saveLineup(l, team("ben"), w.id, { starters: [c], garage: [] })));
    expect(tabs.map((t) => t.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("keeps each league's odds to itself and replaces them whole", async () => {
    const [a, b] = [await league("weekly_starts"), await league("weekly_starts")];
    expect(await m.getOdds(a.l.id, nextRace.id)).toBeNull();
    expect(await m.saveOdds(a.l, nextRace.id, "Kyle Larson +450\nDaniel Suarez +6000")).toBe(2);
    expect((await m.getOdds(a.l.id, nextRace.id))!.lines).toEqual(new Map([[4030, 450], [4113, 6000]]));
    await m.saveOdds(a.l, nextRace.id, "Denny Hamlin 5-1");
    expect((await m.getOdds(a.l.id, nextRace.id))!.lines).toEqual(new Map([[1361, 500]]));
    await expect(m.saveOdds(a.l, nextRace.id, "nothing here")).rejects.toThrow(/No odds found/);
    await expect(m.saveOdds(a.l, 12, "Kyle Larson +450")).rejects.toThrow(/isn't part of/);
    expect(await m.getOdds(b.l.id, nextRace.id)).toBeNull();
  });

  it("closes the garage when stage 3 starts and scores the final lineup", async () => {
    const starts = await league("weekly_starts", (s) => { s.starters = 2; s.standings = "head_to_head"; });
    const season_ = await league("season_draft");
    const weekly = await league("weekly_draft");
    const lonely = await league("weekly_draft", undefined, ["ann"]);
    await m.startDraft(season_.l, (await m.getCurrentDraft(season_.l))!);
    await m.tickDraft(season_.l, (await m.getCurrentDraft(season_.l))!, new Date(Date.now() + 86_400_000));
    const weeklyDraft = (await m.getCurrentDraft(weekly.l))!;
    expect(weeklyDraft).toMatchObject({ raceId: nextRace.id, status: "scheduled" });
    expect(weeklyDraft.scheduledAt!.getTime()).toBe((await raceRow(nextRace.id)).scheduledAt.getTime() - 24 * 3600_000);

    const [a, b, c, d] = (await m.draftPool(starts.l, nextRace.id)) as [number, number, number, number];
    const ann = starts.team("ann");
    await m.saveLineup(starts.l, ann, nextRace.id, { starters: [a, b], garage: [c] });

    const board = async () => (await m.getLeagueStarts(starts.l, starts.teams.map((t) => t.id), starts.team("ben"))).teams.get(ann)!;
    expect(await board()).toEqual([]);

    // Ben can see who he's up against, but not what anyone is running, until lineups lock.
    const ben = starts.team("ben");
    await m.saveLineup(starts.l, ben, nextRace.id, { starters: [c, d], garage: [] });
    const watch = async (teamId: string) => m.getRaceView(starts.l, await raceRow(nextRace.id), teamId);
    const secret = await watch(ben);
    expect(secret.teams.every((t) => !t.starters.length && !t.garage.length && t.points === 0)).toBe(true);
    expect(secret).toMatchObject({ matchups: [], myLineup: { starters: [c, d] } });
    expect((await m.getLeagueScores(starts.l.id)).byRace.has(nextRace.id)).toBe(false);
    // Not even someone reading the database can tell.
    const stored = async () => (await m.db.execute(sql`select starters::text as s, garage::text as g from lineups where team_id = ${ben} and race_id = ${nextRace.id}`)).rows[0] as { s: string; g: string };
    expect(await stored()).toEqual({ s: expect.stringMatching(/^"sealed:/), g: expect.stringMatching(/^"sealed:/) });
    const upcoming = (await m.getPairings(starts.l.id)).get(nextRace.id)!;
    expect(upcoming).toEqual([[starts.team("cat"), null], [ann, ben]]);

    // Green flag. Phoenix-style stages: 60, 125, 127, so stage 3 starts after lap 185.
    await setStart(nextRace.id, -5);
    // These teams joined seconds ago; a team that joins after the green flag rightly gets no lineup.
    await m.db.update(m.teams).set({ createdAt: sql`${m.teams.createdAt} - interval '1 hour'` });
    // The clock has run out but the race hasn't gone green: lineups are final, so everyone's can be seen.
    expect((await watch(ann)).teams.find((t) => t.teamId === ben)!.starters).toEqual([c, d]);
    expect((await m.getLeagueScores(starts.l.id)).races).toEqual([]);
    sim.holdLap(60);
    await expect(m.saveLineup(starts.l, ann, nextRace.id, { starters: [d], garage: [] })).rejects.toThrow(/locked/);
    await m.swapDuringRace(starts.l, ann, nextRace.id, b, c);
    expect(await lineupOf(ann, nextRace.id)).toMatchObject({ starters: [a, c], garage: [b] });
    await expect(m.swapDuringRace(starts.l, ann, nextRace.id, a, d)).rejects.toThrow(/isn't in your garage/);

    const live = await raceRow(nextRace.id);
    expect(live).toMatchObject({ status: "live", currentLap: 60 });
    // Matchups move with the race, but nobody has a win until it's over.
    const during = await watch(ann);
    expect(during.matchups[1]).toMatchObject({ a: ann, b: ben, aPoints: during.myPoints, bPoints: during.teams.find((t) => t.teamId === ben)!.points });
    expect(during.teams.every((t) => t.note === "No results yet")).toBe(true);
    expect((await m.getRaceStats([nextRace.id])).get(nextRace.id)!.get(a)!.stages).toHaveProperty("1");

    // Last lap of stage 2 is fine; the moment the leader finishes it, it's over.
    sim.holdLap(184);
    await m.swapDuringRace(starts.l, ann, nextRace.id, a, b);
    sim.setOffline(true);
    await m.db.update(m.races).set({ liveCheckedAt: new Date(Date.now() - 60_000) }).where(eq(m.races.id, nextRace.id));
    await expect(m.swapDuringRace(starts.l, ann, nextRace.id, b, a)).rejects.toThrow(/isn't responding/);
    sim.setOffline(false);
    sim.holdLap(185);
    await expect(m.swapDuringRace(starts.l, ann, nextRace.id, b, a)).rejects.toThrow(/Stage 3 has started/);
    // A feed that briefly reports an old lap can't reopen it.
    sim.holdLap(100);
    await expect(m.swapDuringRace(starts.l, ann, nextRace.id, b, a)).rejects.toThrow(/Stage 3 has started/);
    expect(await lineupOf(ann, nextRace.id)).toMatchObject({ starters: [b, c], garage: [a] });

    sim.holdLap(312);
    await m.refreshLive(nextRace.id, 0);
    expect((await raceRow(nextRace.id)).status).toBe("final");

    const stats = (await m.getRaceStats([nextRace.id])).get(nextRace.id)!;
    await m.settleLeague(starts.l);
    // Once it's public it's stored in the open, so results never depend on the secret.
    expect(await stored()).toEqual({ s: JSON.stringify([c, d]).replace(",", ", "), g: "[]" });
    expect((await m.db.execute(sql`select starters::text as s from lineups where team_id = ${ann} and race_id = ${nextRace.id}`)).rows[0]).toEqual({ s: `[${b}, ${c}]` });
    const { standings, byRace } = await m.getLeagueScores(starts.l.id);
    const expected = m.roundPoints([b, c].reduce((sum, id) => sum + m.scoreDriver(stats.get(id)!, m.SCORING_PRESETS.nascar).total, 0));
    expect(expected).toBeGreaterThan(0);
    expect(byRace.get(nextRace.id)!.get(ann)!.points).toBe(expected);
    // Ann raced ben. Cat, the odd one out without a lineup, raced the average of the two.
    const benPoints = byRace.get(nextRace.id)!.get(ben)!.points;
    expect(benPoints).toBeGreaterThan(0);
    expect(benPoints).not.toBe(expected);
    const row = (id: string) => standings.find((s) => s.teamId === id)!;
    const [first, second] = expected > benPoints ? [ann, ben] : [ben, ann];
    expect(row(first)).toMatchObject({ rank: 1, record: { won: 1, lost: 0, tied: 0, against: Math.min(expected, benPoints) } });
    expect(row(second)).toMatchObject({ rank: 2, record: { won: 0, lost: 1, tied: 0, against: Math.max(expected, benPoints) } });
    expect(row(ann)).toMatchObject({ points: expected });
    expect(row(starts.team("cat"))).toMatchObject({ rank: 3, points: 0, record: { won: 0, lost: 1, tied: 0, against: m.roundPoints((expected + benPoints) / 2) } });

    // A late arrival changes who meets from here on, never what already happened.
    const before = (await m.getPairings(starts.l.id)).get(nextRace.id);
    expect(before).toEqual(upcoming);
    await m.db.update(m.leagues).set({ maxTeams: 4 }).where(eq(m.leagues.id, starts.l.id));
    await m.db.insert(m.user).values({ id: "eve", name: "eve", email: "eve@example.com" });
    await m.joinLeague("eve", starts.l.inviteCode, "late racing");
    const after = await m.getPairings(starts.l.id);
    expect(after.get(nextRace.id)).toEqual(before);
    expect([...after.values()][1]!.every(([, b]) => b != null)).toBe(true);
    // If someone leaves, whoever faced them is measured against the average instead.
    await m.db.delete(m.teams).where(eq(m.teams.id, ben));
    expect((await m.getPairings(starts.l.id)).get(nextRace.id)).toEqual([[starts.team("cat"), null], [ann, null]]);
    // Leagues playing for total points have no matchups or records.
    expect((await m.getPairings(season_.l.id)).size).toBe(0);
    expect((await m.getLeagueScores(season_.l.id)).standings.every((s) => s.record == null)).toBe(true);
    // Everyone can now see who ran, after the garage swaps, and nothing about next week.
    const next = (await m.getPointsRaces(1, season))[4]!;
    await m.saveLineup(starts.l, ann, next.id, { starters: [b, d], garage: [] });
    const cap = starts.l.settings.startCap.max;
    expect((await board()).map((r) => [r.driverId, r.count, r.left]).sort()).toEqual([[b, 1, cap - 1], [c, 1, cap - 1]].sort());
    expect((await board()).find((r) => r.driverId === b)).toMatchObject({ races: [{ week: 4, finish: stats.get(b)!.finish }] });
    // Nobody's capped starts get spent for them.
    expect(await lineupOf(starts.team("cat"), nextRace.id)).toBeUndefined();

    // Drafted leagues fill in for people who forgot.
    await m.settleLeague(season_.l);
    for (const t of season_.teams) {
      const row = (await lineupOf(t.id, nextRace.id))!;
      expect(row).toMatchObject({ auto: true });
      expect(row.starters).toHaveLength(3);
      expect(row.garage).toHaveLength(1);
    }
    // The weekly draft nobody attended was completed at the green flag, and the next one is lined up.
    await m.settleLeague(weekly.l);
    const all = (await Promise.all(weekly.teams.map((t) => lineupOf(t.id, nextRace.id)))).flatMap((r) => [...r!.starters, ...r!.garage]);
    expect(new Set(all).size).toBe(12);
    expect((await m.getCurrentDraft(weekly.l))!.raceId).not.toBe(nextRace.id);
    await m.settleLeague(lonely.l);
  }, 20_000);

  it("locks the rules once a race has started", async () => {
    const [l] = await m.db.select().from(m.leagues).where(eq(m.leagues.format, "weekly_starts"));
    expect(await m.rulesLocked(l!)).toMatch(/first race has started/);
    const fresh = await league("weekly_starts");
    expect(fresh.l.startWeek).toBe(5);
    expect(await m.rulesLocked(fresh.l)).toBeNull();
  });

  it("lets full-time drivers start every race, and only the commissioner replace them", async () => {
    const { l, team, teams } = await league("weekly_starts", (s) => { s.startCap.max = 1; s.startCap.fullTime = 1; });
    const [ann, ben] = [team("ann"), team("ben")];
    const [first, second, third] = (await m.getPointsRaces(1, season)).filter((r) => r.week! >= 5) as [Race, Race, Race];
    const [a, b, c] = (await m.draftPool(l, null)) as [number, number, number];
    const set = (raceId: number, ...starters: number[]) => m.saveLineup(l, ben, raceId, { starters, garage: [] });
    await set(first.id, a, b);
    await expect(set(second.id, a)).rejects.toThrow(/no starts left/);
    await m.addFullTime(l, ben, a);
    await set(second.id, a);
    await set(third.id, a);
    await expect(set(second.id, a, b)).rejects.toThrow(/no starts left/);
    await expect(m.addFullTime(l, ben, c)).rejects.toThrow(/gets 1 full-time driver/);

    // Changing your mind is free until a race starts, but the extra starts go with it.
    await m.dropFullTime(l, ben, a);
    expect([(await lineupOf(ben, first.id))!.starters, (await lineupOf(ben, second.id))!.starters, (await lineupOf(ben, third.id))!.starters]).toEqual([[a, b], [], []]);
    await m.addFullTime(l, ben, a);
    await set(second.id, a);
    // It's Ben's secret for now, even from the commissioner.
    expect((await m.getFullTime(l, ann)).active.size).toBe(0);
    expect((await m.getFullTime(l, ben)).active.get(ben)).toEqual([{ driverId: a, locked: false }]);
    await expect(m.replaceFullTime(l, ben, a, c, "injured")).rejects.toThrow(/isn't one of the team's locked/);

    await m.db.update(m.fullTimeDrivers).set({ addedAt: sql`${m.fullTimeDrivers.addedAt} - interval '1 hour'` });
    await m.db.update(m.teams).set({ createdAt: sql`${m.teams.createdAt} - interval '1 hour'` }).where(eq(m.teams.leagueId, l.id));
    await setStart(first.id, -5);
    await expect(m.dropFullTime(l, ben, a)).rejects.toThrow(/Only the commissioner/);
    expect((await m.getFullTime(l, ann)).active.get(ben)).toEqual([{ driverId: a, locked: true }]);
    const starts = async () => (await m.getLeagueStarts(l, teams.map((t) => t.id), ann)).teams.get(ben)!.map((r) => [r.driverId, r.count, r.left, r.fullTime]);
    expect((await starts()).sort()).toEqual([[a, 1, null, true], [b, 1, 0, false]].sort());

    // Hurt: C steps in. A keeps the start made while full-time for free, so one normal start is left.
    await m.replaceFullTime(l, ben, a, c, "injured");
    expect((await lineupOf(ben, second.id))!.starters).toEqual([a]);
    expect((await starts()).find(([id]) => id === a)).toEqual([a, 1, 1, false]);
    await set(second.id, a, c);
    await set(third.id, c);
    await expect(set(third.id, a)).rejects.toThrow(/no starts left/);
    expect((await m.getFullTime(l, ben)).replaced).toMatchObject([{ driverId: a, reason: "injured" }]);
  });

  it("locks lineups at qualifying, with the changes the league allows", async () => {
    const { l, team } = await league("weekly_starts", (s) => { s.starters = 3; s.lineupLock = { at: "qualifying", changes: 1, from: "any", garageOpen: true }; });
    const [ann, ben, cat] = [team("ann"), team("ben"), team("cat")];
    const race = (await m.getPointsRaces(1, season)).find((r) => r.week! >= 6 && r.status === "scheduled" && !r.lineupsSeen)!;
    const qualify = (days: number) => m.db.update(m.races).set({ qualifyingAt: sql`${m.races.scheduledAt} + make_interval(days => ${days})` }).where(eq(m.races.id, race.id));
    expect(race.qualifyingAt).toEqual(new Date(race.scheduledAt.getTime() - 20 * 3600_000));
    const [a, b, c, d, e, f] = (await m.draftPool(l, race.id)) as [number, number, number, number, number, number];
    const save = (id: string, starters: number[], garage: number[]) => m.saveLineup(l, id, race.id, { starters, garage });
    await save(ann, [a, b, c], [d]);
    await save(ann, [b, a, c], [d]);
    await qualify(-400);
    await save(ann, [a, b, e], [c]);
    // Measured against qualifying, not against the last save.
    await expect(save(ann, [a, f, e], [c])).rejects.toThrow(/only change 1 driver after qualifying starts. This lineup changes 2/);
    await save(ann, [a, b, f], [e]);
    await save(ann, [a, b, c], [f]);
    expect((await lineupOf(ann, race.id))!).toMatchObject({ starters: [a, b, c], garage: [f] });
    // Nothing to compare with for Ben, so an empty lineup gets one driver. Nobody sees any of it.
    await expect(save(ben, [a, b], [])).rejects.toThrow(/changes 2/);
    await save(ben, [a], [b]);
    const stored = (await m.db.execute(sql`select starters::text || starters_before::text as x from lineups where team_id = ${ann} and race_id = ${race.id}`)).rows[0] as { x: string };
    expect(stored.x).toMatch(/^"sealed:.*""sealed:.*"$/);
    expect((await m.getLeagueScores(l.id)).byRace.has(race.id)).toBe(false);
    // Moved to a later day: open again, and measured from scratch next time.
    await qualify(0);
    await save(ann, [d, e, f], [a]);
    await qualify(-400);
    await save(ann, [d, e, b], [a]);
    // The green flag still ends it, and the secret comparison goes.
    await m.db.update(m.teams).set({ createdAt: sql`${m.teams.createdAt} - interval '1 hour'` }).where(eq(m.teams.leagueId, l.id));
    await setStart(race.id, -5);
    await expect(save(ann, [d, e, b], [a])).rejects.toThrow(/locked for this race/);
    await m.settleLeague((await m.getLeague(l.id))!);
    expect((await m.db.query.lineups.findFirst({ where: and(eq(m.lineups.teamId, ann), eq(m.lineups.raceId, race.id)) }))!).toMatchObject({ starters: [d, e, b], startersBefore: null, garageBefore: null });
    expect(await lineupOf(cat, race.id)).toBeUndefined();
    await m.syncSchedule(season);
    await m.db.update(m.races).set({ lineupsSeen: false }).where(eq(m.races.id, race.id));
  });

  it("finishes a weekly draft before a qualifying lock", async () => {
    const { l } = await league("weekly_draft", (s) => { s.starters = 2; s.lineupLock = { at: "qualifying", changes: 0, from: "any", garageOpen: false }; });
    const draft = (await m.getCurrentDraft(l))!;
    const race = await raceRow(draft.raceId!);
    expect(draft.scheduledAt).toEqual(new Date(race.qualifyingAt!.getTime() - l.settings.draft.hoursBeforeRace * 3600_000));
    // One the commissioner never got around to starting.
    const [waiting] = await m.db.update(m.drafts).set({ scheduledAt: null }).where(eq(m.drafts.id, draft.id)).returning();
    expect((await m.tickDraft(l, waiting!, new Date(race.qualifyingAt!.getTime() - 1))).status).toBe("scheduled");
    expect((await m.tickDraft(l, waiting!, race.qualifyingAt!)).status).toBe("complete");
  });

  /** Starts a league at an earlier race, as if its teams had been there all along. */
  const backdate = async (id: string, startWeek: number) => {
    await m.db.update(m.leagues).set({ startWeek }).where(eq(m.leagues.id, id));
    await m.db.update(m.teams).set({ createdAt: new Date(Date.UTC(season - 1, 0, 1)) }).where(eq(m.teams.leagueId, id));
    return (await m.getLeague(id))!;
  };

  it("chops the lowest team, frees its drivers and ends its season", async () => {
    const made = await league("season_draft", (s) => { s.standings = "chopped"; s.starters = 1; s.bench = 1; });
    await m.startDraft(made.l, (await m.getCurrentDraft(made.l))!);
    await m.tickDraft(made.l, (await m.getCurrentDraft(made.l))!, new Date(Date.now() + 86_400_000));
    const l = await backdate(made.l.id, 2);
    const all = await m.getPointsRaces(1, season);
    const [second, third] = [all[1]!, all[2]!];
    const fifth = all.findLast((r) => r.status === "scheduled" && !r.lineupsSeen)!;
    const rosters = await m.getRosters(l.id);
    const stats = (await m.getRaceStats([second.id])).get(second.id)!;
    const worth = (id: number) => (stats.has(id) ? m.scoreDriver(stats.get(id)!, l.scoring).total : 0);
    // Everyone runs their first driver, so the lowest of those is the one to go.
    const picks = made.teams.map((t) => ({ id: t.id, driver: rosters.find((r) => r.teamId === t.id)!.driverId }));
    for (const p of picks) for (const race of [second, third, fifth]) await m.db.insert(m.lineups).values({ teamId: p.id, raceId: race.id, starters: [p.driver], garage: [] });
    const order = [...picks].sort((a, b) => worth(b.driver) - worth(a.driver));
    const [gone, safe] = [order.at(-1)!, order[0]!];
    expect(worth(gone.driver)).toBeLessThan(worth(order[1]!.driver));

    // Straight after the race it isn't official yet, so nothing is given away.
    await m.db.update(m.races).set({ scheduledAt: new Date(Date.now() - 5 * 3600_000) }).where(eq(m.races.id, second.id));
    await m.db.update(m.races).set({ status: "scheduled", scheduledAt: new Date(Date.now() + 86_400_000 * 2) }).where(eq(m.races.id, third.id));
    await m.settleLeague(l);
    const chopped = async () => (await m.computeLeagueScores((await m.getLeague(l.id))!)).chopped!;
    expect(await chopped()).toMatchObject({ pendingUntil: new Date((await raceRow(second.id)).scheduledAt.getTime() + 86_400_000), due: [], next: { raceId: third.id } });
    expect((await chopped()).teams.at(-1)).toMatchObject({ teamId: gone.id, state: "out", official: false });
    expect((await m.getLeague(l.id))!.chops).toEqual([]);
    await expect(m.saveLineup(l, gone.id, fifth.id, { starters: [gone.driver], garage: [] })).rejects.toThrow(/been chopped/);
    await expect(m.addDrop(l, safe.id, gone.driver, safe.driver)).rejects.toThrow(/already has/);
    // Rivals carry on as normal, and nobody new gets in.
    await m.saveLineup(l, safe.id, fifth.id, { starters: [safe.driver], garage: [] });
    await m.db.update(m.leagues).set({ maxTeams: 9, format: "weekly_starts" }).where(eq(m.leagues.id, l.id));
    await m.db.insert(m.user).values({ id: "fay", name: "fay", email: "fay@example.com" }).onConflictDoNothing();
    await expect(m.joinLeague("fay", l.inviteCode, "too late")).rejects.toThrow(/already under way/);
    await m.db.update(m.leagues).set({ format: "season_draft" }).where(eq(m.leagues.id, l.id));

    // A day later the drivers go back into the pool.
    await m.db.update(m.races).set({ scheduledAt: second.scheduledAt }).where(eq(m.races.id, second.id));
    const fresh = { ...l };
    await Promise.all([m.settleLeague(fresh), m.settleLeague({ ...l })]);
    expect((await m.getLeague(l.id))!.chops).toEqual([{ raceId: second.id, teams: [gone.id] }]);
    expect((await m.getRosters(l.id)).some((r) => r.teamId === gone.id)).toBe(false);
    expect(await lineupOf(gone.id, second.id)).toBeDefined();
    expect(await lineupOf(gone.id, fifth.id)).toBeUndefined();
    const current = (await m.getLeague(l.id))!;
    await m.addDrop(current, safe.id, gone.driver, safe.driver);
    expect((await m.getRosters(l.id)).find((r) => r.driverId === gone.driver)!.teamId).toBe(safe.id);
    const view = await m.getRaceView(current, await raceRow(second.id), safe.id);
    expect(view.chop).toMatch(/was chopped after this race\.$/);
    expect(view.teams.every((t) => t.counts)).toBe(true);
    expect(view.teams.find((t) => t.teamId === gone.id)!.note).toBe("Chopped after race 2");
    expect(view.outLabel).toBe("Already chopped");

    // Race 3 decides it between the two left, and the chopped team isn't given a lineup.
    await m.syncSchedule(season);
    await m.db.update(m.races).set({ status: "final" }).where(eq(m.races.id, third.id));
    await m.settleLeague((await m.getLeague(l.id))!);
    expect(await lineupOf(gone.id, third.id)).toBeUndefined();
    const over = await chopped();
    expect(over.champion).not.toBeNull();
    expect(over.teams.map((t) => t.state)).toEqual(["champion", "out", "out"]);
    expect(over.teams[2]!.teamId).toBe(gone.id);
    expect((await m.getLeague(l.id))!.chops).toHaveLength(2);
  });

  it("leaves chopped teams out of weekly drafts", async () => {
    const made = await league("weekly_draft", (s) => { s.standings = "chopped"; s.starters = 2; });
    const l = await backdate(made.l.id, 3);
    const third = (await m.getPointsRaces(1, season))[2]!;
    const field = [...(await m.getRaceStats([third.id])).get(third.id)!].map(([id, s]) => ({ id, pts: m.scoreDriver(s, l.scoring).total })).sort((a, b) => b.pts - a.pts);
    const [ann, ben, cat] = made.teams.map((t) => t.id) as [string, string, string];
    for (const [i, id] of [ann, cat, ben].entries()) await m.db.insert(m.lineups).values({ teamId: id, raceId: third.id, starters: [field[i * 10]!.id], garage: [] });
    await m.settleLeague(l);
    expect((await m.getLeague(l.id))!.chops).toEqual([{ raceId: third.id, teams: [ben] }]);
    const now = (await m.getLeague(l.id))!;
    const draft = await m.startDraft(now, (await m.getCurrentDraft(now))!);
    expect([...draft.order].sort()).toEqual([ann, cat].sort());
    // With one team left there's nobody to draft against.
    await m.db.update(m.leagues).set({ chops: [...now.chops, { raceId: third.id, teams: [cat] }] }).where(eq(m.leagues.id, l.id));
    await m.db.delete(m.teams).where(eq(m.teams.id, cat));
    expect(await m.getCurrentDraft((await m.getLeague(l.id))!)).toBeNull();
  });

  it("plays 36 for 36 with one driver a race and no repeats", async () => {
    const { l, team } = await league("one_and_done");
    const ahead = (await m.getPointsRaces(1, season)).filter((r) => r.status === "scheduled" && !r.lineupsSeen && r.week! >= l.startWeek);
    const [first, second] = [ahead[0]!, ahead[1]!];
    const [a, b] = (await m.draftPool(l, first.id)) as [number, number];
    const save = (raceId: number, starters: number[], garage: number[] = []) => m.saveLineup(l, team("ann"), raceId, { starters, garage });
    await save(first.id, [a]);
    await expect(save(first.id, [a, b])).rejects.toThrow(/You can start 1 driver\./);
    await expect(save(first.id, [a], [b])).rejects.toThrow(/doesn't use a garage/);
    await expect(save(second.id, [a])).rejects.toThrow(/no starts left/);
    await save(first.id, [b]);
    await save(second.id, [a]);
    // Two teams can pick the same driver.
    await m.saveLineup(l, team("ben"), first.id, { starters: [b], garage: [] });
    expect(await m.getCurrentDraft(l)).toBeNull();
  });

  it("keeps lineups locked when a race is moved after they were shown", async () => {
    const { l, team } = await league("weekly_starts");
    const race = (await m.getPointsRaces(1, season)).find((r) => r.week === 5)!;
    expect(m.lineupLocked(race, new Date())).toBe(true);
    // NASCAR's schedule still has it days away, as it would after a rainout.
    await m.syncSchedule(season);
    const moved = await raceRow(race.id);
    expect(moved.scheduledAt.getTime()).toBeGreaterThan(Date.now());
    expect(moved.lineupsSeen).toBe(true);
    const joined = { ...l, startWeek: 5 };
    await expect(m.saveLineup(joined, team("ann"), race.id, { starters: [], garage: [] })).rejects.toThrow(/locked/);
    // Race 4 was run early by the test above. Races that hadn't locked aren't affected.
    expect((await m.getPointsRaces(1, season)).filter((r) => r.lineupsSeen).map((r) => r.week)).toEqual([4, 5]);
  });

  it("plays out the playoffs by total points", async () => {
    const { l, team, teams } = await league("season_draft", (s) => { s.standings = "head_to_head"; s.playoffs = { enabled: true, teams: 4, bonus: [50, 40, 30, 20], championship: "race" }; });
    const done = (await m.getPointsRaces(1, season)).filter((r) => r.week! <= 3) as [Race, Race, Race];
    // Pretend the first race was the whole regular season and the next two are the playoffs.
    await m.db.update(m.races).set({ isPlayoff: sql`coalesce(${m.races.week}, 0) in (2, 3)` }).where(eq(m.races.seriesId, 1));
    await m.db.update(m.leagues).set({ startWeek: 1 }).where(eq(m.leagues.id, l.id));
    const old = { createdAt: new Date(done[0].scheduledAt.getTime() - 86_400_000) };
    await m.db.update(m.teams).set(old).where(eq(m.teams.leagueId, l.id));
    const order = (await m.getEntries(done[2].id)).map((e) => e.entry.driverId);
    // In the last race Cat has the winner, Ann the runner-up and Ben the last car.
    const last = { ann: order[1]!, ben: order.at(-1)!, cat: order[0]! };
    for (const race of done) for (const u of users) await m.db.insert(m.lineups).values({ teamId: team(u), raceId: race.id, starters: [last[u as keyof typeof last]], garage: [] });

    const s = await m.getLeagueScores(l.id);
    expect(s.playoffs).toMatchObject({ champion: team("cat"), cuts: [] });
    expect(s.standings[0]).toMatchObject({ teamId: team("cat"), rank: 1, playoff: { state: "champion" } });
    // Nobody is matched up in the playoffs, and records stop at the regular season.
    expect([...s.matchups].filter(([, list]) => list.length).map(([id]) => id)).toEqual(expect.arrayContaining([done[0].id]));
    expect(s.matchups.get(done[1].id)).toEqual([]);
    expect(s.regularStandings.every((r) => r.record!.won + r.record!.lost + r.record!.tied === 1)).toBe(true);
    for (const t of s.playoffs!.teams) {
      const scored = [done[1], done[2]].reduce((sum, r) => sum + s.byRace.get(r.id)!.get(t.teamId)!.points, 0);
      expect(t.points).toBe(m.roundPoints([50, 40, 30][t.seed - 1]! + scored));
      expect(t.seed).toBe(s.regularStandings.findIndex((r) => r.teamId === t.teamId) + 1);
    }
    const view = await m.getRaceView((await m.getLeague(l.id))!, done[2], team("ben"));
    expect(view.matchups).toEqual([]);
    expect(view.teams.every((t) => t.counts)).toBe(true);
    expect(teams).toHaveLength(3);
    await m.syncSchedule(season);
  });

  /** A season draft league that has picked its teams, and no longer cares about races before week 3. */
  const drafted = async (tweak: Parameters<typeof league>[1] = () => {}, startWeek = 3) => {
    const made = await league("season_draft", tweak);
    const l = await backdate(made.l.id, startWeek);
    const d = await m.startDraft(l, (await m.getCurrentDraft(l))!);
    await m.tickDraft(l, d, new Date(Date.now() + 86_400_000));
    const roster = async (u: string) => (await m.getRosters(l.id)).filter((r) => r.teamId === made.team(u)).map((r) => r.driverId);
    return { ...made, l, roster };
  };
  const news = async (leagueId: string) => (await m.getMessages(m.leagueRoom({ id: leagueId }), 50)).messages.filter((x) => x.news).map((x) => x.body);
  /** Puts the schedule back, then makes week 3 the last race and gives everyone `days` until week 4. */
  const between = async (hoursAgo: number, days = 3) => {
    await m.syncSchedule(season);
    const [third, fourth] = (await m.getPointsRaces(1, season)).filter((r) => r.week === 3 || r.week === 4) as [Race, Race];
    await m.db.update(m.races).set({ status: "final", scheduledAt: new Date(Date.now() - hoursAgo * 3600_000) }).where(eq(m.races.id, third.id));
    await m.db.update(m.races).set({ status: "scheduled", lineupsSeen: false, qualifyingAt: null, scheduledAt: new Date(Date.now() + days * 86_400_000) }).where(eq(m.races.id, fourth.id));
    return [await raceRow(third.id), await raceRow(fourth.id)] as const;
  };

  it("runs a league chat with unread counts, limits and news nobody can delete", async () => {
    const { l, team } = await league("weekly_starts");
    const other = await league("weekly_starts", () => {}, ["ben", "cat"]);
    const [ann, ben] = [team("ann"), team("ben")];
    const read = async () => (await m.getMessages(m.leagueRoom(l), 50)).messages;
    const unread = async (id: string) => (await m.countUnread((await m.getTeams(l.id)).find((t) => t.id === id)!)).league;
    await m.sendMessage(l, ann, { body: "Good luck" });
    await m.sendMessage(l, ben, { body: "You'll need it" });
    expect((await read()).map((x) => x.body)).toEqual(["Good luck", "You'll need it"]);
    expect([await unread(ann), await unread(ben)]).toEqual([1, 0]);
    await m.postNews(m.db, l.id, "Something happened.");
    expect([await unread(ann), await unread(ben)]).toEqual([2, 1]);
    const [first, second, announced] = (await read()).map((x) => x.id) as [number, number, number];
    await m.markSeen(m.leagueRoom(l), ann, announced);
    await m.markSeen(m.leagueRoom(l), ann, first);
    expect(await unread(ann)).toBe(0);
    expect((await m.getMessages(m.leagueRoom(l), 2))).toMatchObject({ more: true, messages: [{ id: second }, { id: announced }] });

    await expect(m.deleteMessage(l, ben, false, first)).rejects.toThrow(/can't be deleted/);
    await expect(m.deleteMessage(l, ann, true, announced)).rejects.toThrow(/can't be deleted/);
    // Being commissioner of one league means nothing in another.
    await expect(m.deleteMessage(other.l, other.team("ben"), true, first)).rejects.toThrow(/can't be deleted/);
    await m.deleteMessage(l, ann, true, second);
    await m.deleteMessage(l, ann, false, first);
    expect((await read()).map((x) => x.id)).toEqual([announced]);

    const burst = await Promise.allSettled(Array.from({ length: 14 }, (_, i) => m.sendMessage(l, team("cat"), { body: String(i) })));
    expect(burst.filter((r) => r.status === "fulfilled")).toHaveLength(10);
    // What was said before someone joined isn't new to them, and messages outlive the team that wrote them.
    await m.db.update(m.teams).set({ createdAt: new Date() }).where(eq(m.teams.id, ben));
    expect(await unread(ben)).toBe(0);
    await m.db.delete(m.teams).where(eq(m.teams.id, team("cat")));
    expect((await read()).filter((x) => !x.news).every((x) => x.teamId === null)).toBe(true);
  });

  it("adds pictures, GIFs, replies, reactions and edits to the chat", async () => {
    const { l, team } = await league("weekly_starts");
    const other = await league("weekly_starts", () => {}, ["ben", "cat"]);
    const [ann, ben, cat] = [team("ann"), team("ben"), team("cat")];
    const read = async () => (await m.getMessages(m.leagueRoom(l), 50)).messages;
    const photo = await sharp({ create: { width: 3000, height: 1500, channels: 3, background: "#b3123a" } }).withExif({ IFD3: { GPSLatitude: "35/1 21/1 0/1" } }).jpeg().toBuffer();
    expect((await sharp(photo).metadata()).exif).toBeDefined();

    // Pictures are shrunk, lose where they were taken, and stay private until they're sent.
    const [one, two] = [await m.savePicture(l, ann, photo), await m.savePicture(l, ann, photo)];
    expect(one).toMatchObject({ width: 1600, height: 800 });
    const stored = (await m.getPicture(l, ann, one.id))!;
    expect(await sharp(stored).metadata()).toMatchObject({ format: "webp", width: 1600 });
    expect((await sharp(stored).metadata()).exif).toBeUndefined();
    expect(await m.getPicture(l, ben, one.id)).toBeNull();
    await expect(m.savePicture(l, ann, Buffer.from("<svg onload='alert(1)'/>"))).rejects.toThrow(/couldn't read that picture/);
    await expect(m.sendMessage(l, ben, { body: "Mine now", pictures: [one.id] })).rejects.toThrow(/Add it again/);
    await expect(m.sendMessage(l, ann, { body: "" })).rejects.toThrow(/Write something/);
    const key = crypto.randomUUID();
    const [first, again] = [await m.sendMessage(l, ann, { key, body: "", pictures: [two.id, one.id] }), await m.sendMessage(l, ann, { key, body: "", pictures: [two.id, one.id] })];
    expect(again).toBe(first);
    expect(await read()).toMatchObject([{ id: first, body: "", key, pictures: [{ id: two.id }, { id: one.id, width: 1600, height: 800 }] }]);
    expect(await m.getPicture(l, ben, one.id)).not.toBeNull();
    expect(await m.getPicture(other.l, other.team("ben"), one.id)).toBeNull();

    // Replies carry what they answer, even after it changes or goes.
    const media = { kind: "gif" as const, id: "x", url: "https://static.klipy.com/x.webp", preview: "https://static.klipy.com/x.webp", width: 200, height: 100, title: "Burnout" };
    const reply = await m.sendMessage(l, ben, { body: "@ANN racing nice one", replyTo: first, media });
    expect((await read())[1]).toMatchObject({ body: `<@${ann}> nice one`, media, reply: { id: first, teamId: ann, kind: "2 pictures" } });
    const elsewhere = await m.sendMessage(other.l, other.team("ben"), { body: "Hello", replyTo: first });
    expect((await m.getMessages(m.leagueRoom(other.l), 5)).messages).toMatchObject([{ id: elsewhere, reply: null }]);

    // Only its writer can edit a message, and it can't be emptied unless something else is left.
    await m.editMessage(l, ben, reply, "Nice one, @cat racing");
    expect((await read())[1]).toMatchObject({ body: `Nice one, <@${cat}>`, edited: true });
    await expect(m.editMessage(l, ann, reply, "I love ann")).rejects.toThrow(/can't be changed/);
    await expect(m.editMessage(other.l, other.team("ben"), reply, "x")).rejects.toThrow(/can't be changed/);
    await m.editMessage(l, ben, reply, "");
    const words = await m.sendMessage(l, cat, { body: "Just words" });
    await expect(m.editMessage(l, cat, words, "")).rejects.toThrow(/delete the message instead/);

    // Reactions, once each per team.
    await m.react(l, ben, first, "🔥", true);
    await m.react(l, ben, first, "🔥", true);
    await m.react(l, cat, first, "🔥", true);
    await m.react(l, cat, first, "😂", true);
    expect((await read())[0]!.reactions).toEqual([{ emoji: "🔥", teams: [ben, cat] }, { emoji: "😂", teams: [cat] }]);
    await m.react(l, ben, first, "🔥", false);
    expect((await read())[0]!.reactions[0]).toEqual({ emoji: "🔥", teams: [cat] });
    await expect(m.react(other.l, other.team("ben"), first, "🔥", true)).rejects.toThrow(/was deleted/);
    for (const emoji of ["👍", "❤️", "😮"] as const) await m.react(l, cat, first, emoji, true);
    await expect(m.react(l, cat, first, "😢", true)).rejects.toThrow(/up to 5/);

    // Deleting takes the pictures along, and says so where it was answered.
    await m.deleteMessage(l, ann, false, first);
    expect(await m.db.$count(m.chatPictures, eq(m.chatPictures.leagueId, l.id))).toBe(0);
    expect((await read())[0]!.reply).toEqual({ id: first, gone: true });

    // Never sent, so it goes within a day or so.
    const forgotten = await m.savePicture(l, cat, photo);
    await m.sweepPictures();
    expect(await m.getPicture(l, cat, forgotten.id)).not.toBeNull();
    await m.db.update(m.chatPictures).set({ createdAt: new Date(Date.now() - 25 * 3600_000) }).where(eq(m.chatPictures.id, forgotten.id));
    await m.sweepPictures();
    expect(await m.getPicture(l, cat, forgotten.id)).toBeNull();
  });

  it("shows who has read what and who's typing", async () => {
    const { l, team } = await league("weekly_starts");
    const [ann, ben, cat] = [team("ann"), team("ben"), team("cat")];
    const id = await m.sendMessage(l, ann, { body: "Hi" });
    await m.setTyping(m.leagueRoom(l), ben);
    expect(await m.getChat(m.leagueRoom(l), 50)).toMatchObject({ seen: { [ann]: id, [ben]: 0, [cat]: 0 }, typing: [ben] });
    const answer = await m.sendMessage(l, ben, { body: "Hello" });
    await m.markSeen(m.leagueRoom(l), cat, id);
    expect(await m.getChat(m.leagueRoom(l), 50)).toMatchObject({ seen: { [ann]: id, [ben]: answer, [cat]: id }, typing: [] });
    await m.db.update(m.teams).set({ typingAt: new Date(Date.now() - 10_000) }).where(eq(m.teams.id, cat));
    expect((await m.getChat(m.leagueRoom(l), 50)).typing).toEqual([]);
  });

  it("keeps private messages between the two managers in them", async () => {
    // Ann runs the league, and isn't part of the conversation.
    const { l, team } = await league("weekly_starts");
    const other = await league("weekly_starts", () => {}, ["ben", "cat"]);
    const [ann, ben, cat] = [team("ann"), team("ben"), team("cat")];
    const row = async (id: string) => (await m.getTeams(l.id)).find((t) => t.id === id)!;
    const unread = async (id: string) => m.countUnread(await row(id));
    const between = async (a: string, b: string) => (await m.getChat(await m.privateRoom(l, a, b), 50)).messages;
    const everything = async (id: string) => JSON.stringify([await m.getChat(m.leagueRoom(l), 50), await m.getConversations(l, id), ...(await Promise.all([ann, ben, cat].filter((x) => x !== id).map((x) => between(id, x))))]);

    expect(await m.privateRoom(l, ben, cat)).toBeNull();
    expect(await between(ben, cat)).toEqual([]);
    // Both write first at the same moment, and it's still one conversation.
    const [hey, there] = await Promise.all([m.sendMessage(l, ben, { body: "Psst, secret trade", to: cat }), m.sendMessage(l, cat, { body: "You there?", to: ben })]);
    expect(await m.db.$count(m.privateChats, eq(m.privateChats.leagueId, l.id))).toBe(1);
    expect((await between(ben, cat)).map((x) => x.body).sort()).toEqual(["Psst, secret trade", "You there?"]);
    expect(await between(cat, ben)).toEqual(await between(ben, cat));

    // It's nowhere in what the commissioner can load, or in their counts.
    expect(await everything(ann)).not.toMatch(/secret|You there/);
    expect(await unread(ann)).toEqual({ league: 0, private: 0 });
    expect(await m.getConversations(l, ann)).toMatchObject([{ last: null, unread: 0 }, { last: null, unread: 0 }]);
    // Nor can they do anything to it by guessing its number.
    await expect(m.react(l, ann, hey, "🔥", true)).rejects.toThrow(/was deleted/);
    await expect(m.deleteMessage(l, ann, true, hey)).rejects.toThrow(/can't be deleted/);
    await expect(m.editMessage(l, ann, hey, "x")).rejects.toThrow(/can't be changed/);
    const nosy = await m.sendMessage(l, ann, { body: "What did they say?", replyTo: hey });
    const sly = await m.sendMessage(l, ann, { body: "And here?", replyTo: hey, to: ben });
    expect((await m.getChat(m.leagueRoom(l), 50)).messages).toMatchObject([{ id: nosy, reply: null }]);
    expect(await between(ann, ben)).toMatchObject([{ id: sly, reply: null }]);
    // Quoting a private message in the league's chat doesn't bring it along, even for someone who can see it.
    const slip = await m.sendMessage(l, ben, { body: "Oops", replyTo: hey });
    expect((await m.getChat(m.leagueRoom(l), 50)).messages.find((x) => x.id === slip)).toMatchObject({ reply: null });
    // The same people in another league have a separate conversation there.
    expect(await m.privateRoom(other.l, other.team("ben"), other.team("cat"))).toBeNull();
    await expect(m.sendMessage(l, ben, { body: "Hi", to: other.team("cat") })).rejects.toThrow(/isn't in this league/);
    await expect(m.sendMessage(l, ben, { body: "Hi me", to: ben })).rejects.toThrow(/isn't in this league/);

    // Pictures are only for the two of them.
    const photo = await m.savePicture(l, ben, await sharp({ create: { width: 40, height: 20, channels: 3, background: "#123" } }).png().toBuffer());
    const sent = await m.sendMessage(l, ben, { body: "", pictures: [photo.id], to: cat });
    expect(await m.getPicture(l, cat, photo.id)).not.toBeNull();
    expect(await m.getPicture(l, ben, photo.id)).not.toBeNull();
    expect(await m.getPicture(l, ann, photo.id)).toBeNull();

    // Reading, typing and the list.
    const room = (await m.privateRoom(l, cat, ben))!;
    await m.markSeen(room, cat, Math.max(hey, there));
    expect(await unread(cat)).toMatchObject({ private: 1 });
    await m.setTyping(room, cat);
    expect(await m.getChat(room, 50)).toMatchObject({ typing: [cat] });
    expect((await m.getChat(m.leagueRoom(l), 50)).typing).toEqual([]);
    expect((await m.getConversations(l, cat))[0]).toMatchObject({ teamId: ben, unread: 1, last: { id: sent, mine: false, text: "Picture" } });
    await m.markSeen(room, cat, sent);
    expect(await unread(cat)).toMatchObject({ private: 0 });
    expect((await m.getChat(room, 50)).seen).toMatchObject({ [cat]: sent });
    expect((await row(cat)).chatSeen).toBe(0);
    // Reading the league's chat doesn't clear them.
    await m.sendMessage(l, cat, { body: "One more", to: ben });
    await m.markSeen(m.leagueRoom(l), ben, 2 ** 30);
    expect(await unread(ben)).toEqual({ league: 0, private: 2 });

    // Only whoever it's for is told, whatever everyone else asked to hear about.
    await m.db.delete(m.pushSubscriptions);
    for (const u of users) await m.subscribe(u, { endpoint: `https://fcm.googleapis.com/fcm/send/${u}`, keys: { p256dh: "key", auth: "auth" } });
    await m.setChatAlerts(ann, "all");
    const heard = async (body: string) => {
      phones.got = [];
      await m.alertChat(l, await m.sendMessage(l, ben, { body, to: cat }));
      return phones.got.map((g) => [g.endpoint.split("/").at(-1), g.title, g.body, g.url]);
    };
    expect(await heard("@everyone @ann racing hello")).toEqual([["cat", "ben racing, privately", "@everyone @ann racing hello", `/leagues/${l.id}/chat/private/${ben}`]]);
    await m.setChatAlerts(cat, "off");
    expect(await heard("Still there?")).toEqual([]);
    await m.db.delete(m.pushSubscriptions);

    // It goes when either of them does, and never turns up in the league's chat instead.
    await m.db.delete(m.teams).where(eq(m.teams.id, cat));
    expect(await m.privateRoom(l, ben, cat)).toBeNull();
    expect(await everything(ann)).not.toMatch(/secret|You there|One more|Still there/);
    expect(await m.getPicture(l, ben, photo.id)).toBeNull();
    expect(await m.db.$count(m.leagueMessages, eq(m.leagueMessages.privateChatId, room.privateChatId!))).toBe(0);
  });

  it("sends chat notifications to whoever asked for them", async () => {
    const { l, team } = await league("weekly_starts");
    const [ann, ben, cat] = [team("ann"), team("ben"), team("cat")];
    await m.db.delete(m.pushSubscriptions);
    for (const u of users) await m.subscribe(u, { endpoint: `https://fcm.googleapis.com/fcm/send/${u}`, keys: { p256dh: "key", auth: "auth" } });
    const heard = async (from: string, draft: Parameters<typeof m.sendMessage>[2]) => {
      phones.got = [];
      const id = await m.sendMessage(l, from, draft);
      await m.alertChat(l, id);
      return { id, got: phones.got.map((g) => `${g.endpoint.split("/").at(-1)}: ${g.title}. ${g.body}`).sort() };
    };
    const hello = await heard(ann, { body: "Morning" });
    expect(hello.got).toEqual([]);
    expect((await heard(ann, { body: "@ben racing you up?" })).got).toEqual(["ben: ann racing in weekly_starts league. @ben racing you up?"]);
    expect((await heard(ben, { body: "Yes", replyTo: hello.id })).got).toEqual(["ann: ben racing in weekly_starts league. Yes"]);
    expect((await heard(cat, { body: "@everyone draft tonight" })).got).toHaveLength(2);
    // Mentioning or answering yourself isn't news to you.
    expect((await heard(ann, { body: "@ann racing", replyTo: hello.id })).got).toEqual([]);
    await m.setChatAlerts(ben, "off");
    await m.setChatAlerts(cat, "all");
    expect((await heard(ann, { body: "@everyone hi" })).got).toEqual(["cat: ann racing in weekly_starts league. @everyone hi"]);
    expect((await heard(ben, { body: "Vote" })).got).toEqual(["cat: ben racing in weekly_starts league. Vote"]);
    expect((await heard(ann, { body: "x".repeat(500) })).got[0]!.length).toBeLessThan(240);
    await m.db.delete(m.pushSubscriptions);
  });

  it("trades drivers between teams, with the commissioner's approval", async () => {
    await between(100);
    const { l, team, roster } = await drafted();
    const [ann, ben, cat] = [team("ann"), team("ben"), team("cat")];
    const nextUp = (await m.getPointsRaces(1, season)).find((r) => r.week === 4)!;
    const [b, c] = [await roster("ben"), await roster("cat")];
    const offer = (from: string, to: string, gives: number[], gets: number[]) => m.offerTrade(l, from, { toTeamId: to, gives, gets, note: null });
    const latest = async (teamId: string) => (await m.getTrades(l, teamId))[0];
    await expect(offer(ben, cat, [b[0]!], [c[0]!, c[1]!])).rejects.toThrow(/would have 6 drivers/);
    await expect(offer(ben, cat, [c[0]!], [c[1]!])).rejects.toThrow(/isn't on ben racing/);
    await expect(offer(ben, crypto.randomUUID(), [b[0]!], [c[0]!])).rejects.toThrow(/isn't in this league/);

    await m.saveLineup(l, ben, nextUp.id, { starters: [b[0]!, b[1]!], garage: [] });
    await m.saveLineup(l, cat, nextUp.id, { starters: [c[0]!, c[1]!], garage: [] });
    await offer(ben, cat, [b[0]!], [c[0]!]);
    const deal = (await latest(cat))!;
    // Nobody outside the two teams knows about an offer, and only the right one can act on it.
    expect(await m.getTrades(l, ann)).toEqual([]);
    await expect(m.answerTrade(l, ann, deal.id, true)).rejects.toThrow(/Only the team/);
    await expect(m.answerTrade(l, ben, deal.id, true)).rejects.toThrow(/Only the team/);
    await expect(m.reviewTrade(l, deal.id, true)).rejects.toThrow(/isn't waiting/);
    expect(await m.countWaiting(l, cat, false)).toEqual({ offers: 1, approvals: 0 });
    await m.answerTrade(l, cat, deal.id, true);
    expect(await m.countWaiting(l, ann, true)).toEqual({ offers: 0, approvals: 1 });
    expect(await roster("ben")).toContain(b[0]);
    await expect(m.cancelTrade(l, ben, deal.id)).rejects.toThrow(/isn't open/);

    // Approved twice at once, it happens once.
    const twice = await Promise.allSettled([m.reviewTrade(l, deal.id, true), m.reviewTrade(l, deal.id, true)]);
    expect(twice.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await roster("ben")).toEqual(expect.arrayContaining([c[0], b[1]]));
    expect(await roster("cat")).toEqual(expect.arrayContaining([b[0], c[1]]));
    expect((await lineupOf(ben, nextUp.id))!.starters).toEqual([b[1]]);
    expect((await lineupOf(cat, nextUp.id))!.starters).toEqual([c[1]]);
    expect((await latest(ann))!.status).toBe("done");
    expect(await news(l.id)).toHaveLength(1);

    // The commissioner's own trades don't wait. One of the drivers was in another offer, which can't happen now.
    const a = await roster("ann");
    await offer(ben, cat, [b[1]!], [c[1]!]);
    await offer(ben, ann, [b[1]!], [a[0]!]);
    await m.answerTrade(l, ann, (await latest(ann))!.id, true);
    expect(await roster("ann")).toContain(b[1]);
    expect((await m.getTrades(l, cat)).filter((t) => t.status === "open")).toEqual([]);
    expect((await m.getTrades(l, cat)).map((t) => t.status).sort()).toEqual(["done", "done", "void"]);

    // Two deals for the same driver, answered together: the first one wins.
    const [b2, a2, c2] = [await roster("ben"), await roster("ann"), await roster("cat")];
    const quick = { ...l, settings: { ...l.settings, trades: { enabled: true, review: "none" as const, deadline: "none" as const } } };
    await offer(ben, ann, [b2[0]!], [a2[0]!]);
    await offer(ben, cat, [b2[0]!], [c2[0]!]);
    const [toAnn, toCat] = [(await m.getTrades(l, ann)).find((t) => t.status === "open")!, (await m.getTrades(l, cat)).find((t) => t.status === "open")!];
    const both = await Promise.allSettled([m.answerTrade(quick, ann, toAnn.id, true), m.answerTrade(quick, cat, toCat.id, true)]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const u of users) expect(await roster(u)).toHaveLength(5);

    // Dropping a driver calls off any trade they were in.
    const b3 = await roster("ben");
    await offer(ben, cat, [b3[0]!], [(await roster("cat"))[0]!]);
    await m.addDrop(l, ben, null, b3[0]!);
    expect((await m.getTrades(l, ben)).some((t) => t.status === "open")).toBe(false);
    await expect(offer(ben, cat, [b3[0]!], [(await roster("cat"))[0]!])).rejects.toThrow(/isn't on ben racing/);
    const off = { ...l, settings: { ...l.settings, trades: { ...l.settings.trades, enabled: false } } };
    await expect(m.offerTrade(off, ben, { toTeamId: cat, gives: [b3[1]!], gets: [c2[1]!], note: null })).rejects.toThrow(/doesn't allow trades/);
    const late = { ...l, settings: { ...l.settings, lineupLock: { at: "qualifying" as const, changes: 0, from: "any" as const, garageOpen: false } } };
    await m.offerTrade(late, ben, { toTeamId: ann, gives: [b3[1]!], gets: [(await roster("ann"))[0]!], note: null });
    await m.db.update(m.races).set({ qualifyingAt: sql`now() - interval '1 minute'` }).where(eq(m.races.id, nextUp.id));
    await expect(m.answerTrade(late, ann, (await latest(ann))!.id, true)).rejects.toThrow(/between the start of qualifying/);
    await m.db.update(m.races).set({ qualifyingAt: null }).where(eq(m.races.id, nextUp.id));
  });

  it("holds free agents for sealed bids after a race, then opens them all together", async () => {
    // A day of the week whose noon in New York has already gone by, two days ago.
    const day = new Date(new Date(Date.now() - 2 * 86_400_000).toLocaleString("en-US", { timeZone: "America/New_York" })).getDay();
    await between(1);
    const { l, team, teams, roster } = await drafted((s) => { s.waivers = { bids: true, budget: 50, day }; });
    const [ann, ben, cat] = [team("ann"), team("ben"), team("cat")];
    const taken = new Set((await m.getRosters(l.id)).map((r) => r.driverId));
    const free = (await m.draftPool(l, null)).filter((d) => !taken.has(d)) as [number, number, number, number];
    const [a, b, c] = [await roster("ann"), await roster("ben"), await roster("cat")];
    const bid = (teamId: string, driverId: number, amount: number, dropId: number | null) => m.placeBid(l, teamId, { driverId, amount, dropId });
    expect((await m.getWaiverClock(l))!.state).toBe("bids");
    await expect(m.addDrop(l, ann, free[0], a[0]!)).rejects.toThrow(/held for bids/);
    await expect(bid(ann, free[0], 51, a[0]!)).rejects.toThrow(/\$50 left/);
    await expect(bid(ann, free[0], 5, null)).rejects.toThrow(/roster is full/);
    await expect(bid(ann, free[0], 5, b[0]!)).rejects.toThrow(/isn't on your team/);
    await expect(bid(ann, b[0]!, 5, a[0]!)).rejects.toThrow(/already has/);

    await bid(ann, free[0], 10, a[0]!);
    await bid(ann, free[0], 30, a[0]!); // Replaces the first.
    await bid(ann, free[1], 25, a[1]!); // Only $20 will be left.
    await bid(ben, free[0], 29, b[0]!);
    await bid(ben, free[1], 1, b[0]!);
    await bid(cat, free[2], 0, c[0]!);
    await bid(cat, free[3], 3, c[1]!);
    expect(await m.getMyBids(ann)).toMatchObject([{ driverId: free[0], amount: 30 }, { driverId: free[1], amount: 25 }]);
    const [toCancel] = (await m.getMyBids(cat)).filter((x) => x.driverId === free[3]);
    await expect(m.cancelBid(l, ben, toCancel!.id)).rejects.toThrow(/already been opened/);
    await m.cancelBid(l, cat, toCancel!.id);
    // Nothing readable is stored, and nothing is published.
    const stored = (await m.db.execute(sql`select bid::text as bid from waiver_bids where league_id = ${l.id}`)).rows as { bid: string }[];
    expect(stored).toHaveLength(5);
    expect(new Set(stored.map((r) => r.bid.length)).size).toBe(1);
    expect(stored.every((r) => r.bid.startsWith('"sealed:'))).toBe(true);
    await m.settleWaivers(l);
    expect(await m.getOpenedBids(l.id)).toBeNull();

    // Five days on, with noon on bid day behind us.
    await between(6 * 24);
    await m.db.update(m.waiverBids).set({ createdAt: sql`now() - interval '5 days'` }).where(eq(m.waiverBids.leagueId, l.id));
    await Promise.all([m.settleWaivers(l), m.settleWaivers(l), m.settleWaivers({ ...l })]);
    const result = (await m.getOpenedBids(l.id))!;
    expect(result.bids.map((x) => [x.teamId, x.driverId, x.amount, x.outcome])).toEqual([[ann, free[0], 30, "won"], [ben, free[0], 29, "outbid"], [ann, free[1], 25, "budget"], [ben, free[1], 1, "won"], [cat, free[2], 0, "won"]]);
    expect(await roster("ann")).toEqual(expect.arrayContaining([free[0], ...a.slice(1)]));
    expect(await roster("ben")).toEqual(expect.arrayContaining([free[1], ...b.slice(1)]));
    for (const t of teams) expect((await m.getRosters(l.id)).filter((r) => r.teamId === t.id)).toHaveLength(5);
    expect(Object.fromEntries(await m.getBudgets(l))).toEqual({ [ann]: 20, [ben]: 49, [cat]: 50 });
    expect(await news(l.id)).toEqual([expect.stringMatching(/^Bids were opened\. ann racing got .+ for \$30 and dropped .+ ben racing got .+ for \$1 .+ cat racing got .+ for \$0 /)]);
    // Whoever is left is free to add until the next race.
    expect((await m.getWaiverClock(l))!.state).toBe("open");
    await expect(bid(ann, free[3], 1, a[1]!)).rejects.toThrow(/right away/);
    await m.addDrop(l, ann, free[3], a[1]!);
    expect(await roster("ann")).toContain(free[3]);
  });

  it("throws out a chopped team's bids and trades, and puts its drivers up for bids", async () => {
    await between(100);
    const { l, team, roster } = await drafted((s) => { s.standings = "chopped"; s.waivers = { bids: true, budget: 100, day: 3 }; });
    const third = (await m.getPointsRaces(1, season)).find((r) => r.week === 3)!;
    const [ann, ben, cat] = [team("ann"), team("ben"), team("cat")];
    const theirs = await roster("cat");
    // Cat runs nobody, so cat goes.
    for (const u of ["ann", "ben"]) await m.db.insert(m.lineups).values({ teamId: team(u), raceId: third.id, starters: await roster(u), garage: [] }).onConflictDoUpdate({ target: [m.lineups.teamId, m.lineups.raceId], set: { starters: await roster(u) } });
    await m.db.insert(m.lineups).values({ teamId: cat, raceId: third.id, starters: [], garage: [] }).onConflictDoUpdate({ target: [m.lineups.teamId, m.lineups.raceId], set: { starters: [], garage: [] } });
    await m.db.insert(m.waiverBids).values({ leagueId: l.id, teamId: cat, bid: { driverId: 1, dropId: null, amount: 1 } });
    await m.db.insert(m.trades).values({ leagueId: l.id, fromTeamId: ben, toTeamId: cat, gives: [(await roster("ben"))[0]!], gets: [theirs[0]!] });
    await m.settleChops((await m.getLeague(l.id))!);
    const now = (await m.getLeague(l.id))!;
    expect(now.chops).toEqual([{ raceId: third.id, teams: [cat] }]);
    expect(await m.getMyBids(cat)).toEqual([]);
    expect((await m.getTrades(now, ben)).map((t) => t.status)).toEqual(["void"]);
    await expect(m.offerTrade(now, ann, { toTeamId: cat, gives: [(await roster("ann"))[0]!], gets: [theirs[0]!], note: null })).rejects.toThrow(/chopped can't trade/);
    await expect(m.placeBid(now, cat, { driverId: theirs[0]!, dropId: null, amount: 1 })).rejects.toThrow(/been chopped/);
    // Put the race back an hour, so its bids haven't been opened yet.
    await between(1);
    await m.placeBid(now, ann, { driverId: theirs[0]!, dropId: (await roster("ann"))[0]!, amount: 40 });
    expect(await m.getMyBids(ann)).toHaveLength(1);
  });

  it("lets the commissioner correct a lineup or a score, in the open", async () => {
    const [third, fourth] = await between(100);
    const made = await league("weekly_starts", (s) => { s.startCap = { ...s.startCap, enabled: true, max: 1, fullTime: 0 }; });
    const l = await backdate(made.l.id, 3);
    const [ann, ben] = [made.team("ann"), made.team("ben")];
    const field = (await m.getEntries(third.id)).map((e) => e.entry.driverId);
    const [x, y, z] = field as [number, number, number];
    await m.db.insert(m.lineups).values({ teamId: ann, raceId: third.id, starters: [x], garage: [] });
    // Ben is saving Y for the next race, which is nobody else's business.
    await m.saveLineup(l, ben, fourth.id, { starters: [y], garage: [] });
    const worth = async (d: number) => m.scoreDriver((await m.getRaceStats([third.id])).get(third.id)!.get(d)!, l.scoring).total;
    const points = async (id: string) => (await m.computeLeagueScores(l)).byRace.get(third.id)?.get(id)?.points;

    expect(await points(ann)).toBe(await worth(x));
    await m.fixLineup(l, ann, third.id, { starters: [y, z], garage: [] }, "The site was down");
    expect(await points(ann)).toBeCloseTo((await worth(y)) + (await worth(z)));
    // Ben never set one. Using Y here spends the only start, so it quietly comes out of the later lineup.
    await m.fixLineup(l, ben, third.id, { starters: [y], garage: [] }, "Texted me before the race");
    expect(await points(ben)).toBeCloseTo(await worth(y));
    expect((await lineupOf(ben, fourth.id))!.starters).toEqual([]);
    await expect(m.fixLineup(l, ben, fourth.id, { starters: [z], garage: [] }, "Too early")).rejects.toThrow(/once it has started/);
    await expect(m.fixLineup(l, ben, third.id, { starters: field.slice(0, 6), garage: [] }, "Too many")).rejects.toThrow(/^Teams can start 5 drivers/);
    await expect(m.fixLineup(l, ben, third.id, { starters: [999_999], garage: [] }, "Who?")).rejects.toThrow(/isn't available for this race/);
    await expect(m.fixLineup(made.l, crypto.randomUUID(), third.id, { starters: [], garage: [] }, "Who?")).rejects.toThrow();

    const cat = made.team("cat");
    expect(await points(cat)).toBeUndefined();
    await m.adjustScore(l, cat, third.id, 12.5, "Welcome present");
    await m.adjustScore(l, cat, third.id, -2, "Too generous");
    expect(await points(cat)).toBe(10.5);
    expect((await m.computeLeagueScores(l)).standings.find((s) => s.teamId === cat)!.points).toBe(10.5);
    expect((await m.getRaceView(l, await raceRow(third.id), ann)).teams.find((t) => t.teamId === cat)!.adjustments).toEqual([{ points: 12.5, reason: "Welcome present" }, { points: -2, reason: "Too generous" }]);
    await expect(m.adjustScore(l, cat, fourth.id, 5, "Early")).rejects.toThrow(/once it has started/);
    const { adjustments } = await m.getFix(l, cat, await raceRow(third.id));
    const elsewhere = await league("weekly_starts");
    await expect(m.undoAdjustment(elsewhere.l, adjustments[0]!.id)).rejects.toThrow(/already gone/);
    await m.undoAdjustment(l, adjustments[0]!.id);
    expect(await points(cat)).toBe(-2);
    const posted = await news(l.id);
    expect(posted).toHaveLength(5);
    expect(posted[0]).toMatch(/^The commissioner changed ann racing's lineup for .+ Reason: The site was down$/);
    expect(posted.join()).not.toContain(fourth.name);
  });

  it("only corrects drafted lineups with drivers nobody else ran", async () => {
    const [third] = await between(100);
    const { l, team, roster } = await drafted();
    await m.settleLeague(l);
    const [a, b] = [await roster("ann"), await roster("ben")];
    const ran = (await lineupOf(team("ben"), third.id))!.starters;
    await expect(m.fixLineup(l, team("ann"), third.id, { starters: [ran[0]!], garage: [] }, "Mine really")).rejects.toThrow(/isn't available for this race/);
    await m.fixLineup(l, team("ann"), third.id, { starters: a.slice(-1), garage: [] }, "Swapped back");
    expect(await lineupOf(team("ann"), third.id)).toMatchObject({ starters: a.slice(-1), auto: false });
    expect((await m.getFix(l, team("ann"), third)).owned.sort()).toEqual([...a].sort());
    expect(b).toHaveLength(5);
  });

  it("reminds managers whose lineup isn't ready, once a day before and once near the lock", async () => {
    const [, fourth] = await between(100);
    const one = await league("weekly_starts");
    const two = await league("weekly_starts", () => {}, ["ben", "ann"]);
    const [l, l2] = [await backdate(one.l.id, 3), await backdate(two.l.id, 3)];
    // Everyone else's leagues from the tests above would be reminded too.
    await m.db.delete(m.teams).where(sql`${m.teams.leagueId} not in (${l.id}, ${l2.id})`);
    const at = (u: string) => `https://fcm.googleapis.com/fcm/send/${u}`;
    const device = (u: string) => ({ endpoint: at(u), keys: { p256dh: "key", auth: "auth" } });
    await expect(m.subscribe("ann", { ...device("ann"), endpoint: "https://example.com/internal" })).rejects.toThrow(/aren't supported/);
    await m.subscribe("ann", device("ann"));
    await m.subscribe("ben", device("ben"));
    const inHours = async (h: number) => { await m.db.update(m.races).set({ scheduledAt: new Date(Date.now() + h * 3600_000) }).where(eq(m.races.id, fourth.id)); };
    const run = async () => { phones.got = []; await m.sendReminders(); return phones.got.map((g) => `${g.endpoint.split("/").at(-1)}: ${g.title}. ${g.body}`).sort(); };

    await inHours(30);
    expect(await run()).toEqual([]);
    await inHours(20);
    const field = (await m.getEntries(fourth.id)).map((e) => e.entry.driverId);
    await m.saveLineup(l, one.team("ann"), fourth.id, { starters: field.slice(0, 5), garage: [] });
    await m.saveLineup(l2, two.team("ann"), fourth.id, { starters: field.slice(0, 3), garage: [] });
    // Ann is set in one league and two short in the other. Ben hasn't started in either. Cat has no device.
    expect(await run()).toEqual([
      `ann: 2 starter spots empty for ${fourth.name}. weekly_starts league: lineups lock in about 20 hours.`,
      `ben: Set your lineup for ${fourth.name}. weekly_starts league and 1 other league: lineups lock in about 20 hours.`,
    ]);
    expect(await run()).toEqual([]);

    await inHours(2.6);
    await m.saveLineup(l2, two.team("ann"), fourth.id, { starters: field.slice(0, 5), garage: [] });
    // A service that's down is tried again next time, but a phone that has gone is forgotten.
    phones.status = 500;
    expect(await run()).toEqual([]);
    phones.status = 201;
    expect(await run()).toEqual([`ben: Set your lineup for ${fourth.name}. weekly_starts league and 1 other league: lineups lock in about 3 hours.`]);
    phones.status = 410;
    await m.notify(["ben"], { title: "x", body: "x", url: "/", tag: "x" });
    phones.status = 201;
    expect(await m.db.$count(m.pushSubscriptions)).toBe(1);
    // Someone else signs in on Ann's phone, so it's theirs now.
    await m.subscribe("cat", device("ann"));
    expect((await m.db.select().from(m.pushSubscriptions)).map((s) => s.userId)).toEqual(["cat"]);
    // The key is made once and kept sealed.
    const [key] = await m.db.select().from(m.appKeys);
    expect(key!.privateKey).toMatch(/^sealed:/);
    await inHours(-1);
    expect(await run()).toEqual([]);
  });

  it("posts each race's recap in the chat once, the morning after", async () => {
    const [third] = await between(20);
    const { l, team, roster } = await drafted((s) => { s.starters = 1; s.bench = 2; });
    const stats = (await m.getRaceStats([third.id])).get(third.id)!;
    const worth = (id: number) => (stats.has(id) ? m.scoreDriver(stats.get(id)!, l.scoring).total : 0);
    // Everyone runs their worst driver, with the next worst in the garage, so the best is on the bench.
    const ranked = new Map<string, number[]>();
    for (const u of users) {
      const mine = (await roster(u)).sort((a, b) => worth(a) - worth(b));
      ranked.set(u, mine);
      await m.db.insert(m.lineups).values({ teamId: team(u), raceId: third.id, starters: mine.slice(0, 1), garage: mine.slice(1, 2) });
    }
    await m.settleLeague(l);
    const due = m.recapDueAt(third);
    const at = (minutes: number) => new Date(due.getTime() + minutes * 60_000);
    expect(await m.postRecaps(l, at(-1))).toEqual({ posted: 0 });
    // Too long ago to be news.
    expect(await m.postRecaps(l, new Date(third.scheduledAt.getTime() + 6 * 86_400_000))).toEqual({ posted: 0 });
    const both = await Promise.all([m.postRecaps(l, at(1)), m.postRecaps({ ...l }, at(1))]);
    expect(both.map((r) => r.posted).sort()).toEqual([0, 1]);
    expect(await m.postRecaps(l, at(2))).toEqual({ posted: 0 });

    const [post, ...others] = (await m.getMessages(m.leagueRoom(l), 50)).messages.filter((x) => x.recapWeek);
    expect(others).toEqual([]);
    expect(post).toMatchObject({ news: true, teamId: null, recapWeek: 3, body: expect.stringContaining(`${third.name} recap.`), pictures: [{ width: 1080, height: 1350 }] });
    const picture = (await m.getPicture(l, team("ben"), post!.pictures[0]!.id))!;
    expect(await sharp(picture).metadata()).toMatchObject({ format: "webp", width: 1080, height: 1350 });

    // The bench is as it was that day, whatever has happened to the rosters since.
    const lost = (u: string) => worth(ranked.get(u)!.at(-1)!) - worth(ranked.get(u)![0]!);
    const worst = users.reduce((a, b) => (lost(b) > lost(a) ? b : a));
    const recap = async () => m.getRecap(l, await m.computeLeagueScores(l), await raceRow(third.id));
    const before = await recap();
    expect(before.bench).toMatchObject({ teamId: team(worst), from: "bench", sat: { driverId: ranked.get(worst)!.at(-1) }, started: { driverId: ranked.get(worst)![0] } });
    await m.db.delete(m.rosterDrivers).where(eq(m.rosterDrivers.leagueId, l.id));
    expect(await recap()).toEqual(before);
    expect(before.champions).toEqual([]);
  }, 20_000);

  it("waits until a chop is official, and stops once a chopped league has its winner", async () => {
    const [third] = await between(26);
    const made = await league("weekly_starts", (s) => { s.standings = "chopped"; s.starters = 1; });
    const l = await backdate(made.l.id, 2);
    const second = (await m.getPointsRaces(1, season)).find((r) => r.week === 2)!;
    const order = (await m.getEntries(second.id)).map((e) => e.entry.driverId);
    for (const race of [second, third]) for (const [i, t] of made.teams.entries()) await m.db.insert(m.lineups).values({ teamId: t.id, raceId: race.id, starters: [order[i * 12]!], garage: [] });
    await m.settleLeague(l);
    const now = (await m.getLeague(l.id))!;
    const official = new Date(third.scheduledAt.getTime() + 24 * 3600_000);
    expect(await m.postRecaps(now, new Date(official.getTime() - 60_000))).toEqual({ posted: 0 });
    expect(await m.postRecaps(now, new Date(Math.max(official.getTime(), m.recapDueAt(third).getTime()) + 60_000))).toEqual({ posted: 1 });
    const scores = await m.computeLeagueScores(now);
    const last = await m.getRecap(now, scores, await raceRow(third.id));
    expect(scores.chopped!.champion).not.toBeNull();
    expect(last).toMatchObject({ champions: [scores.chopped!.champion], chopped: [scores.chopped!.teams[1]!.teamId] });
    // The team that went home after race 2 isn't part of race 3's story.
    expect(last.scores).toHaveLength(2);
    expect((await news(l.id)).at(-1)).toContain("won the league!");
    expect(m.countedRaces(scores).map((r) => r.week)).toEqual([2, 3]);
  }, 20_000);

  it("brings a league back for the next season and remembers the last one", async () => {
    await between(100);
    const { l: made, teams } = await league("season_draft", (s) => { s.standings = "head_to_head"; });
    await expect(m.bringBack(made)).rejects.toThrow(/isn't over yet/);
    // Moves the league to last year, with a season of three races that are all done.
    const [real] = await m.getPointsRaces(1, season);
    const field = await m.db.select().from(m.raceEntries).where(eq(m.raceEntries.raceId, real!.id));
    const order = field.sort((a, b) => a.finish! - b.finish!).map((e) => e.driverId);
    const old = [1, 2, 3].map((week) => ({ ...real!, id: 700_000 + week, season: season - 1, week, name: `Old race ${week}`, scheduledAt: new Date(Date.UTC(season - 1, 5, week * 7)), isPlayoff: false }));
    await m.db.insert(m.races).values(old);
    for (const r of old) await m.db.insert(m.raceEntries).values(field.map((e) => ({ ...e, raceId: r.id })));
    await m.db.update(m.leagues).set({ season: season - 1, startWeek: 1, settings: { ...made.settings, playoffs: undefined as never } }).where(eq(m.leagues.id, made.id));
    for (const [i, t] of teams.entries()) await m.db.update(m.teams).set({ createdAt: new Date(Date.UTC(season - 1, 0, 1, i)) }).where(eq(m.teams.id, t.id));
    const [ann, ben] = teams as [Team, Team, Team];
    // Ann always has the winner, so she wins the league.
    for (const r of old) for (const [i, t] of teams.entries()) await m.db.insert(m.lineups).values({ teamId: t.id, raceId: r.id, starters: [order[i * 5]!], garage: [] });
    await m.updateTeam(ben.id, { name: "Ben's best", catchphrase: "Again!", logo: { kind: "picture", upload: await sharp({ create: { width: 90, height: 90, channels: 3, background: "#0f0" } }).png().toBuffer() } });
    const l = (await m.getLeague(made.id))!;
    await m.settleLeague(l);
    expect(await m.whatsNext(l, "ben")).toEqual({ over: true, ready: season, after: null });

    phones.got = [];
    await m.db.delete(m.pushSubscriptions);
    for (const u of users) await m.subscribe(u, { endpoint: `https://fcm.googleapis.com/back/${u}`, keys: { p256dh: "x", auth: "y" } });
    const [id, again] = await Promise.all([m.bringBack(l), m.bringBack({ ...l })]);
    expect(again).toBe(id);
    expect(await m.bringBack(l)).toBe(id);
    expect(phones.got.map((g) => `${g.endpoint.split("/").at(-1)}: ${g.title}`).sort()).toEqual(["ben: season_draft league is back", "cat: season_draft league is back"]);
    await m.db.delete(m.pushSubscriptions);

    const next = (await m.getLeague(id))!;
    const upcoming = m.focusRace(await m.getPointsRaces(1, season))!;
    expect(next).toMatchObject({ season, startWeek: upcoming.week, previousId: l.id, commissionerId: "ann", format: "season_draft", chops: [], maxTeams: l.maxTeams });
    expect(next.inviteCode).not.toBe(l.inviteCode);
    expect(next.settings).toEqual({ ...l.settings, playoffs: m.DEFAULT_SETTINGS.season_draft.playoffs });
    const back = await m.getTeams(id);
    expect(back.map((t) => [t.userId, t.name, t.catchphrase])).toEqual([["ann", "ann racing", null], ["ben", "Ben's best", "Again!"], ["cat", "cat racing", null]]);
    expect((await m.getCurrentDraft(next))!).toMatchObject({ status: "scheduled", raceId: null, rounds: 5 });
    expect((await news(id))[0]).toContain(`back for ${season}`);
    expect(await m.whatsNext(l, "ben")).toEqual({ over: true, ready: null, after: { id, season, mine: true } });
    expect(await m.continuedLeagues("ben")).toEqual(new Set([l.id]));

    // Someone who joins later can see who won before, logos included. Strangers can't.
    await m.db.update(m.leagues).set({ maxTeams: 4 }).where(eq(m.leagues.id, id));
    await m.db.insert(m.user).values(["gus", "hal"].map((u) => ({ id: u, name: u, email: `${u}@example.com` })));
    await m.joinLeague("gus", next.inviteCode, "gus racing");
    expect(await m.whatsNext(l, "hal")).toMatchObject({ after: { mine: false } });
    expect((await m.getLogo(ben.id, "gus"))?.image.length).toBeGreaterThan(0);
    expect(await m.getLogo(ben.id, "hal")).toBeNull();
    const newBen = back.find((t) => t.userId === "ben")!;
    expect(await m.getLogo(newBen.id, "cat")).not.toBeNull();

    const room = await m.getTrophies(id);
    expect(room.seasons.map((s) => [s.season.season, s.season.over, s.season.champions])).toEqual([[season, false, []], [season - 1, true, [ann.id]]]);
    expect(room.records.find((r) => r.key === "titles")).toMatchObject({ value: 1, teamIds: [back[0]!.id] });
    expect(room.records.find((r) => r.key === "high")).toMatchObject({ teamIds: [ann.id], race: { leagueId: l.id, season: season - 1, week: 1 } });
    expect(room.records.find((r) => r.key === "streak")).toMatchObject({ value: 3, teamIds: [ann.id] });
    expect(room.teamOf("ben").id).toBe(newBen.id);
    const met = m.rivalries(room.seasons.map((s) => s.season)).filter((r) => r.userIds.includes("cat"));
    expect(met.reduce((n, r) => n + r.won + r.lost + r.tied, 0)).toBeGreaterThan(0);
    // The old league only knows about its own time.
    expect((await m.getTrophies(l.id)).seasons).toHaveLength(1);

    // Deleting the old season leaves the new one standing.
    await m.db.delete(m.leagues).where(eq(m.leagues.id, l.id));
    expect((await m.getLeague(id))!.previousId).toBeNull();
    // Nothing published yet.
    await m.db.update(m.races).set({ season: season + 5 }).where(eq(m.races.season, season - 1));
    await m.db.update(m.leagues).set({ season: season + 5, startWeek: 1 }).where(eq(m.leagues.id, id));
    const waiting = (await m.getLeague(id))!;
    expect(await m.whatsNext(waiting, "ann")).toEqual({ over: true, ready: null, after: null });
    await expect(m.bringBack(waiting)).rejects.toThrow(/hasn't published/);
    await m.db.delete(m.races).where(eq(m.races.season, season + 5));
  }, 20_000);

  it("redraws team logos as small pictures that only the league can open", async () => {
    const { teams } = await league("weekly_starts");
    const [ann] = teams as [Team];
    const { default: sharp } = await import("sharp");
    const wide = await sharp({ create: { width: 900, height: 300, channels: 3, background: "#f00" } }).png().toBuffer();
    await m.updateTeam(ann.id, { name: "New Name", catchphrase: "Boogity", logo: { kind: "picture", upload: wide } });
    const logo = (await m.getLogo(ann.id, "ben"))!;
    expect(await sharp(logo.image).metadata()).toMatchObject({ format: "webp", width: 256, height: 256 });
    expect(await m.getLogo(ann.id, "dan")).toBeNull();
    const row = async () => (await m.db.query.teams.findFirst({ where: eq(m.teams.id, ann.id) }))!;
    expect(await row()).toMatchObject({ name: "New Name", catchphrase: "Boogity", logo: logo.version });
    // Editing the name alone keeps the picture; picking an icon removes it.
    await m.updateTeam(ann.id, { name: "Newer", catchphrase: null });
    expect((await row()).logo).toBe(logo.version);
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><script>alert(1)</script></svg>');
    await expect(m.updateTeam(ann.id, { name: "x", catchphrase: null, logo: { kind: "picture", upload: svg } })).rejects.toThrow(/couldn't read/);
    await expect(m.updateTeam(ann.id, { name: "x", catchphrase: null, logo: { kind: "picture", upload: Buffer.from("nope") } })).rejects.toThrow(/couldn't read/);
    await m.updateTeam(ann.id, { name: "Newer", catchphrase: null, logo: { kind: "icon", icon: "flame", color: 2 } });
    expect((await row()).logo).toBe("icon:flame:2");
    expect(await m.getLogo(ann.id, "ann")).toBeNull();
  });
});
