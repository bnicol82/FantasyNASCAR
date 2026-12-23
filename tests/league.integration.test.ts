import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSim } from "../scripts/sim/feed";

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
    const [dbm, sync, leagues, drafts, lineups, scores, races, settings, scoring, starts, driver, news, odds, live, matchups, fullTime, teams, window] = await Promise.all([
      import("@/lib/db"), import("@/lib/nascar/sync"), import("@/lib/services/leagues"), import("@/lib/services/drafts"),
      import("@/lib/services/lineups"), import("@/lib/services/scores"), import("@/lib/services/races"), import("@/lib/game/settings"), import("@/lib/game/scoring"),
      import("@/lib/services/starts"), import("@/lib/services/drivers"), import("@/lib/services/news"), import("@/lib/services/odds"),
      import("@/lib/services/live"), import("@/lib/services/matchups"), import("@/lib/services/full-time"), import("@/lib/services/teams"), import("@/lib/game/race-window"),
    ]);
    return { ...dbm, ...sync, ...leagues, ...drafts, ...lineups, ...scores, ...races, ...settings, ...scoring, ...starts, ...driver, ...news, ...odds, ...live, ...matchups, ...fullTime, ...teams, ...window };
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
    await expect(m.addDrop(locking, team("cat"), spare, null)).rejects.toThrow(/closed from the start of qualifying/);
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
