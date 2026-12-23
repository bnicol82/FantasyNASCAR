"use client";

import { MessageCircle } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import useSWR from "swr";
import { getJson } from "@/lib/get-json";

export const unreadUrl = (leagueId: string) => `/api/leagues/${leagueId}/chat?unread`;

/** Opens the chat from the top of every league page, with how many messages are new. */
export function ChatLink({ leagueId, initial }: { leagueId: string; initial: number }) {
  const href = `/leagues/${leagueId}/chat`;
  const here = usePathname() === href;
  const { data } = useSWR<{ unread: number }>(here ? null : unreadUrl(leagueId), getJson, { fallbackData: { unread: initial }, revalidateOnMount: false, refreshInterval: 60_000 });
  const unread = here ? 0 : (data?.unread ?? 0);
  return (
    <Link href={href} aria-current={here ? "page" : undefined} className={`btn btn-sm relative shrink-0 ${here ? "bg-ink text-bg" : "btn-quiet"}`}>
      <MessageCircle className="size-4" aria-hidden />Chat
      {unread > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-stop px-1.5 text-xs font-bold text-panel tabular-nums">{unread > 99 ? "99+" : unread}<span className="sr-only"> new</span></span>}
    </Link>
  );
}
