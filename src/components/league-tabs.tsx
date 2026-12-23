"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Every tab has to fit across a phone without scrolling. That leaves room for six, so phones open My team from its name in the header above. */
export function LeagueTabs({ leagueId, drafts }: { leagueId: string; drafts: boolean }) {
  const path = usePathname();
  const base = `/leagues/${leagueId}`;
  const tabs = [
    { href: base, label: "Lineup" },
    { href: `${base}/scoreboard`, label: "Scores" },
    { href: `${base}/standings`, label: "Standings" },
    ...(drafts ? [{ href: `${base}/draft`, label: "Draft" }] : []),
    { href: `${base}/drivers`, label: "Drivers" },
    { href: `${base}/team`, label: "My team", wide: true },
    { href: `${base}/settings`, label: "League" },
  ];
  return (
    <nav aria-label="League" className="mx-auto flex max-w-6xl justify-between px-2 max-[359px]:text-sm sm:justify-start sm:gap-1">
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={path === t.href || (t.href !== base && path.startsWith(`${t.href}/`)) ? "page" : undefined}
          className={`h-11 items-center border-b-3 border-transparent px-1 font-semibold text-muted hover:text-ink aria-[current=page]:border-action aria-[current=page]:text-ink min-[412px]:px-2 sm:px-3 ${t.wide ? "hidden sm:flex" : "flex"}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
