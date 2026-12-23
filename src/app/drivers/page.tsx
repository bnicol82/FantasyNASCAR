import type { Metadata } from "next";
import { DriverTable } from "@/components/driver-table";
import { parseSeries, SeriesTabs } from "@/components/series-tabs";
import { currentSeason, getDriverPool } from "@/lib/services/races";

export const metadata: Metadata = { title: "Drivers" };

export default async function DriversPage({ searchParams }: { searchParams: Promise<{ series?: string }> }) {
  const series = parseSeries((await searchParams).series);
  const pool = await getDriverPool(series, await currentSeason(series));
  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3"><h1 className="display text-5xl uppercase">{pool.statsSeason} drivers</h1><SeriesTabs base="/drivers" active={series} /></div>
      <p className="mb-4 text-muted">Pick a driver for news and race results.</p>
      <DriverTable key={series} drivers={pool.drivers} base="/drivers" query={`?series=${series}`} />
    </div>
  );
}
