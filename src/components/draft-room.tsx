"use client";

import { ListPlus, Pause, Play, Search, Shuffle, X, Zap } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { draftControlAction, pickAction, queueAction } from "@/app/actions";
import { duration, plural, points } from "@/lib/format";
import { clockRanOut, teamOnClock } from "@/lib/game/draft";
import type { DraftState } from "@/lib/services/drafts";
import { CarNumber } from "./driver";
import { TeamBadge, type BadgeTeam } from "./team-badge";
import { countdown, LocalTime, useNow } from "./time";
import { useAction } from "./use-action";

type Driver = { id: number; name: string; last: string; car: string; team: string | null; rank: number; points: number; avgFinish: number | null; wins: number; top10: number };
type TeamInfo = BadgeTeam & { manager: string };

/** `skew` is how far this device's clock is from the server's, measured when the response arrives. */
type Timed = DraftState & { skew: number };

const fetcher = async (url: string, init?: RequestInit): Promise<Timed> => {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "Lost touch with the draft.");
  const state: DraftState = await res.json();
  return { ...state, skew: new Date(state.serverNow).getTime() - Date.now() };
};

// Defined once on purpose. SWR restarts its timer when this function changes, and the clock re-renders this page
// twice a second, so an inline version would never get to fire.
const pollEvery = (d: Timed | undefined) => (d?.status === "complete" ? 0 : d?.status === "scheduled" || d?.status === "paused" ? 5_000 : 2_000);

export function DraftRoom(props: {
  leagueId: string; inviteCode: string; initial: DraftState; race: { name: string; week: number } | null; teams: TeamInfo[]; myTeamId: string;
  isCommissioner: boolean; statsSeason: number; drivers: Driver[];
}) {
  const { leagueId, teams, myTeamId, drivers } = props;
  const router = useRouter();
  const url = `/api/leagues/${leagueId}/draft?draft=${props.initial.id}`;
  const { data, error: offline, mutate } = useSWR(url, fetcher, {
    fallbackData: { ...props.initial, skew: 0 },
    refreshInterval: pollEvery,
  });
  const draft: Timed = data ?? { ...props.initial, skew: 0 };
  const { skew } = draft;
  const action = useAction();
  const [query, setQuery] = useState("");
  const now = useNow(500);

  // Polling only reads. When the clock here shows a start or a pick is due, ask the server once to play it out.
  // If that doesn't land, the next tick of the clock asks again a few seconds later.
  const due = clockRanOut(draft, now + skew);
  const beat = Math.floor(now / 5_000);
  const asked = useRef<{ key: string; at: number } | null>(null);
  useEffect(() => {
    if (!due) return;
    const key = `${draft.status}:${draft.currentPick}:${draft.deadline ?? draft.scheduledAt}`;
    if (asked.current?.key === key && Date.now() - asked.current.at < 5_000) return;
    asked.current = { key, at: Date.now() };
    void mutate(fetcher(url, { method: "POST" }), { revalidate: false }).catch(() => {});
  }, [due, beat, draft.status, draft.currentPick, draft.deadline, draft.scheduledAt, url, mutate]);

  // The rest of the league (rosters, lineups) changes when the draft ends.
  const wasComplete = useRef(props.initial.status === "complete");
  useEffect(() => {
    if (draft.status === "complete" && !wasComplete.current) { wasComplete.current = true; router.refresh(); }
  }, [draft.status, router]);

  const byDriver = useMemo(() => new Map(drivers.map((d) => [d.id, d])), [drivers]);
  const teamName = (id: string) => teams.find((t) => t.id === id)?.name ?? "Former team";
  const taken = new Set(draft.picks.map((p) => p.driverId));
  const mine = draft.picks.filter((p) => p.teamId === myTeamId);
  const myTurn = draft.status === "live" && draft.onClock === myTeamId;
  const queue = draft.queue.filter((id) => !taken.has(id));
  const left = draft.deadline ? new Date(draft.deadline).getTime() - (now + skew) : null;
  const refresh = () => void mutate();
  const setQueue = (ids: number[]) => {
    void mutate({ ...draft, queue: ids }, { revalidate: false });
    action.run(() => queueAction(leagueId, draft.id, ids), refresh);
  };
  const control = (what: Parameters<typeof draftControlAction>[2]) => action.run(() => draftControlAction(leagueId, draft.id, what), refresh);

  const available = drivers.filter((d) => !taken.has(d.id) && `${d.name} ${d.car} ${d.team ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()));
  const before = draft.status === "scheduled";
  const heading = props.race ? `Draft for ${props.race.name}` : "Season draft";

  return (
    <>
      <section className={`on-pit text-white ${myTurn ? "bg-[#0a4f8f]" : "bg-pit"}`} aria-label="Draft status">
        <div className="mx-auto flex max-w-6xl flex-wrap items-end justify-between gap-x-8 gap-y-4 px-4 py-5">
          <div aria-live="polite">
            <h2 className="display text-4xl uppercase sm:text-5xl">
              {before ? heading : draft.status === "complete" ? "Draft complete" : draft.status === "paused" ? "Draft paused" : myTurn ? "You're on the clock" : `${teamName(draft.onClock!)} is picking`}
            </h2>
            <p className="mt-1.5 text-pit-muted">
              {before ? (
                draft.scheduledAt ? <>Starts <LocalTime at={draft.scheduledAt} />. {plural(draft.rounds, "round")}, {duration(draft.pickSeconds)} per pick.</>
                : <>{plural(draft.rounds, "round")}, {duration(draft.pickSeconds)} per pick. {props.isCommissioner ? "Start it when everyone is here." : "Your commissioner will start it."}</>
              ) : draft.status === "complete" ? <>{plural(draft.picks.length, "pick")} made. {props.race ? "Lineups are set from draft order, and you can change yours until the race." : "Set your lineup for the next race."}</>
              : <>Round {Math.ceil(draft.currentPick / draft.order.length)}, pick {draft.currentPick} of {draft.order.length * draft.rounds}</>}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {left != null && draft.status === "live" && (
              <p className={`display text-6xl tabular-nums ${left < 15_000 ? "text-flag-yellow" : ""}`} aria-label="Time left on this pick">{countdown(left)}</p>
            )}
            {before && draft.scheduledAt && <p className="display text-5xl tabular-nums">{countdown(new Date(draft.scheduledAt).getTime() - (now + skew))}</p>}
            {draft.status === "complete" && <Link href={`/leagues/${leagueId}`} className="btn btn-primary">Set your lineup</Link>}
            {props.isCommissioner && draft.status !== "complete" && (
              <div className="flex flex-wrap gap-2">
                {before && <button type="button" className="btn border-pit-line hover:bg-pit-2" disabled={action.pending} onClick={() => control("shuffle")}><Shuffle className="size-4" aria-hidden />Shuffle order</button>}
                {before && <button type="button" className="btn btn-primary" disabled={action.pending || teams.length < 2} onClick={() => control("start")}><Play className="size-4" aria-hidden />Start draft</button>}
                {draft.status === "live" && <button type="button" className="btn border-pit-line hover:bg-pit-2" disabled={action.pending} onClick={() => control("autopick")}><Zap className="size-4" aria-hidden />{myTurn ? "Auto-pick for me" : "Auto-pick for them"}</button>}
                {draft.status === "live" && <button type="button" className="btn border-pit-line hover:bg-pit-2" disabled={action.pending} onClick={() => control("pause")}><Pause className="size-4" aria-hidden />Pause</button>}
                {draft.status === "paused" && <button type="button" className="btn btn-primary" disabled={action.pending} onClick={() => control("resume")}><Play className="size-4" aria-hidden />Resume</button>}
              </div>
            )}
          </div>
        </div>
      </section>
      {(action.error || offline) && <p role="alert" className="bg-stop px-4 py-2 text-center font-semibold text-panel">{action.error ?? `${(offline as Error).message} Trying again…`}</p>}

      <div className="mx-auto max-w-6xl space-y-8 px-4 py-6">
        {before && teams.length < 2 && (
          <p className="panel p-4">You need at least two teams to draft. Send people your invite code: <strong className="tracking-wider">{props.inviteCode}</strong></p>
        )}

        {draft.status !== "complete" && (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_19rem]">
            <section aria-labelledby="available">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <h2 id="available" className="display text-3xl uppercase">Available drivers</h2>
                <label className="relative w-full sm:w-64">
                  <span className="sr-only">Search drivers</span>
                  <Search className="absolute left-3 top-3 size-4 text-muted" aria-hidden />
                  <input className="input pl-9" placeholder="Name, number or team" value={query} onChange={(e) => setQuery(e.target.value)} />
                </label>
              </div>
              <div className="panel mt-3 max-h-[36rem] overflow-auto">
                <table className="w-full">
                  <thead className="sticky top-0 z-10 bg-panel shadow-[0_1px_0_var(--line)]">
                    <tr><th className="th">Rank</th><th className="th">Driver</th><th className="th hidden text-right sm:table-cell">Points</th><th className="th hidden text-right sm:table-cell">Avg</th><th className="th hidden text-right md:table-cell">Wins</th><th className="th"><span className="sr-only">Actions</span></th></tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {available.map((d) => (
                      <tr key={d.id}>
                        <td className="td display text-xl text-muted">{d.rank}</td>
                        <td className="td"><span className="flex items-center gap-3"><CarNumber car={d.car} team={d.team} size="sm" /><span className="min-w-0"><span className="block font-bold">{d.name}</span><span className="block text-sm text-muted">{d.team}</span></span></span></td>
                        <td className="td hidden text-right sm:table-cell">{points(d.points)}</td>
                        <td className="td hidden text-right sm:table-cell">{d.avgFinish?.toFixed(1) ?? "–"}</td>
                        <td className="td hidden text-right md:table-cell">{d.wins}</td>
                        <td className="td text-right">
                          {myTurn ? (
                            <button type="button" className="btn btn-primary btn-sm" disabled={action.pending} onClick={() => action.run(() => pickAction(leagueId, draft.id, d.id), refresh)}>Draft<span className="sr-only"> {d.name}</span></button>
                          ) : queue.includes(d.id) ? (
                            <span className="text-sm text-muted">Queued</span>
                          ) : (
                            <button type="button" className="btn btn-quiet btn-sm" onClick={() => setQueue([...queue, d.id])}><ListPlus className="size-4" aria-hidden />Queue<span className="sr-only"> {d.name}</span></button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!available.length && <p className="p-4 text-muted">{query ? "No drivers match that search." : "No drivers yet. They appear once NASCAR data has loaded."}</p>}
              </div>
              <p className="mt-2 text-sm text-muted">Ranked by {props.statsSeason} NASCAR points.</p>
            </section>

            <aside className="space-y-6">
              <section aria-labelledby="queue">
                <h2 id="queue" className="display text-3xl uppercase">Your queue</h2>
                {queue.length === 0 ? <p className="mt-2 text-muted">Queue drivers you want. If your clock runs out, we draft the first one still available.</p> : (
                  <ol className="panel mt-3 divide-y divide-line">
                    {queue.map((id, i) => {
                      const d = byDriver.get(id);
                      return d && (
                        <li key={id} className="flex items-center gap-2.5 px-3 py-2">
                          <span className="w-4 text-sm text-muted tabular-nums">{i + 1}</span>
                          <CarNumber car={d.car} team={d.team} size="sm" />
                          <span className="min-w-0 flex-1 truncate font-semibold">{d.name}</span>
                          {i > 0 && <button type="button" className="text-sm font-semibold text-action" onClick={() => setQueue([id, ...queue.filter((q) => q !== id)])}>To top<span className="sr-only">: {d.name}</span></button>}
                          <button type="button" aria-label={`Remove ${d.name} from queue`} className="grid size-8 place-items-center rounded-md text-muted hover:text-ink" onClick={() => setQueue(queue.filter((q) => q !== id))}><X className="size-4" aria-hidden /></button>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </section>
              <section aria-labelledby="mine">
                <h2 id="mine" className="display text-3xl uppercase">Your team</h2>
                {mine.length === 0 ? <p className="mt-2 text-muted">Your picks will show up here.</p> : (
                  <ul className="panel mt-3 divide-y divide-line">
                    {mine.map((p) => { const d = byDriver.get(p.driverId); return d && <li key={p.pick} className="flex items-center gap-2.5 px-3 py-2"><CarNumber car={d.car} team={d.team} size="sm" /><span className="font-semibold">{d.name}</span></li>; })}
                  </ul>
                )}
              </section>
            </aside>
          </div>
        )}

        {draft.order.length > 0 ? (
          <section aria-labelledby="board">
            <h2 id="board" className="display mb-3 text-3xl uppercase">Draft board</h2>
            <div className="panel overflow-x-auto">
              <table className="w-full table-fixed" style={{ minWidth: `${draft.order.length * 8 + 4}rem` }}>
                <thead><tr><th className="th w-14">Rd</th>{draft.order.map((id) => { const t = teams.find((x) => x.id === id); return <th key={id} className={`th ${id === myTeamId ? "text-action" : ""}`}><span className="flex items-center gap-2">{t && <TeamBadge team={t} size="sm" />}<span className="truncate">{teamName(id)}</span></span></th>; })}</tr></thead>
                <tbody>
                  {Array.from({ length: draft.rounds }, (_, r) => (
                    <tr key={r} className="border-t border-line">
                      <td className="td display text-xl text-muted">{r + 1}</td>
                      {draft.order.map((id, col) => {
                        const n = draft.order.length;
                        const pick = r * n + (r % 2 === 0 ? col : n - 1 - col) + 1;
                        const made = draft.picks.find((p) => p.pick === pick);
                        const d = made && byDriver.get(made.driverId);
                        const current = !before && draft.status !== "complete" && pick === draft.currentPick && teamOnClock(draft.order, pick).teamId === id;
                        return (
                          <td key={id} className={`border-l border-line p-1.5 ${current ? "bg-you" : ""}`}>
                            {d ? <span className="flex min-w-0 items-center gap-2"><CarNumber car={d.car} team={d.team} size="sm" /><span className="min-w-0"><span className="block truncate text-sm font-semibold">{d.last}</span>{made.auto && <span className="block text-xs text-muted">Auto</span>}</span></span>
                              : <span className="px-1 text-sm text-muted">{current ? "On the clock" : pick}</span>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : (
          <section aria-labelledby="teams">
            <h2 id="teams" className="display text-3xl uppercase">Teams</h2>
            <p className="mt-1 text-muted">The order is set when the draft starts.</p>
            <ul className="panel mt-3 divide-y divide-line">{teams.map((t) => <li key={t.id} className="flex items-center gap-3 px-4 py-3"><TeamBadge team={t} /><span className="min-w-0"><strong className="block truncate">{t.name}</strong><span className="text-sm text-muted">{t.manager}</span></span></li>)}</ul>
          </section>
        )}
      </div>
    </>
  );
}
