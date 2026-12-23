import { createServer, type Server } from "node:http";

/**
 * A stand-in for cf.nascar.com that serves the same JSON shapes for an invented season, so the whole app can be
 * run in the off-season and tested without a live race. Every result here is made up.
 */

type Car = { id: number; name: string; car: string; team: string; make: string; skill: number };

const car = (id: number, name: string, num: string, team: string, make: string, skill: number): Car => ({ id, name, car: num, team, make, skill });
const FIELD: Car[] = [
  car(4030, "Kyle Larson", "5", "Hendrick Motorsports", "Chv", 95), car(1361, "Denny Hamlin", "11", "Joe Gibbs Racing", "Tyt", 94),
  car(4023, "Ryan Blaney", "12", "Team Penske", "Frd", 93), car(4184, "William Byron", "24", "Hendrick Motorsports", "Chv", 92),
  car(4153, "Christopher Bell", "20", "Joe Gibbs Racing", "Tyt", 91), car(4065, "Tyler Reddick", "45", "23XI Racing", "Tyt", 90),
  car(4062, "Chase Elliott", "9", "Hendrick Motorsports", "Chv", 90), car(3859, "Joey Logano", "22", "Team Penske", "Frd", 88),
  car(4228, "Chase Briscoe #", "19", "Joe Gibbs Racing", "Tyt", 87), car(4025, "Bubba Wallace", "23", "23XI Racing", "Tyt", 85),
  car(4001, "Ross Chastain", "1", "Trackhouse Racing", "Chv", 84), car(4368, "Ty Gibbs", "54", "Joe Gibbs Racing", "Tyt", 84),
  car(3989, "Chris Buescher", "17", "RFK Racing", "Frd", 83), car(4045, "Alex Bowman", "48", "Hendrick Motorsports", "Chv", 82),
  car(1816, "Brad Keselowski", "6", "RFK Racing", "Frd", 81), car(4180, "Austin Cindric", "2", "Team Penske", "Frd", 79),
  car(4326, "Carson Hocevar", "77", "Spire Motorsports", "Chv", 78), car(454, "Kyle Busch", "8", "Richard Childress Racing", "Chv", 77),
  car(4469, "Shane van Gisbergen", "97", "Trackhouse Racing", "Chv", 76), car(4070, "Ryan Preece", "60", "RFK Racing", "Frd", 75),
  car(4123, "Josh Berry", "21", "Wood Brothers Racing", "Frd", 74), car(4059, "Erik Jones", "43", "Legacy Motor Club", "Tyt", 73),
  car(3832, "Michael McDowell", "71", "Spire Motorsports", "Chv", 72), car(3774, "AJ Allmendinger", "16", "Kaulig Racing", "Chv", 71),
  car(4113, "Daniel Suárez", "7", "Spire Motorsports", "Chv", 70), car(4272, "Zane Smith", "38", "Front Row Motorsports", "Frd", 69),
  car(3888, "Ricky Stenhouse Jr.", "47", "Hyak Motorsports", "Chv", 68), car(3873, "Austin Dillon", "3", "Richard Childress Racing", "Chv", 68),
  car(4092, "John Hunter Nemechek", "42", "Legacy Motor Club", "Tyt", 67), car(4224, "Noah Gragson", "4", "Front Row Motorsports", "Frd", 65),
  car(4231, "Todd Gilliland", "34", "Front Row Motorsports", "Frd", 64), car(4104, "Cole Custer", "41", "Haas Factory Team", "Frd", 62),
  car(4269, "Riley Herbst #", "35", "23XI Racing", "Tyt", 60), car(4013, "Ty Dillon", "10", "Kaulig Racing", "Chv", 58),
  car(4125, "Cody Ware", "51", "Rick Ware Racing", "Chv", 52), car(4387, "Corey Heim(i)", "67", "23XI Racing", "Tyt", 70),
];

const TRACKS: [string, string, number, [number, number, number]][] = [
  ["Daytona 500", "Daytona International Speedway", 200, [65, 65, 70]], ["Atlanta 400", "EchoPark Speedway", 260, [60, 100, 100]],
  ["Austin Grand Prix", "Circuit of The Americas", 95, [20, 25, 50]], ["Phoenix 312", "Phoenix Raceway", 312, [60, 125, 127]],
  ["Las Vegas 400", "Las Vegas Motor Speedway", 267, [80, 85, 102]], ["Darlington 400", "Darlington Raceway", 293, [90, 95, 108]],
  ["Martinsville 400", "Martinsville Speedway", 400, [80, 100, 220]], ["Bristol 500", "Bristol Motor Speedway", 500, [125, 125, 250]],
  ["Kansas 400", "Kansas Speedway", 267, [80, 85, 102]], ["Talladega 500", "Talladega Superspeedway", 188, [60, 60, 68]],
  ["Texas 400", "Texas Motor Speedway", 267, [80, 85, 102]], ["Watkins Glen 90", "Watkins Glen International", 90, [20, 20, 50]],
  ["Charlotte 600", "Charlotte Motor Speedway", 400, [100, 100, 100]], ["Nashville 400", "Nashville Superspeedway", 300, [90, 95, 115]],
  ["Michigan 400", "Michigan International Speedway", 200, [45, 75, 80]], ["Pocono 400", "Pocono Raceway", 160, [30, 65, 65]],
];

/** Small seeded generator so the same race always unfolds the same way. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type SimOptions = {
  season: number;
  /** Races already in the books when the simulator starts. */
  completed: number;
  /** Seconds until the next green flag. */
  startsIn: number;
  /** Real milliseconds per simulated lap. */
  lapMs: number;
  totalRaces?: number;
};

const iso = (d: Date) => d.toISOString().slice(0, 19);

export function createSim(opts: SimOptions) {
  const total = opts.totalRaces ?? 36;
  const firstId = 90_000 + (opts.season % 100) * 100;
  const base = Date.now() + opts.startsIn * 1000;
  /** Tests set this to hold the race on one lap. */
  let heldLap: number | null = null;
  let offline = false;

  const races = Array.from({ length: total }, (_, i) => {
    const [name, track, laps, stages] = TRACKS[i % TRACKS.length]!;
    const four = laps === 400 && track.startsWith("Charlotte");
    return { id: firstId + i, index: i, name: i < TRACKS.length ? name : `${name} II`, track, laps, stages: four ? [...stages, 100] : [...stages], at: new Date(base + (i - opts.completed) * 7 * 86_400_000) };
  });
  type SimRace = (typeof races)[number];

  const leaderLap = (r: SimRace) => {
    if (r.index < opts.completed) return r.laps;
    if (r.index > opts.completed) return -1;
    if (heldLap != null) return heldLap;
    return Math.max(-1, Math.min(r.laps, Math.floor((Date.now() - r.at.getTime()) / opts.lapMs)));
  };

  const cache = new Map<number, ReturnType<typeof runRace>>();
  /** Running order after every lap. */
  function runRace(r: SimRace) {
    const random = rng(r.id * 7919);
    const pace = new Map(FIELD.map((c) => [c.id, c.skill * 0.55 + random() * 60]));
    const out = new Map<number, { lap: number; why: string }>();
    for (const c of FIELD) if (random() < 0.12) out.set(c.id, { lap: Math.floor(random() * r.laps * 0.9) + 5, why: ["Accident", "Engine", "Transmission"][Math.floor(random() * 3)]! });
    const drift = new Map(FIELD.map((c) => [c.id, 0]));
    const grid = [...FIELD].sort((a, b) => pace.get(b.id)! + random() * 20 - (pace.get(a.id)! + random() * 20)).map((c) => c.id);
    const orders: number[][] = [grid];
    for (let lap = 1; lap <= r.laps; lap++) {
      const weight = Math.min(1, lap / 25);
      const score = (id: number) => {
        const o = out.get(id);
        if (o && lap >= o.lap) return -1000 + o.lap;
        return pace.get(id)! * weight + (36 - grid.indexOf(id)) * (1 - weight) + drift.get(id)!;
      };
      if (lap % 4 === 0) for (const id of drift.keys()) drift.set(id, Math.max(-14, Math.min(14, drift.get(id)! + (random() - 0.5) * 9)));
      orders.push([...grid].sort((a, b) => score(b) - score(a)));
    }
    const best = new Map(FIELD.map((c) => [c.id, 30.5 - pace.get(c.id)! / 100 + random() * 0.6]));
    return { orders, out, best, grid };
  }
  const run = (r: SimRace) => {
    if (!cache.has(r.id)) cache.set(r.id, runRace(r));
    return cache.get(r.id)!;
  };
  const byId = new Map(FIELD.map((c) => [c.id, c]));
  const lapsLed = (r: SimRace, id: number, upTo: number) => {
    const spans: { start_lap: number; end_lap: number }[] = [];
    const { orders } = run(r);
    for (let lap = 1; lap <= upTo; lap++) {
      if (orders[lap]![0] !== id) continue;
      const last = spans.at(-1);
      if (last && last.end_lap === lap - 1) last.end_lap = lap;
      else spans.push({ start_lap: lap, end_lap: lap });
    }
    return spans;
  };
  const countLed = (spans: { start_lap: number; end_lap: number }[]) => spans.reduce((n, s) => n + s.end_lap - s.start_lap + 1, 0);
  const stagesDone = (r: SimRace, lap: number) => {
    let end = 0;
    return r.stages.slice(0, -1).flatMap((len, i) => ((end += len), lap >= end ? [{ stage: i + 1, order: run(r).orders[end]! }] : []));
  };

  function schedule() {
    const rows = races.map((r) => ({
      race_id: r.id, series_id: 1, race_season: opts.season, race_name: r.name, race_type_id: 1, track_id: r.index + 1, track_name: r.track,
      date_scheduled: iso(r.at), race_date: iso(r.at), scheduled_distance: r.laps * 1.5, scheduled_laps: r.laps,
      stage_1_laps: r.stages[0], stage_2_laps: r.stages[1], stage_3_laps: r.stages[2],
      winner_driver_id: leaderLap(r) >= r.laps ? run(r).orders[r.laps]![0] : null, playoff_round: r.index >= total - 10 ? 1 : 0,
      television_broadcaster: ["FOX", "FS1", "PRIME", "TNT", "USA", "NBC"][r.index % 6],
      schedule: [
        { event_name: "Qualifying", run_type: 2, start_time_utc: iso(new Date(r.at.getTime() - 20 * 3600_000)), notes: "" },
        { event_name: "Race", run_type: 3, start_time_utc: iso(r.at), notes: "" },
      ],
    }));
    const exhibition = { ...rows[0]!, race_id: firstId + 99, race_name: "Preseason Clash", race_type_id: 2, schedule: [], race_date: iso(new Date(races[0]!.at.getTime() - 14 * 86_400_000)), winner_driver_id: 1361 };
    return { series_1: [exhibition, ...rows], series_2: [], series_3: [] };
  }

  function weekend(r: SimRace) {
    const lap = leaderLap(r);
    const done = lap >= r.laps;
    const nearby = r.index <= opts.completed + 1;
    const { orders, out, grid } = run(r);
    const order = done ? orders[r.laps]! : grid;
    return {
      weekend_race: [{
        race_id: r.id, series_id: 1, race_season: opts.season, race_name: r.name, pole_winner_driver_id: grid[0], total_race_time: done ? "3:12:45" : "",
        stage_1_laps: r.stages[0], stage_2_laps: r.stages[1], stage_3_laps: r.stages[2], stage_4_laps: r.stages[3] ?? 0,
        stage_results: [],
        results: !nearby ? [] : order.map((id, i) => {
          const c = byId.get(id)!;
          const o = out.get(id);
          return {
            driver_id: id, driver_fullname: c.name, car_number: c.car, team_name: c.team, car_make: c.make, starting_position: grid.indexOf(id) + 1,
            finishing_position: done ? i + 1 : 0, laps_completed: done ? (o?.lap ?? r.laps) : 0, laps_led: done ? countLed(lapsLed(r, id, r.laps)) : 0,
            points_earned: 0, finishing_status: done ? (o?.why ?? "Running") : "", disqualified: false,
          };
        }).flatMap((row, i) => i ? [row] : [
          // The real feed also lists a driver's other car when that one failed to qualify.
          { ...row, car_number: "96", starting_position: 0, finishing_position: 0, laps_completed: 0, laps_led: 0, finishing_status: "" }, row,
        ]),
      }],
      weekend_runs: [],
    };
  }

  const stagePoints = (r: SimRace) =>
    stagesDone(r, leaderLap(r)).map((s) => ({
      race_id: r.id, run_id: 1, stage_number: s.stage,
      results: s.order.map((id, i) => ({ position: i + 1, vehicle_number: byId.get(id)!.car, driver_id: id, full_name: byId.get(id)!.name, stage_points: Math.max(0, 10 - i) })),
    }));

  function live(r: SimRace) {
    const raw = leaderLap(r);
    const lap = Math.max(0, raw);
    const { orders, out, grid, best } = run(r);
    let end = 0;
    let stage = r.stages.length;
    for (const [i, len] of r.stages.entries()) if (lap < (end += len)) { stage = i + 1; break; }
    const caution = lap > 0 && lap < r.laps && stagesDone(r, lap).some((s) => lap - r.stages.slice(0, s.stage).reduce((a, b) => a + b, 0) < 6);
    return {
      race_id: r.id, series_id: 1, run_id: 1, run_type: 3, run_name: r.name, track_name: r.track, lap_number: lap, laps_in_race: r.laps, laps_to_go: r.laps - lap,
      flag_state: raw < 0 ? 8 : lap >= r.laps ? 4 : caution ? 2 : 1,
      stage: { stage_num: stage, finish_at_lap: end, laps_in_stage: r.stages[stage - 1] },
      vehicles: orders[lap]!.map((id, i) => {
        const c = byId.get(id)!;
        return {
          vehicle_number: c.car, vehicle_manufacturer: c.make, running_position: i + 1, starting_position: grid.indexOf(id) + 1,
          laps_completed: Math.min(lap, out.get(id)?.lap ?? lap), best_lap_time: lap ? best.get(id) : 0, laps_led: lapsLed(r, id, lap), status: 1,
          driver: { driver_id: id, full_name: c.name },
        };
      }),
    };
  }

  function respond(path: string): unknown {
    const current = races[opts.completed];
    if (path === `/cacher/${opts.season}/race_list_basic.json`) return schedule();
    if (path === "/live/feeds/live-feed.json") return current ? live(current) : undefined;
    if (path === "/cacher/drivers.json") return { status: 200, response: [] };
    const m = path.match(/^\/cacher\/(?:live\/series_1|\d+\/1)\/(\d+)\/([a-z-]+)\.json$/);
    const race = m && races.find((r) => r.id === Number(m[1]));
    if (!race) return undefined;
    if (m[2] === "weekend-feed") return weekend(race);
    if (m[2] === "live-stage-points") return stagePoints(race);
    if (m[2] === "live-feed") return leaderLap(race) >= race.laps ? live(race) : undefined;
    return undefined;
  }

  /** Made-up headlines in the shape of the news feeds. The links look right but lead nowhere. */
  function news(file: string) {
    const hosts = ["sports.yahoo.com", "www.espn.com", "frontstretch.com", "www.motorsport.com"];
    const offset = ["yahoo", "espn", "frontstretch", "motorsport"].findIndex((id) => file.startsWith(id));
    const host = hosts[offset]!;
    const lines = ["%s looks for speed at the next stop", "What %s said after a long night", "Why %s's crew chief likes the new package"];
    const items = FIELD.filter((_, i) => i % 4 === offset).flatMap((c, i) => lines.map((line, j) => {
      const at = new Date(Date.now() - (i * 5 + j * 30) * 3_600_000);
      return `<item><title><![CDATA[${line.replace("%s", c.name.replace(/ #|\(i\)/, ""))}]]></title><link>https://${host}/simulated/${c.id}-${j}</link><description>Simulated story.</description><pubDate>${at.toUTCString()}</pubDate></item>`;
    }));
    return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Simulated</title>${items.join("")}</channel></rss>`;
  }

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://sim");
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === "/sim") {
      const lap = url.searchParams.get("lap");
      if (lap != null) heldLap = lap === "auto" ? null : Number(lap);
      if (url.searchParams.has("offline")) offline = url.searchParams.get("offline") === "true";
      const r = races[opts.completed]!;
      return send(200, { race: r.name, raceId: r.id, laps: r.laps, stages: r.stages, startsAt: r.at, lap: leaderLap(r), offline });
    }
    if (offline) return send(503, { error: "simulated outage" });
    if (url.pathname.startsWith("/news/")) {
      res.writeHead(200, { "content-type": "application/rss+xml" });
      return res.end(news(url.pathname.slice(6)));
    }
    const body = respond(url.pathname);
    return body === undefined ? send(404, { error: "not found" }) : send(200, body);
  });

  return {
    server,
    races,
    holdLap: (lap: number | null) => void (heldLap = lap),
    setOffline: (v: boolean) => void (offline = v),
    listen: (port: number) => new Promise<number>((ok) => server.listen(port, () => ok((server.address() as { port: number }).port))),
    close: () => new Promise<void>((ok) => server.close(() => ok())),
  };
}
