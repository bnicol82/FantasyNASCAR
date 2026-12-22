import { describe, expect, it } from "vitest";
import { cleanName, easternToUtc, lapsLedCount, parseSchedule, readLive } from "@/lib/nascar/parse";

const row = (over: object) => ({
  race_id: 1, series_id: 1, race_season: 2026, race_name: "Race", race_type_id: 1, track_name: "Track", race_date: "2026-02-15T14:30:00",
  date_scheduled: "", scheduled_distance: 500, scheduled_laps: 200, stage_1_laps: 65, stage_2_laps: 65, stage_3_laps: 70, stage_4_laps: 0,
  winner_driver_id: 0, playoff_round: 0, television_broadcaster: "FOX", schedule: [], ...over,
});

describe("schedule parsing", () => {
  it("knows when only the date has been announced", () => {
    const [r] = parseSchedule([row({ race_date: "2027-02-21T00:00:00" })]);
    expect(r).toMatchObject({ startTbd: true, scheduledAt: new Date("2027-02-21T05:00:00Z") });
    expect(parseSchedule([row({})])[0]!.startTbd).toBe(false);
  });

  it("adds the fourth stage the schedule leaves out of the Coca-Cola 600", () => {
    const coke = { scheduled_laps: 400, stage_1_laps: 100, stage_2_laps: 100, stage_3_laps: 100 };
    expect(parseSchedule([row(coke)])[0]!.stageLaps).toEqual([100, 100, 100, 100]);
    // A finished race that rain cut short has three stages, not four.
    expect(parseSchedule([row({ scheduled_laps: 200, stage_1_laps: 45, stage_2_laps: 45, stage_3_laps: 1, winner_driver_id: 9 })])[0]!.stageLaps).toEqual([45, 45, 1]);
  });

  it("reads Eastern dates in winter and summer", () => {
    expect(easternToUtc("2026-02-15T14:30:00")?.toISOString()).toBe("2026-02-15T19:30:00.000Z");
    expect(easternToUtc("2026-07-05T14:30:00")?.toISOString()).toBe("2026-07-05T18:30:00.000Z");
    expect(easternToUtc("")).toBeNull();
  });

  it("prefers the schedule's UTC race start", () => {
    const [r] = parseSchedule([row({ schedule: [
      { event_name: "Qualifying", run_type: 2, start_time_utc: "2026-02-14T15:00:00" },
      { event_name: "Race", run_type: 3, start_time_utc: "2026-02-15T19:41:00" },
    ] })]);
    expect(r!.scheduledAt.toISOString()).toBe("2026-02-15T19:41:00.000Z");
  });

  it("numbers points races only and drops empty stages", () => {
    const parsed = parseSchedule([
      row({ race_id: 3, race_date: "2026-02-22T15:00:00" }),
      row({ race_id: 1, race_type_id: 2, race_date: "2026-02-01T20:00:00", stage_1_laps: 0, stage_2_laps: 0, stage_3_laps: 0 }),
      row({ race_id: 2 }),
    ]);
    expect(parsed.map((r) => [r.id, r.week])).toEqual([[1, null], [2, 1], [3, 2]]);
    expect(parsed[0]!.stageLaps).toEqual([]);
    expect(parsed[1]!.stageLaps).toEqual([65, 65, 70]);
  });

  it("treats the last ten Cup races as the postseason when the feed doesn't say", () => {
    const rows = Array.from({ length: 36 }, (_, i) => row({ race_id: i + 1, race_date: new Date(Date.UTC(2026, 1, 15 + i * 7)).toISOString().slice(0, 19) }));
    expect(parseSchedule(rows).filter((r) => r.isPlayoff).map((r) => r.week)).toEqual([27, 28, 29, 30, 31, 32, 33, 34, 35, 36]);
  });
});

describe("live feed", () => {
  const live = (over: object) => ({ race_id: 7, series_id: 1, run_type: 3, lap_number: 10, laps_in_race: 200, flag_state: 1, stage: { stage_num: 1 }, vehicles: [], ...over });
  it("ignores other races and other sessions", () => {
    expect(readLive(live({}), 8)).toBeNull();
    expect(readLive(live({ run_type: 2, lap_number: 30 }), 7)).toMatchObject({ phase: "waiting", lap: 0, stage: null });
  });
  it("knows waiting, racing and checkered", () => {
    expect(readLive(live({ lap_number: 0, flag_state: 8 }), 7)?.phase).toBe("waiting");
    expect(readLive(live({}), 7)).toMatchObject({ phase: "racing", lap: 10, stage: 1 });
    expect(readLive(live({ flag_state: 4, lap_number: 200 }), 7)?.phase).toBe("checkered");
  });
  it("counts laps led", () => {
    expect(lapsLedCount([{ start_lap: 0, end_lap: 0 }, { start_lap: 1, end_lap: 12 }, { start_lap: 40, end_lap: 40 }])).toBe(13);
  });
  it("cleans driver names", () => {
    expect(cleanName("* Ricky Stenhouse Jr.")).toEqual({ full: "Ricky Stenhouse Jr.", first: "Ricky", last: "Stenhouse Jr." });
    expect(cleanName("Shane van Gisbergen #")).toEqual({ full: "Shane van Gisbergen", first: "Shane", last: "van Gisbergen" });
    expect(cleanName("Shane Van Gisbergen (C)")).toMatchObject({ first: "Shane", last: "Van Gisbergen" });
    expect(cleanName("Corey Heim(i)").full).toBe("Corey Heim");
  });
});
