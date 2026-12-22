import Link from "next/link";
import { SERIES } from "@/lib/nascar/series";

export function SeriesTabs({ base, active }: { base: string; active: number }) {
  return (
    <nav aria-label="Series" className="flex gap-1">
      {Object.entries(SERIES).map(([id, s]) => (
        <Link key={id} href={`${base}?series=${id}`} aria-current={Number(id) === active ? "page" : undefined} className="btn btn-sm text-muted hover:text-ink aria-[current=page]:bg-ink aria-[current=page]:text-bg">{s.short}</Link>
      ))}
    </nav>
  );
}

export const parseSeries = (value: string | undefined) => (SERIES[Number(value)] ? Number(value) : 1);
