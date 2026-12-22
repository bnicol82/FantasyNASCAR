"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export function WeekPicker({ base, week, weeks }: { base: string; week: number; weeks: { week: number; name: string }[] }) {
  const router = useRouter();
  const i = weeks.findIndex((w) => w.week === week);
  const arrow = (target: { week: number; name: string } | undefined, label: string, Icon: typeof ChevronLeft) =>
    target ? (
      <Link href={`${base}?week=${target.week}`} aria-label={`${label}: ${target.name}`} className="grid size-9 place-items-center rounded-md border border-pit-line text-white hover:bg-pit-2">
        <Icon className="size-5" aria-hidden />
      </Link>
    ) : (
      <span className="grid size-9 place-items-center rounded-md border border-pit-line text-pit-line"><Icon className="size-5" aria-hidden /></span>
    );
  return (
    <div className="mb-4 flex items-center gap-2">
      {arrow(weeks[i - 1], "Previous race", ChevronLeft)}
      <select
        aria-label="Race"
        value={week}
        onChange={(e) => router.push(`${base}?week=${e.target.value}`)}
        className="h-9 min-w-0 max-w-64 rounded-md border border-pit-line bg-pit-2 px-2 text-white"
      >
        {weeks.map((w) => <option key={w.week} value={w.week}>{w.week}. {w.name}</option>)}
      </select>
      {arrow(weeks[i + 1], "Next race", ChevronRight)}
    </div>
  );
}
