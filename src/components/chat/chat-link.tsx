"use client";

import { MessageCircle } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import useSWR from "swr";
import { getJson } from "@/lib/get-json";
import type { Unread } from "@/lib/services/chat";

export const unreadUrl = (leagueId: string) => `/api/leagues/${leagueId}/chat?unread`;
export const conversationsUrl = (leagueId: string) => `/api/leagues/${leagueId}/chat/private`;

/** Opens the chat from the top of every league page, with how many messages are new. */
export function ChatLink({ leagueId, initial }: { leagueId: string; initial: Unread }) {
  const href = `/leagues/${leagueId}/chat`;
  const path = usePathname();
  // The chat's own pages show what's new in each part themselves.
  const here = path === href || path.startsWith(`${href}/`);
  const { data = initial } = useSWR<Unread>(here ? null : unreadUrl(leagueId), getJson, { fallbackData: initial, revalidateOnMount: false, refreshInterval: 60_000 });
  const unread = here ? 0 : data.league + data.private;
  return (
    <Link href={href} aria-current={here ? "page" : undefined} className={`btn btn-sm relative shrink-0 ${here ? "bg-ink text-bg" : "btn-quiet"}`}>
      <MessageCircle className="size-4" aria-hidden />Chat
      <NewCount n={unread} />
    </Link>
  );
}

export const NewCount = ({ n }: { n: number }) => n > 0 && <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-stop px-1.5 text-xs font-bold text-panel tabular-nums">{n > 99 ? "99+" : n}<span className="sr-only"> new</span></span>;

/** Between the league's chat and private ones. Whichever is open has nothing new. */
export function ChatSwitch({ leagueId, open, initial }: { leagueId: string; open: "league" | "private"; initial: Unread }) {
  const { data = initial } = useSWR<Unread>(unreadUrl(leagueId), getJson, { fallbackData: initial, revalidateOnMount: false, refreshInterval: 15_000 });
  const tab = (here: boolean, href: string, label: string, n: number) => (
    <Link href={href} aria-current={here ? "page" : undefined} className={`flex h-9 flex-1 items-center justify-center gap-2 rounded-[5px] px-4 font-semibold ${here ? "bg-panel text-ink shadow-sm" : "text-muted hover:text-ink"}`}>{label}<NewCount n={n} /></Link>
  );
  return (
    <nav aria-label="Chat" className="flex gap-1 rounded-md bg-inset p-1">
      {tab(open === "league", `/leagues/${leagueId}/chat`, "League", open === "league" ? 0 : data.league)}
      {tab(open === "private", `/leagues/${leagueId}/chat/private`, "Private", data.private)}
    </nav>
  );
}
