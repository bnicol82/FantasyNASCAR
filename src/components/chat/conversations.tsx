"use client";

import Link from "next/link";
import { useSelectedLayoutSegment } from "next/navigation";
import type { ReactNode } from "react";
import useSWR from "swr";
import { TeamBadge } from "@/components/team-badge";
import { getJson } from "@/lib/get-json";
import type { Conversation, Unread } from "@/lib/services/chat";
import { ChatSwitch, conversationsUrl, NewCount } from "./chat-link";
import type { ChatTeams } from "./message";
import { Ago } from "./when";

/** The list of people, with the open conversation beside it. On anything narrower than a laptop it's one or the other. */
export function PrivateShell({ leagueId, conversations, teams, unread, children }: { leagueId: string; conversations: Conversation[]; teams: ChatTeams; unread: Unread; children: ReactNode }) {
  const open = useSelectedLayoutSegment();
  return (
    <div className="mx-auto max-w-3xl sm:px-4 sm:py-6 lg:max-w-6xl">
      <div className={`flex items-center justify-between gap-4 max-sm:border-b max-sm:border-line max-sm:bg-panel max-sm:p-2 sm:mb-3 ${open ? "max-lg:hidden" : ""}`}>
        <h2 className="display text-3xl uppercase max-sm:sr-only">Private messages</h2>
        <div className="flex-1 sm:max-w-64"><ChatSwitch leagueId={leagueId} open="private" initial={unread} /></div>
      </div>
      <div className="lg:grid lg:grid-cols-[21rem_minmax(0,1fr)] lg:gap-4">
        <div className={`panel relative overflow-hidden max-sm:rounded-none max-sm:border-x-0 max-sm:border-t-0 ${open ? "max-lg:hidden" : ""}`}>
          {/* As tall as the conversation beside it, however long the list is. */}
          <div className={open ? "absolute inset-0 overflow-y-auto" : ""}><Conversations leagueId={leagueId} initial={conversations} teams={teams} open={open} /></div>
        </div>
        <div className={open ? "" : "max-lg:hidden"}>{children}</div>
      </div>
    </div>
  );
}

/** Everyone in the league, with whoever you've been talking to at the top. */
function Conversations({ leagueId, initial, teams, open }: { leagueId: string; initial: Conversation[]; teams: ChatTeams; /** The team whose conversation is beside the list. */ open: string | null }) {
  const { data = initial } = useSWR<Conversation[]>(conversationsUrl(leagueId), getJson, { fallbackData: initial, refreshInterval: 10_000 });
  const list = data.filter((c) => teams[c.teamId]);
  const talking = list.filter((c) => c.last);
  const rest = list.filter((c) => !c.last);
  const row = (c: Conversation) => {
    const t = teams[c.teamId]!;
    const isNew = c.unread > 0 && c.teamId !== open;
    return (
      <li key={c.teamId}>
        <Link href={`/leagues/${leagueId}/chat/private/${c.teamId}`} aria-current={c.teamId === open ? "page" : undefined} className={`flex items-center gap-3 px-4 py-3 ${c.teamId === open ? "bg-you" : "hover:bg-inset"}`}>
          <TeamBadge team={t} />
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline gap-2"><strong className="min-w-0 flex-1 truncate">{t.name}</strong>{c.last && <span className="shrink-0 text-sm text-muted"><Ago at={c.last.at} /></span>}</span>
            <span className="flex items-center gap-2"><span className={`min-w-0 flex-1 truncate text-sm ${isNew ? "font-semibold" : "text-muted"}`}>{c.last ? `${c.last.mine ? "You: " : ""}${c.last.text}` : t.manager}</span>{isNew && <NewCount n={c.unread} />}</span>
          </span>
        </Link>
      </li>
    );
  };
  if (!list.length) return <p className="p-4 text-muted">There&apos;s nobody else in this league yet.</p>;
  return (
    <>
      {talking.length > 0 && <ul className="divide-y divide-line">{talking.map(row)}</ul>}
      {rest.length > 0 && <><h3 className={`border-line px-4 pt-4 pb-1 text-sm font-semibold text-muted ${talking.length ? "border-t" : ""}`}>{talking.length ? "Write to someone else" : "Write to someone"}</h3><ul className="divide-y divide-line">{rest.map(row)}</ul></>}
    </>
  );
}
