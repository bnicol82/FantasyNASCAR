"use client";

import { Flag, MessageCircle, Send, Trash2 } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type FormEvent, type KeyboardEvent } from "react";
import useSWR, { useSWRConfig } from "swr";
import { deleteMessageAction, sendMessageAction } from "@/app/actions";
import type { ChatPage } from "@/lib/services/chat";
import { TeamBadge, type BadgeTeam } from "./team-badge";
import { LocalTime, useMounted } from "./time";
import { useAction } from "./use-action";

const PAGE = 50;
const chatUrl = (leagueId: string, query: string) => `/api/leagues/${leagueId}/chat?${query}`;
const get = async (url: string) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "The chat couldn't be loaded.");
  return res.json();
};

/** Opens the chat from the top of every league page, with how many messages are new. */
export function ChatLink({ leagueId, initial }: { leagueId: string; initial: number }) {
  const href = `/leagues/${leagueId}/chat`;
  const here = usePathname() === href;
  const { data } = useSWR<{ unread: number }>(here ? null : chatUrl(leagueId, "unread"), get, { fallbackData: { unread: initial }, revalidateOnMount: false, refreshInterval: 60_000 });
  const unread = here ? 0 : (data?.unread ?? 0);
  return (
    <Link href={href} aria-current={here ? "page" : undefined} className={`btn btn-sm relative shrink-0 ${here ? "bg-ink text-bg" : "btn-quiet"}`}>
      <MessageCircle className="size-4" aria-hidden />Chat
      {unread > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-stop px-1.5 text-xs font-bold text-panel tabular-nums">{unread > 99 ? "99+" : unread}<span className="sr-only"> new</span></span>}
    </Link>
  );
}

/** Text with its web addresses made into links. Anything trailing, like a full stop, stays out of the link. */
function Linked({ text }: { text: string }) {
  return text.split(/(https?:\/\/[^\s<>"]*[^\s<>".,:;!?)'\]])/).map((part, i) => (i % 2 ? <a key={i} href={part} target="_blank" rel="noopener noreferrer nofollow" className="text-action underline underline-offset-4">{part}</a> : part));
}

/** "2:14 PM" today, otherwise the day as well. */
function When({ at }: { at: string }) {
  const mounted = useMounted();
  const date = new Date(at);
  if (mounted && date.toDateString() === new Date().toDateString()) return <time dateTime={at}>{date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</time>;
  return <LocalTime at={at} />;
}

export function Chat({ leagueId, myTeamId, isCommissioner, teams, initial, limit }: {
  leagueId: string; myTeamId: string; isCommissioner: boolean; teams: Record<string, BadgeTeam & { manager: string }>; initial: ChatPage; limit: number;
}) {
  const [show, setShow] = useState(PAGE);
  const [text, setText] = useState("");
  const [confirm, setConfirm] = useState<number | null>(null);
  const { pending, error, run } = useAction();
  const { mutate: mutateAny } = useSWRConfig();
  // Asking for one longer page, rather than several, means there are never gaps or messages that have since been deleted.
  const { data, error: offline, mutate, isValidating } = useSWR<ChatPage>(chatUrl(leagueId, `show=${show}`), get, {
    fallbackData: show === PAGE ? initial : undefined, keepPreviousData: true, refreshInterval: 8_000,
    onSuccess: () => void mutateAny(chatUrl(leagueId, "unread"), { unread: 0 }, { revalidate: false }),
  });
  const page = data ?? initial;

  const send = (e?: FormEvent) => {
    e?.preventDefault();
    if (pending || !text.trim()) return;
    run(() => sendMessageAction(leagueId, text), () => { setText(""); void mutate(); });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // On phones Enter starts a new line, because there's a button right there to send.
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) { e.preventDefault(); send(); }
  };

  return (
    <div className="panel overflow-hidden">
      {/* Laid out from the bottom up, so the newest message stays in view and earlier ones load without a jump. */}
      <div className="flex h-[calc(100dvh-25rem)] min-h-72 flex-col-reverse overflow-y-auto overscroll-contain" tabIndex={0} role="log" aria-label="Messages">
        <ol className="mb-auto flex flex-col gap-4 p-4">
          {page.more && <li className="text-center"><button type="button" className="btn btn-quiet btn-sm" disabled={isValidating && page.messages.length < show} onClick={() => setShow(show + PAGE)}>Show earlier messages</button></li>}
          {page.messages.length === 0 && <li className="text-muted">Nobody has said anything yet. Everyone in the league can read and write here.</li>}
          {page.messages.map((m) => {
            const team = m.teamId ? teams[m.teamId] : undefined;
            const mine = m.teamId === myTeamId;
            if (m.news) return (
              <li key={m.id} className="flex gap-3 rounded-md bg-inset px-3 py-2 text-sm"><Flag className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden /><p className="min-w-0 wrap-anywhere">{m.body} <span className="whitespace-nowrap text-muted"><When at={m.at} /></span></p></li>
            );
            return (
              <li key={m.id} className="group flex gap-3">
                <TeamBadge team={team ?? { id: "gone", name: "?", logo: null }} />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-baseline gap-x-2 text-sm"><strong className="truncate text-base">{mine ? "You" : (team?.name ?? "A team that left")}</strong>{!mine && team && <span className="text-muted">{team.manager}</span>}<span className="text-muted"><When at={m.at} /></span></p>
                  <p className="wrap-anywhere whitespace-pre-wrap"><Linked text={m.body} /></p>
                  {confirm === m.id && (
                    <div className="mt-2 flex gap-2">
                      <button type="button" className="btn btn-danger btn-sm" disabled={pending} onClick={() => run(() => deleteMessageAction(leagueId, m.id), () => { setConfirm(null); void mutate(); })}>Delete message</button>
                      <button type="button" className="btn btn-quiet btn-sm" onClick={() => setConfirm(null)}>Keep</button>
                    </div>
                  )}
                </div>
                {(mine || isCommissioner) && confirm !== m.id && <button type="button" className="-my-1 grid size-8 shrink-0 place-items-center rounded-md text-muted hover:bg-inset hover:text-stop pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100" aria-label="Delete this message" onClick={() => setConfirm(m.id)}><Trash2 className="size-4" aria-hidden /></button>}
              </li>
            );
          })}
        </ol>
      </div>
      <form onSubmit={send} className="border-t border-line p-3">
        <div className="flex items-end gap-2">
          <label className="min-w-0 flex-1"><span className="sr-only">Message</span>
            <textarea className="input block max-h-40 resize-none py-2 field-sizing-content" rows={1} maxLength={limit} placeholder="Say something to the league" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown} />
          </label>
          <button className="btn btn-primary shrink-0" disabled={pending || !text.trim()}><Send className="size-4" aria-hidden />Send</button>
        </div>
        {error && <p role="alert" className="mt-2 font-semibold text-stop">{error}</p>}
        {offline && <p role="alert" className="mt-2 text-sm text-caution">{offline.message} Trying again.</p>}
      </form>
    </div>
  );
}
