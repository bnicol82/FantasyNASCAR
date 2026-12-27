import { beforeEach, describe, expect, it, vi } from "vitest";
import { clockRanOut } from "@/lib/game/draft";

/** Everything the two routes reach for, so a test can see which of them write. */
const spy = vi.hoisted(() => ({
  tickDraft: vi.fn(async (_league: unknown, draft: unknown) => ({ ...(draft as object), ticked: true })),
  getDraftState: vi.fn(async (_league: unknown, draft: unknown) => draft),
  refreshLive: vi.fn(async () => null),
  settleLeague: vi.fn(async () => {}),
  getRaceView: vi.fn(async (_league: unknown, race: unknown) => race),
}));
const DRAFT_ID = "11111111-2222-3333-4444-555555555555";
const league = { id: "L1", seriesId: 1, season: 2027 };
const race = { id: 7, status: "running" };

vi.mock("@/lib/auth", () => ({ getUser: async () => ({ id: "u1" }) }));
vi.mock("@/lib/services/leagues", () => ({ requireMember: async () => ({ league, team: { id: "T1" } }) }));
vi.mock("@/lib/db", () => ({ db: { query: { drafts: { findFirst: async () => ({ id: DRAFT_ID, status: "live" }) } } } }));
vi.mock("@/lib/services/drafts", () => ({ tickDraft: spy.tickDraft, getDraftState: spy.getDraftState }));
vi.mock("@/lib/nascar/sync", () => ({ refreshLive: spy.refreshLive }));
vi.mock("@/lib/services/lineups", () => ({ settleLeague: spy.settleLeague }));
vi.mock("@/lib/services/live", () => ({ getRaceView: spy.getRaceView }));
vi.mock("@/lib/services/races", () => ({ getPointsRaces: async () => [race] }));

const params = { params: Promise.resolve({ id: "L1" }) };
type Handler = (request: Request, ctx: typeof params) => Promise<Response>;
const call = (route: { GET: Handler; POST: Handler }, method: "GET" | "POST", url: string) => route[method](new Request(url, { method }), params);

beforeEach(() => vi.clearAllMocks());

describe("draft route", async () => {
  const route = await import("@/app/api/leagues/[id]/draft/route");
  const url = `https://x.test/api/leagues/L1/draft?draft=${DRAFT_ID}`;

  it("only reads on GET, so an expired clock waits", async () => {
    const res = await call(route, "GET", url);
    expect(res.status).toBe(200);
    expect(await res.json()).not.toHaveProperty("ticked");
    expect(spy.tickDraft).not.toHaveBeenCalled();
  });

  it("plays out the clock on POST", async () => {
    expect(await (await call(route, "POST", url)).json()).toHaveProperty("ticked", true);
    expect(spy.tickDraft).toHaveBeenCalledOnce();
  });

  it("still refuses a draft id that isn't one", async () => {
    expect((await call(route, "GET", "https://x.test/api/leagues/L1/draft?draft=nope")).status).toBe(404);
    expect((await call(route, "POST", "https://x.test/api/leagues/L1/draft?draft=nope")).status).toBe(404);
    expect(spy.tickDraft).not.toHaveBeenCalled();
  });
});

describe("live route", async () => {
  const route = await import("@/app/api/leagues/[id]/live/route");
  const url = "https://x.test/api/leagues/L1/live?race=7";

  it("only reads on GET", async () => {
    expect((await call(route, "GET", url)).status).toBe(200);
    expect(spy.refreshLive).not.toHaveBeenCalled();
    expect(spy.settleLeague).not.toHaveBeenCalled();
    expect(spy.getRaceView).toHaveBeenCalledWith(league, race, "T1");
  });

  it("brings in new laps and settles the league on POST", async () => {
    expect((await call(route, "POST", url)).status).toBe(200);
    expect(spy.refreshLive).toHaveBeenCalledWith(7);
    expect(spy.settleLeague).toHaveBeenCalledWith(league);
  });

  it("refuses a race outside the league either way", async () => {
    expect((await call(route, "GET", "https://x.test/api/leagues/L1/live?race=99")).status).toBe(404);
    expect((await call(route, "POST", "https://x.test/api/leagues/L1/live?race=99")).status).toBe(404);
    expect(spy.refreshLive).not.toHaveBeenCalled();
  });
});

describe("when the draft room asks the server to play out the clock", () => {
  const at = "2027-02-14T19:30:00.000Z";
  const t = new Date(at).getTime();

  it("asks once a live pick's deadline has passed", () => {
    expect(clockRanOut({ status: "live", scheduledAt: null, deadline: at }, t - 1)).toBe(false);
    expect(clockRanOut({ status: "live", scheduledAt: null, deadline: at }, t)).toBe(true);
  });

  it("asks once a scheduled start has passed", () => {
    expect(clockRanOut({ status: "scheduled", scheduledAt: at, deadline: null }, t + 1)).toBe(true);
    expect(clockRanOut({ status: "scheduled", scheduledAt: null, deadline: null }, t + 1)).toBe(false);
  });

  it("never asks for a paused or finished draft", () => {
    expect(clockRanOut({ status: "paused", scheduledAt: at, deadline: null }, t + 1)).toBe(false);
    expect(clockRanOut({ status: "complete", scheduledAt: at, deadline: at }, t + 1)).toBe(false);
  });
});
