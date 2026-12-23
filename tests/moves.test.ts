import { afterEach, describe, expect, it } from "vitest";
import { bidRules, DEFAULT_SETTINGS, settingsSchema, tradeRules, type LeagueSettings } from "@/lib/game/settings";
import { tradeProblem, tradingClosed } from "@/lib/game/trades";
import { bidTimes, openBids, waiverClock, type PlacedBid } from "@/lib/game/waivers";
import { isSealed, openBid, sealBid } from "@/lib/seal";
import { isPushService } from "@/lib/services/push";
import { reminderDue } from "@/lib/services/reminders";

const HOUR = 3600_000;
const WED = 3;
const race = (iso: string, qualifying?: string) => ({ scheduledAt: new Date(iso), qualifyingAt: qualifying ? new Date(qualifying) : null });
const iso = (list: (Date | null)[]) => list.map((d) => d?.toISOString() ?? null);

describe("when bids are opened", () => {
  // Sundays at 3:30 PM Eastern, the clocks going forward on March 8.
  const sundays = [race("2026-03-01T20:30:00Z"), race("2026-03-08T19:30:00Z"), race("2026-03-15T19:30:00Z")];

  it("is noon Eastern on the league's day, whatever the clocks are doing", () => {
    expect(iso(bidTimes(sundays, WED, false))).toEqual(["2026-03-04T17:00:00.000Z", "2026-03-11T16:00:00.000Z", "2026-03-18T16:00:00.000Z"]);
  });
  it("moves up when the next race is close, and is skipped when there's no time at all", () => {
    // Sunday, then Thursday morning, then Saturday morning. Wednesday noon is too late for Thursday, and nothing fits before Saturday.
    const busy = [race("2026-05-24T22:00:00Z"), race("2026-05-28T15:00:00Z"), race("2026-05-30T14:00:00Z")];
    expect(iso(bidTimes(busy, WED, false))).toEqual(["2026-05-26T16:00:00.000Z", null, "2026-06-03T16:00:00.000Z"]);
  });
  it("leaves a day before qualifying in leagues that lock there", () => {
    const early = [race("2026-05-24T22:00:00Z"), race("2026-05-31T19:00:00Z", "2026-05-28T15:00:00Z")];
    expect(iso(bidTimes(early, WED, false))[0]).toBe("2026-05-27T16:00:00.000Z");
    expect(iso(bidTimes(early, WED, true))[0]).toBe("2026-05-26T16:00:00.000Z");
  });
  it("holds free agents from each race until then", () => {
    const at = (t: string) => waiverClock(sundays, WED, false, new Date(t));
    expect(at("2026-02-20T12:00:00Z")).toEqual({ state: "open", until: sundays[0]!.scheduledAt });
    expect(at("2026-03-01T20:30:00Z")).toEqual({ state: "bids", opensAt: new Date("2026-03-04T17:00:00Z") });
    expect(at("2026-03-04T16:59:59Z").state).toBe("bids");
    expect(at("2026-03-04T17:00:00Z")).toEqual({ state: "open", until: sundays[1]!.scheduledAt });
    // The last race of the season still gets its bids opened.
    expect(at("2026-04-01T12:00:00Z")).toEqual({ state: "open", until: null });
  });
  it("carries bids over a race that comes too soon", () => {
    const busy = [race("2026-05-28T23:00:00Z"), race("2026-05-30T19:00:00Z")];
    expect(waiverClock(busy, WED, false, new Date("2026-05-29T12:00:00Z"))).toEqual({ state: "bids", opensAt: new Date("2026-06-03T16:00:00Z") });
  });
});

describe("opening bids", () => {
  const open = (bids: [team: string, driver: number, amount: number, drop?: number][], over: Partial<Parameters<typeof openBids>[0]> = {}) => {
    const placed: PlacedBid[] = bids.map(([teamId, driverId, amount, drop], i) => ({ id: String(i), teamId, driverId, amount, dropId: drop ?? null }));
    const r = openBids({ bids: placed, owners: new Map([[1, "a"], [2, "a"], [3, "b"], [4, "b"], [5, "c"], [6, "c"]]), budgets: new Map([["a", 100], ["b", 100], ["c", 100]]), rosterSize: 2, tieOrder: ["c", "b", "a"], ...over });
    return { outcomes: placed.map((b) => r.outcomes.get(b.id)), wins: r.wins.map((w) => [w.teamId, w.driverId, w.dropId]) };
  };

  it("goes to the highest bid, then to whoever is lower in the standings", () => {
    expect(open([["a", 10, 20, 1], ["b", 10, 21, 3], ["c", 10, 5, 5]])).toEqual({ outcomes: ["outbid", "won", "outbid"], wins: [["b", 10, 3]] });
    expect(open([["a", 10, 20, 1], ["c", 10, 20, 5]]).wins).toEqual([["c", 10, 5]]);
    expect(open([["a", 10, 0, 1]]).wins).toEqual([["a", 10, 1]]);
  });
  it("lets one drop cover several bids without giving two drivers for it", () => {
    expect(open([["a", 10, 20, 1], ["a", 11, 15, 1]])).toEqual({ outcomes: ["won", "full"], wins: [["a", 10, 1]] });
    // Outbid on the first choice, so the second one gets the spot.
    expect(open([["a", 10, 20, 1], ["a", 11, 15, 1], ["b", 10, 30, 3]])).toEqual({ outcomes: ["outbid", "won", "won"], wins: [["b", 10, 3], ["a", 11, 1]] });
  });
  it("never spends more than a team has", () => {
    const budgets = new Map([["a", 25], ["b", 100]]);
    expect(open([["a", 10, 20, 1], ["a", 11, 15, 2], ["b", 11, 3, 3]], { budgets })).toEqual({ outcomes: ["won", "budget", "won"], wins: [["a", 10, 1], ["b", 11, 3]] });
  });
  it("skips drivers someone already has, teams with no room and teams that are out", () => {
    expect(open([["a", 3, 20, 1], ["a", 10, 5], ["b", 10, 1, 99]]).outcomes).toEqual(["gone", "full", "full"]);
    expect(open([["c", 10, 50, 5], ["a", 10, 1, 1]], { tieOrder: ["b", "a"] })).toEqual({ outcomes: ["out", "won"], wins: [["a", 10, 1]] });
  });
  it("can't hand a dropped driver to a bid placed on them before they were free", () => {
    // B wants driver 1, whom A drops for driver 10. B's bid was refused when placed, but may exist if A picked 1 up since.
    expect(open([["a", 10, 20, 1], ["b", 1, 5, 3]]).outcomes).toEqual(["won", "won"]);
    expect(open([["b", 1, 25, 3], ["a", 10, 20, 1]]).outcomes).toEqual(["gone", "won"]);
  });
});

describe("trades", () => {
  const a = { teamId: "a", name: "A Racing", roster: [1, 2, 3], gives: [1] };
  const b = { teamId: "b", name: "B Racing", roster: [4, 5, 6], gives: [4] };
  const nameOf = (id: number) => `D${id}`;
  it("need both teams to give someone they have, and end within the roster limit", () => {
    expect(tradeProblem(a, b, 3, nameOf)).toBeNull();
    expect(tradeProblem(a, { ...b, gives: [] }, 3, nameOf)).toMatch(/at least one/);
    expect(tradeProblem({ ...a, gives: [4] }, b, 3, nameOf)).toBe("D4 isn't on A Racing anymore.");
    expect(tradeProblem({ ...a, gives: [1, 1] }, b, 3, nameOf)).toMatch(/only be in a trade once/);
    expect(tradeProblem(a, { ...b, gives: [4, 5] }, 3, nameOf)).toBe("A Racing would have 4 drivers, and teams can have 3.");
    expect(tradeProblem(a, { ...b, gives: [4, 5] }, 4, nameOf)).toBeNull();
    expect(tradeProblem(a, a, 3, nameOf)).toMatch(/another team/);
  });
  it("stop at the playoffs only if the league says so", () => {
    const races = [{ scheduledAt: new Date(0), isPlayoff: false }, { scheduledAt: new Date(1000), isPlayoff: true }];
    const rules = (deadline: "none" | "playoffs") => ({ enabled: true, review: "none" as const, deadline });
    expect(tradingClosed(rules("playoffs"), races, new Date(999))).toBe(false);
    expect(tradingClosed(rules("playoffs"), races, new Date(1000))).toBe(true);
    expect(tradingClosed(rules("none"), races, new Date(1000))).toBe(false);
  });
});

describe("older leagues", () => {
  it("can trade with the commissioner's approval, and pick up free agents the way they always have", () => {
    const stored: Partial<LeagueSettings> = { ...DEFAULT_SETTINGS.season_draft };
    delete stored.waivers;
    delete stored.trades;
    const old = stored as LeagueSettings;
    expect(bidRules("season_draft", old)).toBeNull();
    expect(tradeRules("season_draft", old)).toEqual({ enabled: true, review: "commissioner", deadline: "none" });
    expect(tradeRules("weekly_starts", old)).toBeNull();
    expect(settingsSchema.parse(stored)).toEqual(DEFAULT_SETTINGS.season_draft);
  });
});

describe("sealed bids", () => {
  const before = process.env.BETTER_AUTH_SECRET;
  afterEach(() => { process.env.BETTER_AUTH_SECRET = before ?? ""; });
  it("look the same whatever they say, and need the secret to read", () => {
    process.env.BETTER_AUTH_SECRET = "one";
    const small = sealBid({ driverId: 1, dropId: null, amount: 0 }), big = sealBid({ driverId: 123_456, dropId: 654_321, amount: 10_000 });
    expect(isSealed(small) && isSealed(big)).toBe(true);
    expect((small as unknown as string).length).toBe((big as unknown as string).length);
    expect(openBid(big)).toEqual({ driverId: 123_456, dropId: 654_321, amount: 10_000 });
    process.env.BETTER_AUTH_SECRET = "two";
    expect(openBid(big)).toBeNull();
  });
});

describe("reminders", () => {
  it("go out a day before the lock and again in the last three hours", () => {
    expect([30, 24, 4, 3, 0.2, 0, -1].map((h) => reminderDue(h * HOUR))).toEqual([null, "day", "day", "last", "last", null, null]);
  });
  it("are only sent to the services browsers use", () => {
    for (const ok of ["https://fcm.googleapis.com/fcm/send/x", "https://web.push.apple.com/x", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-by3p.notify.windows.com/w/?token=x"]) expect(isPushService(ok)).toBe(true);
    for (const bad of ["http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.com/x", "https://evil.com/fcm.googleapis.com", "https://169.254.169.254/latest", "https://fcm.googleapis.com:8443/x", "https://user@fcm.googleapis.com/x", "https://evilpush.apple.com/x", "nonsense"]) expect(isPushService(bad)).toBe(false);
  });
});
