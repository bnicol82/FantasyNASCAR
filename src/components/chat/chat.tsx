"use client";

import { ArrowDown } from "lucide-react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import useSWR, { useSWRConfig } from "swr";
import { deleteMessageAction, editMessageAction, reactAction, sendMessageAction, type Result } from "@/app/actions";
import { useMounted } from "@/components/time";
import { encodeMentions, whatItIs, type ChatAlerts } from "@/lib/chat";
import { getJson } from "@/lib/get-json";
import type { ChatMessage, ChatPage } from "@/lib/services/chat";
import { AlertsSheet } from "./alerts";
import { conversationsUrl, unreadUrl } from "./chat-link";
import { Composer, type Context, type Outgoing } from "./composer";
import { bringIntoView, Message, type ChatTeams } from "./message";
import { DayName, dayOf } from "./when";

const PAGE = 50;
/** Messages this close together from one team are shown as one run. */
const RUN_MS = 5 * 60_000;
/** Sent from here and not yet seen in what the server returns. */
type Waiting = Outgoing & { at: string; error: string | null };

/** Whether this is a touch screen whose owner hasn't opened a message's options yet. */
const HINT = "chat.knowsOptions";
const needsHint = () => { try { return window.matchMedia("(pointer: coarse)").matches && !localStorage.getItem(HINT); } catch { return false; } };

export function Chat({ leagueId, myTeamId, isCommissioner, teams, initial, seenBefore, gifs, alerts: savedAlerts, publicKey, to = null }: {
  leagueId: string; myTeamId: string; isCommissioner: boolean; /** Whoever can read this: the whole league, or the two in a private conversation. */ teams: ChatTeams; initial: ChatPage;
  /** The last message they'd read before opening this page. */
  seenBefore: number; gifs: boolean; alerts: ChatAlerts; publicKey: string;
  /** The other team, when this is a private conversation. */
  to?: string | null;
}) {
  const mounted = useMounted();
  const [show, setShow] = useState(PAGE);
  const [newFrom] = useState(seenBefore);
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [context, setContext] = useState<Context>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [lit, setLit] = useState<number | null>(null);
  const [jump, setJump] = useState<number | null>(null);
  const [away, setAway] = useState<number | null>(null);
  const [alerts, setAlerts] = useState(savedAlerts);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const hint = useSyncExternalStore(() => () => {}, needsHint, () => false);
  const { mutate: mutateAny } = useSWRConfig();
  // Asking for one longer page, rather than several, means there are never gaps or messages that have since been deleted.
  const { data, error: offline, mutate, isValidating } = useSWR<ChatPage>(`/api/leagues/${leagueId}/chat?show=${show}${to ? `&with=${to}` : ""}`, getJson, {
    fallbackData: show === PAGE ? initial : undefined, keepPreviousData: true, refreshInterval: 4_000,
  });
  const page = data ?? initial;
  const last = page.messages.at(-1)?.id ?? 0;
  // Reading or sending a message here changes the counts and the list of conversations.
  useEffect(() => { for (const url of [unreadUrl(leagueId), conversationsUrl(leagueId)]) void mutateAny(url); }, [last, leagueId, mutateAny]);

  // Fills the screen below the league's name, however tall that is, so the box to type in is always in view.
  useLayoutEffect(() => {
    const measure = () => panel.current?.style.setProperty("--top", `${panel.current.getBoundingClientRect().top + window.scrollY}px`);
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  /* Sending shows the message at once, and swaps in the real one when it's back from the server. */
  const arrived = new Set(page.messages.map((m) => m.key));
  const post = async (message: Outgoing) => {
    const { key } = message.input;
    setWaiting((now) => [...now.filter((w) => w.input.key !== key), { ...message, at: new Date().toISOString(), error: null }]);
    const fail = (why: string) => setWaiting((now) => now.map((w) => (w.input.key === key ? { ...w, error: why } : w)));
    list.current?.scrollTo({ top: 0 });
    try {
      const sent = await sendMessageAction(leagueId, message.input);
      if (!sent.ok) return fail(sent.error);
      await mutate();
      setWaiting((now) => now.filter((w) => w.input.key !== key));
    } catch {
      fail("Couldn't reach the server.");
    }
  };

  /** Shows a change straight away, then puts it back if it's refused. */
  const change = async (work: () => Promise<Result>, id: number, to: (m: ChatMessage) => ChatMessage | null) => {
    setError(null); setBusy(true);
    try {
      await mutate(async () => {
        const r = await work();
        if (!r.ok) throw new Error(r.error);
        return undefined;
      }, { optimisticData: (now) => ({ ...(now ?? page), messages: (now ?? page).messages.flatMap((m) => (m.id === id ? (to(m) ?? []) : [m])) }), populateCache: false, rollbackOnError: true, revalidate: true });
      return null;
    } catch (e) {
      return e instanceof TypeError ? "Couldn't reach the server. Check your connection and try again." : (e as Error).message;
    } finally {
      setBusy(false);
    }
  };
  const react = async (m: ChatMessage, emoji: string, on: boolean) => {
    const without = m.reactions.map((r) => (r.emoji === emoji ? { ...r, teams: r.teams.filter((t) => t !== myTeamId) } : r));
    const reactions = on ? (without.some((r) => r.emoji === emoji) ? without.map((r) => (r.emoji === emoji ? { ...r, teams: [...r.teams, myTeamId] } : r)) : [...without, { emoji, teams: [myTeamId] }]) : without;
    setError(await change(() => reactAction(leagueId, m.id, emoji, on), m.id, (now) => ({ ...now, reactions: reactions.filter((r) => r.teams.length) })));
  };
  const edit = async (id: number, body: string) => {
    const problem = await change(() => editMessageAction(leagueId, id, body), id, (now) => ({ ...now, body: encodeMentions(body.trim(), Object.values(teams)), edited: true }));
    if (!problem) setContext(null);
    return problem;
  };
  const remove = async (id: number) => {
    setOpen(null);
    if (context?.kind === "edit" && context.message.id === id) setContext(null);
    setError(await change(() => deleteMessageAction(leagueId, id), id, () => null));
  };
  const answer = (m: ChatMessage) => {
    setOpen(null);
    setContext({ kind: "reply", reply: { id: m.id, teamId: m.teamId, news: m.news, body: m.body, kind: whatItIs({ pictures: m.pictures.length, media: m.media }) } });
    requestAnimationFrame(() => box.current?.focus());
  };
  const toggle = (id: number, on: boolean) => {
    setOpen(on ? id : null);
    if (on) try { localStorage.setItem(HINT, "1"); } catch { /* Private browsing can refuse. The hint just shows again. */ }
  };

  /* Going to the message a reply is about, which may be further back than what's loaded. */
  const flash = useCallback((id: number) => {
    bringIntoView(document.getElementById(`message-${id}`), true);
    setJump(null); setLit(id);
    setTimeout(() => setLit((now) => (now === id ? null : now)), 2000);
  }, []);
  const goTo = (id: number) => {
    if (page.messages.some((m) => m.id === id)) return flash(id);
    if (page.more) { setJump(id); setShow(Math.max(show, 200)); }
  };
  useEffect(() => {
    if (jump === null || isValidating) return;
    const t = setTimeout(() => {
      if (page.messages.some((m) => m.id === jump)) flash(jump);
      else if (page.more && show < 1000) setShow(Math.min(1000, show + 200));
      else setJump(null);
    });
    return () => clearTimeout(t);
  }, [jump, isValidating, page, show, flash]);

  // It takes the place of who's typing, so don't leave it there for good.
  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 8000);
    return () => clearTimeout(t);
  }, [error]);

  // The list runs from the bottom up, so scrolling back through it counts down from 0.
  const onScroll = () => { const up = (list.current?.scrollTop ?? 0) < -240; if (up !== (away !== null)) setAway(up ? last : null); };
  const missed = away === null ? 0 : page.messages.filter((m) => m.id > away && m.teamId !== myTeamId).length;

  const others = Object.keys(teams).filter((id) => id !== myTeamId);
  /** Where each team's reading stops. */
  const stops = Map.groupBy(others.filter((id) => (page.seen[id] ?? 0) > 0), (id) => page.messages.findLast((m) => m.id <= page.seen[id]!)?.id ?? 0);
  const firstNew = newFrom > 0 ? page.messages.find((m) => m.id > newFrom && m.teamId !== myTeamId)?.id : undefined;
  const typing = page.typing.filter((id) => id !== myTeamId).map((id) => teams[id]?.manager).filter(Boolean);

  const shown: { m: ChatMessage; wait?: Waiting }[] = [
    ...page.messages.map((m) => ({ m })),
    ...waiting.filter((w) => !arrived.has(w.input.key)).map((wait, i) => ({
      wait,
      m: { id: -1 - i, teamId: myTeamId, news: false, recapWeek: null, body: encodeMentions(wait.input.body, Object.values(teams)), at: wait.at, key: wait.input.key, edited: false, media: wait.input.media, reply: wait.reply, pictures: wait.pictures, reactions: [] } satisfies ChatMessage,
    })),
  ];
  const line = (text: React.ReactNode, tone: string) => <li className={`mt-4 flex items-center gap-3 text-sm font-semibold ${tone}`}><span className="h-px flex-1 bg-current opacity-30" />{text}<span className="h-px flex-1 bg-current opacity-30" /></li>;

  return (
    <div ref={panel} data-fills-screen className="panel flex h-[calc(100dvh-var(--top,15rem))] min-h-80 flex-col overflow-hidden max-sm:rounded-none max-sm:border-x-0 max-sm:border-t-0 sm:h-[calc(100dvh-var(--top,20rem)-1.5rem)]">
      <div className="relative min-h-0 flex-1">
        {/* Laid out from the bottom up, so the newest message stays in view and earlier ones load without a jump. */}
        <div ref={list} onScroll={onScroll} className="flex h-full flex-col-reverse overflow-y-auto overscroll-contain" tabIndex={0} role="log" aria-label="Messages">
          <ol className="mb-auto flex flex-col p-3 pt-0 sm:p-4 sm:pt-0">
            {page.more && <li className="mt-4 text-center"><button type="button" className="btn btn-quiet btn-sm" disabled={isValidating && page.messages.length < show} onClick={() => setShow(show + PAGE)}>Show earlier messages</button></li>}
            {shown.length === 0 && <li className="mt-4 text-muted">{to ? `This is between you and ${teams[to]!.manager}. The rest of the league can’t see it, and neither can the commissioner.` : "Nobody has said anything yet. Everyone in the league can read and write here."}</li>}
            {shown.map(({ m, wait }, i) => {
              const before = shown[i - 1]?.m;
              const newDay = !before || dayOf(before.at, mounted) !== dayOf(m.at, mounted);
              const isNew = m.id === firstNew;
              const joined = !newDay && !isNew && !m.news && !before.news && before.teamId === m.teamId && Date.parse(m.at) - Date.parse(before.at) < RUN_MS;
              return (
                <Fragment key={m.key ?? m.id}>
                  {newDay && line(<DayName at={m.at} />, "text-muted")}
                  {isNew && line("New", "text-stop")}
                  {wait ? (
                    <Unsent m={m} wait={wait} teams={teams} myTeamId={myTeamId} leagueId={leagueId} joined={joined} onRetry={() => void post(wait)} onDiscard={() => setWaiting((now) => now.filter((w) => w !== wait))} />
                  ) : (
                    <Message
                      message={m} teams={teams} myTeamId={myTeamId} isCommissioner={isCommissioner && !to} canWrite={!to} leagueId={leagueId} joined={joined} open={open === m.id} lit={lit === m.id} busy={busy}
                      seenHere={(stops.get(m.id) ?? []).filter((id) => id !== m.teamId)} seenBy={others.filter((id) => id !== m.teamId && (page.seen[id] ?? 0) >= m.id)}
                      setOpen={(on) => toggle(m.id, on)} onReact={(emoji, on) => void react(m, emoji, on)} onReply={() => answer(m)} onJump={goTo} onDelete={() => void remove(m.id)}
                      onEdit={() => { setOpen(null); setContext({ kind: "edit", message: m }); requestAnimationFrame(() => box.current?.focus()); }}
                    />
                  )}
                </Fragment>
              );
            })}
          </ol>
        </div>
        {away !== null && open === null && <button type="button" className="btn btn-quiet btn-sm absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-lg" onClick={() => list.current?.scrollTo({ top: 0, behavior: "smooth" })}><ArrowDown className="size-4" aria-hidden />{missed ? `${missed} new` : "Latest"}</button>}
      </div>
      <p className="h-6 truncate px-4 text-sm text-muted" aria-live="polite">
        {error ? <span role="alert" className="font-semibold text-stop">{error}</span>
          : offline ? <span className="text-caution">{offline.message} Trying again.</span>
          : typing.length ? `${typing.length > 2 ? "Several people are" : `${typing.join(" and ")} ${typing.length > 1 ? "are" : "is"}`} typing…`
          : hint && page.messages.length > 0 ? "Tap a message to react or reply." : null}
      </p>
      <Composer to={to} leagueId={leagueId} teams={teams} myTeamId={myTeamId} gifs={gifs} alerts={alerts} context={context} box={box} onContext={setContext} onSend={(m) => void post(m)} onEdit={edit} onAlerts={() => setAlertsOpen(true)} />
      {alertsOpen && <AlertsSheet leagueId={leagueId} alerts={alerts} publicKey={publicKey} onChange={setAlerts} onClose={() => setAlertsOpen(false)} />}
    </div>
  );
}

/** On its way, or stuck. */
function Unsent({ m, wait, teams, myTeamId, leagueId, joined, onRetry, onDiscard }: { m: ChatMessage; wait: Waiting; teams: ChatTeams; myTeamId: string; leagueId: string; joined: boolean; onRetry: () => void; onDiscard: () => void }) {
  const nothing = () => {};
  return (
    <li>
      <ul inert className={wait.error ? "" : "opacity-60"}>
        <Message message={m} teams={teams} myTeamId={myTeamId} isCommissioner={false} canWrite={false} leagueId={leagueId} joined={joined} open={false} lit={false} busy seenHere={[]} seenBy={[]} setOpen={nothing} onReact={nothing} onReply={nothing} onEdit={nothing} onDelete={nothing} onJump={nothing} />
      </ul>
      <div className="mt-1 flex flex-wrap items-center justify-end gap-2 text-sm">
        {wait.error ? <><span role="alert" className="font-semibold text-stop">Not sent. {wait.error}</span><button type="button" className="btn btn-quiet btn-sm" onClick={onRetry}>Try again</button><button type="button" className="btn btn-quiet btn-sm" onClick={onDiscard}>Discard</button></> : <span className="text-muted">Sending…</span>}
      </div>
    </li>
  );
}
