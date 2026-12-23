"use client";

import { Check, Copy, CornerUpLeft, Ellipsis, Flag, Pencil, SmilePlus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { TeamBadge, type BadgeTeam } from "@/components/team-badge";
import { isJustEmoji, plainText, QUICK_REACTIONS, REACTIONS, splitMentions } from "@/lib/chat";
import type { ChatMessage } from "@/lib/services/chat";
import { MediaView, Pictures } from "./media";
import { Clock } from "./when";

export type ChatTeams = Record<string, BadgeTeam & { manager: string }>;
export type Reply = NonNullable<ChatMessage["reply"]>;

export const teamName = (teams: ChatTeams, id: string | null) => (id && teams[id]?.name) || "A team that left";
/** One line for a quote. */
export const quoteText = (teams: ChatTeams, q: { news: boolean; body: string; kind: string }) => (q.news ? q.body : plainText(q.body, (id) => teams[id]?.name)) || q.kind;

/** Text with its web addresses made into links. Anything trailing, like a full stop, stays out of the link. */
function Linked({ text }: { text: string }) {
  return text.split(/(https?:\/\/[^\s<>"]*[^\s<>".,:;!?)'\]])/).map((part, i) => (i % 2 ? <a key={i} href={part} target="_blank" rel="noopener noreferrer nofollow" className="text-action underline underline-offset-4">{part}</a> : part));
}

export function Words({ body, teams, myTeamId }: { body: string; teams: ChatTeams; myTeamId: string }) {
  return splitMentions(body).map((part, i) => {
    if ("text" in part) return <Linked key={i} text={part.text} />;
    const me = "everyone" in part || part.team === myTeamId;
    return <strong key={i} className={me ? "rounded-sm bg-action px-1 text-on-action" : "text-action"}>@{"everyone" in part ? "everyone" : (teams[part.team]?.name ?? "someone who left")}</strong>;
  });
}

function Poll({ poll, question, teams, myTeamId, busy, onVote }: { poll: NonNullable<ChatMessage["poll"]>; question: string; teams: ChatTeams; myTeamId: string; busy: boolean; onVote: (choice: number | null) => void }) {
  const mine = poll.votes.find((v) => v.teamId === myTeamId)?.choice;
  const total = poll.votes.length;
  return (
    <div className="w-72 max-w-full">
      <p className="font-semibold wrap-anywhere whitespace-pre-wrap"><Words body={question} teams={teams} myTeamId={myTeamId} /></p>
      <ul className="mt-2 space-y-1.5">
        {poll.choices.map((choice, i) => {
          const votes = poll.votes.filter((v) => v.choice === i);
          return (
            <li key={i}>
              <button type="button" disabled={busy} aria-pressed={mine === i} className={`relative w-full overflow-hidden rounded-md border bg-panel px-3 py-2 text-left ${mine === i ? "border-action" : "border-line hover:border-muted"}`} onClick={() => onVote(mine === i ? null : i)}>
                <span aria-hidden className="absolute inset-y-0 left-0 bg-action/20 transition-[width]" style={{ width: `${total ? (votes.length / total) * 100 : 0}%` }} />
                <span className="relative flex items-center gap-2">
                  <span className="min-w-0 flex-1 wrap-anywhere">{choice}</span>
                  {mine === i && <Check className="size-4 shrink-0 text-action" aria-label="Your vote" />}
                  <span className="font-semibold tabular-nums">{votes.length}</span>
                </span>
                {votes.length > 0 && <span className="relative mt-1 flex flex-wrap gap-1" title={votes.map((v) => teamName(teams, v.teamId)).join(", ")}>{votes.map((v) => teams[v.teamId] && <TeamBadge key={v.teamId} team={teams[v.teamId]!} size="xs" />)}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-1.5 text-sm text-muted">{total === 0 ? "No votes yet." : `${total} ${total === 1 ? "vote" : "votes"}.`} Everyone can see who voted for what.</p>
    </div>
  );
}

export type MessageProps = {
  message: ChatMessage;
  teams: ChatTeams;
  myTeamId: string;
  isCommissioner: boolean;
  leagueId: string;
  /** Follows straight on from the same team, so its name isn't repeated. */
  joined: boolean;
  /** Teams whose reading stops here. */
  seenHere: string[];
  /** Everyone who has read this far. */
  seenBy: string[];
  open: boolean;
  /** Just jumped to from a reply. */
  lit: boolean;
  busy: boolean;
  setOpen: (open: boolean) => void;
  onReact: (emoji: string, on: boolean) => void;
  onVote: (choice: number | null) => void;
  onReply: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onJump: (id: number) => void;
};

/** Moves the messages just enough to show something, and never the page around them. */
export function bringIntoView(el: HTMLElement | null, center = false) {
  const list = el?.closest('[role="log"]');
  if (!el || !list) return;
  const [a, b] = [el.getBoundingClientRect(), list.getBoundingClientRect()];
  const by = center ? (a.top + a.bottom - b.top - b.bottom) / 2 : a.bottom > b.bottom ? Math.min(a.bottom - b.bottom + 12, a.top - b.top) : Math.min(0, a.top - b.top - 12);
  if (by) list.scrollBy({ top: by, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

/** On a touch screen the message itself opens its options. With a mouse there are buttons beside it, so text can be selected. */
const tapped = (e: MouseEvent) => window.matchMedia("(pointer: coarse)").matches && !(e.target as Element).closest("a, button, video") && !window.getSelection()?.toString();

export function Message(p: MessageProps) {
  const { message: m, teams, myTeamId, joined, open, setOpen } = p;
  const mine = m.teamId === myTeamId;
  const team = m.teamId ? teams[m.teamId] : undefined;
  const side = "grid size-8 shrink-0 place-items-center rounded-md text-muted hover:bg-inset hover:text-ink pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100 pointer-fine:aria-expanded:opacity-100 pointer-coarse:sr-only";
  const buttons = (
    <div className={`flex shrink-0 self-center ${mine ? "flex-row-reverse" : ""}`}>
      <button type="button" className={side} aria-label="Reply" onClick={p.onReply}><CornerUpLeft className="size-4" aria-hidden /></button>
      <button type="button" className={side} aria-label="Message options" aria-expanded={open} onClick={() => setOpen(!open)}><Ellipsis className="size-4" aria-hidden /></button>
    </div>
  );
  const reactions = m.reactions.length > 0 && (
    <div className={`mt-1 flex flex-wrap gap-1 ${mine ? "justify-end" : ""}`}>
      {m.reactions.map((r) => {
        const on = r.teams.includes(myTeamId);
        const who = r.teams.map((id) => (id === myTeamId ? "You" : teamName(teams, id))).join(", ");
        return <button key={r.emoji} type="button" aria-pressed={on} aria-label={`${r.emoji} from ${who}`} title={who} className={`flex h-7 items-center gap-1 rounded-full border px-2 text-sm tabular-nums ${on ? "border-action bg-you" : "border-line bg-panel hover:border-muted"}`} onClick={() => p.onReact(r.emoji, !on)}><span aria-hidden>{r.emoji}</span><span className="font-semibold">{r.teams.length}</span></button>;
      })}
    </div>
  );
  const seen = p.seenHere.length > 0 && (
    <p className="mt-1 flex justify-end gap-0.5" title={`Seen by ${p.seenHere.map((id) => teamName(teams, id)).join(", ")}`}>
      <span className="sr-only">Seen by {p.seenHere.map((id) => teamName(teams, id)).join(", ")}</span>
      {p.seenHere.slice(0, 8).map((id) => <TeamBadge key={id} team={teams[id]!} size="xs" />)}
      {p.seenHere.length > 8 && <span aria-hidden className="text-xs text-muted">+{p.seenHere.length - 8}</span>}
    </p>
  );
  const lit = p.lit ? "ring-2 ring-action" : "";

  if (m.news) return (
    <li id={`message-${m.id}`} className="group mt-4">
      <div className="flex gap-1">
        <div className={`flex min-w-0 flex-1 gap-3 rounded-lg border border-line px-3 py-2 text-sm ${lit}`} onClick={(e) => { if (tapped(e)) setOpen(!open); }}><Flag className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden /><p className="min-w-0 wrap-anywhere">{m.body} <span className="whitespace-nowrap text-muted"><Clock at={m.at} /></span></p></div>
        {buttons}
      </div>
      {reactions}
      {open && <Options {...p} mine={false} />}
      {seen}
    </li>
  );

  const bare = !m.body && !m.reply && !m.poll;
  const big = !m.media && !m.pictures.length && !m.reply && isJustEmoji(m.body);
  const from = mine ? "you" : teamName(teams, m.teamId);
  return (
    <li id={`message-${m.id}`} className={`group ${joined ? "mt-1" : "mt-4"}`}>
      <div className={`flex gap-2 ${mine ? "flex-row-reverse" : ""}`}>
        {!mine && (joined ? <span className="w-7 shrink-0" /> : <TeamBadge team={team ?? { id: "gone", name: "?", logo: null }} size="sm" />)}
        <div className={`flex min-w-0 max-w-[85%] flex-col sm:max-w-[70%] ${mine ? "items-end" : "items-start"}`}>
          {!joined && <p className="mb-1 flex max-w-full flex-wrap items-baseline gap-x-2 text-sm">{mine ? <span className="sr-only">You</span> : <><strong className="truncate">{teamName(teams, m.teamId)}</strong>{team && <span className="text-muted">{team.manager}</span>}</>}<span className="text-muted"><Clock at={m.at} /></span></p>}
          <div className={`flex max-w-full gap-1 ${mine ? "flex-row-reverse" : ""}`}>
            <div className={`min-w-0 rounded-lg ${bare || big ? "" : `px-3 py-2 ${mine ? "bg-you" : "bg-inset"}`} ${lit}`} onClick={(e) => { if (tapped(e)) setOpen(!open); }}>
              {m.reply && <Quote reply={m.reply} teams={teams} myTeamId={myTeamId} onJump={p.onJump} />}
              {m.pictures.length > 0 && <div className={m.body ? "mt-1 mb-2" : ""}><Pictures leagueId={p.leagueId} pictures={m.pictures} from={from} /></div>}
              {m.media && <div className={m.body ? "mt-1 mb-2" : ""}><MediaView media={m.media} /></div>}
              {m.poll ? <Poll poll={m.poll} question={m.body} teams={teams} myTeamId={myTeamId} busy={p.busy} onVote={p.onVote} />
                : m.body && <p className={big ? "text-5xl leading-tight" : "wrap-anywhere whitespace-pre-wrap"}><Words body={m.body} teams={teams} myTeamId={myTeamId} />{m.edited && <span className="ml-2 text-xs text-muted">Edited</span>}</p>}
            </div>
            {buttons}
          </div>
          {reactions}
          {open && <Options {...p} mine={mine} />}
        </div>
      </div>
      {seen}
    </li>
  );
}

function Quote({ reply, teams, myTeamId, onJump }: { reply: Reply; teams: ChatTeams; myTeamId: string; onJump: (id: number) => void }) {
  if ("gone" in reply) return <p className="mb-1.5 border-l-2 border-muted pl-2 text-sm text-muted italic">That message was deleted</p>;
  return (
    <button type="button" className="mb-1.5 block max-w-full border-l-2 border-action pl-2 text-left text-sm text-muted hover:text-ink" onClick={() => onJump(reply.id)}>
      <span className="sr-only">Answering </span><strong className="block truncate">{reply.news ? "League news" : reply.teamId === myTeamId ? "You" : teamName(teams, reply.teamId)}</strong>
      <span className="line-clamp-2 wrap-anywhere">{quoteText(teams, reply)}</span>
    </button>
  );
}

/** Everything you can do to a message. */
function Options({ message: m, teams, myTeamId, isCommissioner, mine, seenBy, busy, setOpen, onReact, onReply, onEdit, onDelete }: MessageProps & { mine: boolean }) {
  const [more, setMore] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [copied, setCopied] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  // Opened near the bottom, it would be cut off.
  useEffect(() => bringIntoView(panel.current), [more]);
  const has = (emoji: string) => m.reactions.some((r) => r.emoji === emoji && r.teams.includes(myTeamId));
  const text = m.news ? m.body : plainText(m.body, (id) => teams[id]?.name);
  const action = "btn btn-quiet btn-sm";
  return (
    <div ref={panel} className="panel mt-2 w-[21rem] max-w-full space-y-3 p-2.5 shadow-lg">
      <div className="grid grid-cols-7">
        {(more ? REACTIONS : QUICK_REACTIONS).map((emoji) => <button key={emoji} type="button" aria-label={`React with ${emoji}`} aria-pressed={has(emoji)} className={`grid h-10 place-items-center rounded-md text-2xl ${has(emoji) ? "bg-you" : "hover:bg-inset"}`} onClick={() => { onReact(emoji, !has(emoji)); setOpen(false); }}>{emoji}</button>)}
        {!more && <button type="button" aria-label="More reactions" className="grid h-10 place-items-center rounded-md text-muted hover:bg-inset" onClick={() => setMore(true)}><SmilePlus className="size-5" aria-hidden /></button>}
      </div>
      {confirm ? (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={onDelete}>Delete message</button>
          <button type="button" className={action} onClick={() => setConfirm(false)}>Keep</button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={action} onClick={onReply}><CornerUpLeft className="size-4" aria-hidden />Reply</button>
          {text && <button type="button" className={action} onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => {})}><Copy className="size-4" aria-hidden />{copied ? "Copied" : "Copy"}</button>}
          {mine && !m.poll && <button type="button" className={action} onClick={onEdit}><Pencil className="size-4" aria-hidden />Edit</button>}
          {!m.news && (mine || isCommissioner) && <button type="button" className={action} onClick={() => setConfirm(true)}><Trash2 className="size-4" aria-hidden />Delete</button>}
        </div>
      )}
      {(m.reactions.length > 0 || seenBy.length > 0) && (
        <div className="space-y-0.5 text-sm text-muted">
          {m.reactions.map((r) => <p key={r.emoji}>{r.emoji} {r.teams.map((id) => (id === myTeamId ? "You" : teamName(teams, id))).join(", ")}</p>)}
          {seenBy.length > 0 && <p>Seen by {seenBy.map((id) => teamName(teams, id)).join(", ")}</p>}
        </div>
      )}
    </div>
  );
}
