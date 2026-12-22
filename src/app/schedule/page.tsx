import type { Metadata } from "next";
import { inArray } from "drizzle-orm";
import Link from "next/link";
import { parseSeries, SeriesTabs } from "@/components/series-tabs";
import { RaceTime } from "@/components/time";
import { db, drivers } from "@/lib/db";
import { currentSeason, focusRace, getSeasonRaces } from "@/lib/services/races";

export const metadata: Metadata = { title: "Schedule" };

export default async function SchedulePage({ searchParams }: { searchParams: Promise<{ series?: string }> }) {
  const series = parseSeries((await searchParams).series);
  const season = await currentSeason(series);
  const races = await getSeasonRaces(series, season);
  const ids = [...new Set(races.map((r) => r.winnerDriverId).filter((d): d is number => d != null))];
  const winners = new Map(ids.length ? (await db.select().from(drivers).where(inArray(drivers.id, ids))).map((d) => [d.id, d.fullName]) : []);
  const next = focusRace(races.filter((r) => r.week != null));
  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="flex flex-wrap items-end justify-between gap-3"><h1 className="display text-5xl uppercase">{season} schedule</h1><SeriesTabs base="/schedule" active={series} /></div>
      <ol className="panel mt-5 divide-y divide-line">
        {races.map((r) => (
          <li key={r.id}>
            <Link href={`/races/${r.id}`} className={`grid grid-cols-[2.5rem_1fr] items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-inset sm:grid-cols-[2.5rem_minmax(0,1fr)_14rem_12rem] ${r.id === next?.id ? "bg-you" : ""}`}>
              <span className="display text-3xl text-muted">{r.week ?? ""}</span>
              <span className="min-w-0"><span className="block truncate font-bold">{r.name}</span><span className="block truncate text-sm text-muted">{r.trackName}{r.week == null && ", exhibition"}{r.isPlayoff && ", postseason"}</span></span>
              <span className="col-start-2 text-sm text-muted sm:col-start-3"><RaceTime at={r.scheduledAt.toISOString()} tbd={r.startTbd} /></span>
              <span className="col-start-2 sm:col-start-4 sm:text-right">
                {r.status === "live" ? <strong className="text-go">Live, lap {r.currentLap} of {r.laps}</strong> : r.winnerDriverId ? <><span className="text-sm text-muted">Won by</span> <strong>{winners.get(r.winnerDriverId) ?? "Results soon"}</strong></> : <span className="text-sm text-muted">{r.tv}</span>}
              </span>
            </Link>
          </li>
        ))}
        {!races.length && <li className="p-4 text-muted">NASCAR hasn&apos;t published this schedule yet.</li>}
      </ol>
    </div>
  );
}
