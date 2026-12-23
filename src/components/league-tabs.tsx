"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

export function LeagueTabs({ leagueId, drafts }: { leagueId: string; drafts: boolean }) {
  const path = usePathname();
  const nav = useRef<HTMLElement>(null);
  // On a phone the tabs don't all fit, so bring the current one into view.
  useEffect(() => {
    const tab = nav.current?.querySelector<HTMLElement>("[aria-current]");
    if (tab && nav.current) nav.current.scrollLeft = tab.offsetLeft - (nav.current.clientWidth - tab.offsetWidth) / 2;
  }, [path]);
  const base = `/leagues/${leagueId}`;
  const tabs = [
    { href: base, label: "Lineup" },
    { href: `${base}/scoreboard`, label: "Scoreboard" },
    { href: `${base}/standings`, label: "Standings" },
    { href: `${base}/starts`, label: "Starts" },
    ...(drafts ? [{ href: `${base}/draft`, label: "Draft" }] : []),
    { href: `${base}/drivers`, label: "Drivers" },
    { href: `${base}/settings`, label: "League" },
  ];
  return (
    <nav ref={nav} aria-label="League" className="relative mx-auto flex max-w-6xl gap-1 overflow-x-auto px-2 [scrollbar-width:none]">
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={path === t.href || (t.href !== base && path.startsWith(`${t.href}/`)) ? "page" : undefined}
          className="flex h-11 shrink-0 items-center border-b-3 border-transparent px-3 font-semibold text-muted hover:text-ink aria-[current=page]:border-action aria-[current=page]:text-ink"
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
