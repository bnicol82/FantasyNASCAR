"use client";

import { ArrowRightLeft, ChevronDown, Lock, Warehouse } from "lucide-react";
import useSWR from "swr";
import { useState, type ReactNode } from "react";
import { swapGarageAction } from "@/app/actions";
import type { RaceView } from "@/lib/services/live";
import { ordinal, points } from "@/lib/format";
import { GARAGE_MESSAGES } from "@/lib/game/race-window";
import { DriverName, DriverPhoto, NumberPlate } from "./driver";
import { RaceBanner } from "./race-banner";
import { useAction } from "./use-action";

type Field = RaceView["field"][number];

const fetcher = async (url: string): Promise<RaceView> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "Live scoring is unavailable.");
  return res.json();
};

// Kept outside the hook so re-renders don't restart SWR's timer.
const pollEvery = (d: RaceView | undefined) => (d?.race.status === "final" ? 0 : 12_000);

function useRaceView(leagueId: string, initial: RaceView) {
  return useSWR(`/api/leagues/${leagueId}/live?race=${initial.race.id}`, fetcher, {
    fallbackData: initial,
    revalidateOnMount: initial.race.status !== "final",
    refreshInterval: pollEvery,
  });
}

function Banner({ view, garage, error, children }: { view: RaceView; garage: boolean; error?: Error; children?: ReactNode }) {
  return (
    <>
      <RaceBanner race={view.race} garage={garage} started>{children}</RaceBanner>
      {error && <p role="alert" className="bg-stop px-4 py-2 text-center font-semibold text-panel">{error.message} Showing the last update.</p>}
    </>
  );
}

const place = (d: Field) => (d.finish ? ordinal(d.finish) : "–");

function Lines({ driver }: { driver: Field }) {
  if (!driver.score.lines.length) return <p className="text-sm text-muted">No points yet</p>;
  return (
    <dl className="space-y-0.5 text-sm">
      {driver.score.lines.map((l) => (
        <div key={l.key} className="flex justify-between gap-3">
          <dt className="text-muted">{l.label}</dt>
          <dd className="font-semibold tabular-nums">{points(l.points)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Your lineup once the race has locked it, with garage swaps while they're allowed. */
export function RaceGarage({ leagueId, initial, usesGarage, picker }: { leagueId: string; initial: RaceView; usesGarage: boolean; picker: ReactNode }) {
  const { data, error, mutate } = useRaceView(leagueId, initial);
  const view = data ?? initial;
  const [incoming, setIncoming] = useState<number | null>(null);
  const swap = useAction();
  const byId = new Map(view.field.map((d) => [d.driverId, d]));
  const mine = view.myLineup;
  const open = view.garage.state === "open";
  const live = view.race.status === "live";

  const doSwap = (out: number) => {
    const inId = incoming!;
    // A refusal usually means the race moved on, so show where it is now either way.
    const refresh = () => { setIncoming(null); void mutate(); };
    swap.run(() => swapGarageAction(leagueId, view.race.id, out, inId), refresh, refresh);
  };

  const card = (id: number, garage: boolean) => {
    const d = byId.get(id);
    if (!d) return null;
    const choosing = incoming != null && !garage;
    return (
      <article key={id} className={`panel relative flex flex-col overflow-hidden ${incoming === id ? "ring-2 ring-action" : ""}`}>
        <DriverPhoto photo={d.photo} car={d.car} team={d.team} className={`aspect-square w-full ${garage ? "saturate-40" : ""}`} />
        {garage && <span className="absolute left-0 top-2 flex items-center gap-1 bg-pit px-2 py-1 text-sm font-semibold text-white"><Warehouse className="size-4" aria-hidden />Garage</span>}
        <div className="flex flex-1 flex-col gap-3 p-3">
          <div className="flex items-start justify-between gap-2">
            <DriverName first={d.first} last={d.last} />
            <NumberPlate car={d.car} team={d.team} size="sm" />
          </div>
          <div className="flex items-end justify-between">
            <p><span className="display text-3xl">{place(d)}</span><span className="block text-sm text-muted">{live ? "Running" : "Finish"}</span></p>
            <p className="text-right"><span className={`display text-3xl ${garage ? "text-muted" : ""}`}>{points(d.score.total)}</span><span className="block text-sm text-muted">{garage ? "Not counted" : "Points"}</span></p>
          </div>
          <Lines driver={d} />
          {choosing && (
            <button type="button" className="btn btn-primary btn-sm mt-auto w-full" disabled={swap.pending} onClick={() => doSwap(id)}>Take out {d.last}</button>
          )}
          {garage && open && incoming !== id && (
            <button type="button" className="btn btn-primary btn-sm mt-auto w-full" onClick={() => { setIncoming(id); swap.setError(null); }}><ArrowRightLeft className="size-4" aria-hidden />Swap in</button>
          )}
          {incoming === id && <button type="button" className="btn btn-quiet btn-sm mt-auto w-full" onClick={() => setIncoming(null)}>Cancel</button>}
          {garage && view.garage.state === "closed" && <p className="mt-auto flex items-center gap-1.5 text-sm text-muted"><Lock className="size-4" aria-hidden />Garage closed</p>}
        </div>
      </article>
    );
  };

  return (
    <>
      <Banner view={view} garage={usesGarage} error={error}>{picker}</Banner>
      <div className="mx-auto max-w-6xl px-4 py-6">
        {!mine ? (
          <div className="panel p-6">
            <h2 className="display text-3xl uppercase">No lineup for this race</h2>
            <p className="mt-2 text-muted">You didn&apos;t have a lineup in when this race locked, so it scores zero.</p>
          </div>
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <h2 className="display text-3xl uppercase">Your lineup</h2>
              <p className="display text-4xl">{points(view.myPoints)} <span className="text-2xl text-muted">{live ? "points if it ended now" : "points"}</span></p>
            </div>
            <div aria-live="polite">
              {incoming != null && <p className="mb-4 rounded-md bg-you px-3 py-2 font-semibold">Who should {byId.get(incoming)?.name} replace? They take over that driver&apos;s whole race, including points already earned.</p>}
              {swap.error && <p role="alert" className="mb-4 rounded-md border border-stop px-3 py-2 font-semibold text-stop">{swap.error}</p>}
              {usesGarage && view.garage.state === "unconfirmed" && <p className="mb-4 rounded-md border border-caution px-3 py-2 text-caution">{GARAGE_MESSAGES.unconfirmed}</p>}
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]">
              {mine.starters.map((id) => card(id, false))}
              {mine.garage.map((id) => card(id, true))}
            </div>
            {mine.auto && <p className="mt-3 text-muted">You didn&apos;t set a lineup for this race, so we filled one in.</p>}
          </>
        )}
      </div>
    </>
  );
}

/** Every team's score for one race beside the running order. */
export function Scoreboard({ leagueId, initial, teams, myTeamId, usesGarage, picker }: {
  leagueId: string; initial: RaceView; teams: Record<string, { name: string; manager: string }>; myTeamId: string; usesGarage: boolean; picker: ReactNode;
}) {
  const { data, error } = useRaceView(leagueId, initial);
  const view = data ?? initial;
  const byId = new Map(view.field.map((d) => [d.driverId, d]));
  const owner = new Map(view.teams.flatMap((t) => t.starters.map((d) => [d, t.teamId] as const)));
  const [openTeam, setOpenTeam] = useState<string | null>(myTeamId);
  const exclusive = new Set(view.teams.flatMap((t) => t.starters)).size === view.teams.flatMap((t) => t.starters).length;
  const row = (id: number, garage: boolean) => {
    const d = byId.get(id);
    if (!d) return null;
    return (
      <li key={id} className={`flex items-center gap-3 px-4 py-2 ${garage ? "text-muted" : ""}`}>
        <NumberPlate car={d.car} team={d.team} size="sm" />
        <span className="min-w-0 flex-1 truncate">{d.name}{garage && <span className="text-sm"> (garage)</span>}</span>
        <span className="w-12 text-right tabular-nums">{place(d)}</span>
        <span className="w-16 text-right font-bold tabular-nums">{points(d.score.total)}</span>
      </li>
    );
  };

  return (
    <>
      <Banner view={view} garage={usesGarage} error={error}>{picker}</Banner>
      <div className="mx-auto grid max-w-6xl grid-cols-1 gap-6 px-4 py-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <section aria-labelledby="teams">
          <h2 id="teams" className="display mb-3 text-3xl uppercase">{view.race.status === "live" ? "Live scores" : "Team scores"}</h2>
          <ol className="space-y-2">
            {view.teams.map((t, i) => {
              const open = openTeam === t.teamId;
              return (
                <li key={t.teamId} className={`panel overflow-hidden ${t.teamId === myTeamId ? "border-action" : ""}`}>
                  <button type="button" aria-expanded={open} onClick={() => setOpenTeam(open ? null : t.teamId)} className={`flex w-full items-center gap-3 px-4 py-3 text-left ${t.teamId === myTeamId ? "bg-you" : "hover:bg-inset"}`}>
                    <span className="display w-7 text-3xl text-muted">{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold">{teams[t.teamId]?.name}</span>
                      <span className="block truncate text-sm text-muted">{teams[t.teamId]?.manager}, {ordinal(t.seasonRank)} overall</span>
                    </span>
                    <span className="display text-3xl">{points(t.points)}</span>
                    <ChevronDown className={`size-5 text-muted ${open ? "rotate-180" : ""}`} aria-hidden />
                  </button>
                  {open && (
                    <div className="border-t border-line py-1">
                      {t.starters.length + t.garage.length === 0 ? <p className="px-4 py-3 text-muted">No lineup for this race.</p> : <ul>{t.starters.map((d) => row(d, false))}{t.garage.map((d) => row(d, true))}</ul>}
                      {t.swaps.map((s) => (
                        <p key={`${s.lap}-${s.in}`} className="px-4 py-1.5 text-sm text-muted"><ArrowRightLeft className="mr-1.5 inline size-3.5" aria-hidden />Lap {s.lap}: {byId.get(s.in)?.name} in for {byId.get(s.out)?.name}</p>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
        <section aria-labelledby="order">
          <h2 id="order" className="display mb-3 text-3xl uppercase">{view.race.status === "final" ? "Race results" : "Running order"}</h2>
          <div className="panel overflow-x-auto">
            <table className="w-full">
              <thead className="border-b border-line"><tr><th className="th">Pos</th><th className="th">Driver</th><th className="th text-right">Led</th><th className="th text-right">Points</th></tr></thead>
              <tbody className="divide-y divide-line">
                {view.field.map((d) => {
                  const team = exclusive ? owner.get(d.driverId) : undefined;
                  const isMine = view.myLineup?.starters.includes(d.driverId);
                  return (
                    <tr key={d.driverId} className={isMine ? "bg-you" : ""}>
                      <td className="td display text-xl">{d.finish ?? "–"}</td>
                      <td className="td"><span className="flex items-center gap-2.5"><NumberPlate car={d.car} team={d.team} size="sm" /><span className="min-w-0"><span className="block truncate font-semibold">{d.name}</span>{team && <span className="block truncate text-xs text-muted">{teams[team]?.name}</span>}</span></span></td>
                      <td className="td text-right">{d.lapsLed || "–"}</td>
                      <td className="td text-right font-bold">{points(d.score.total)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!view.field.length && <p className="mt-3 text-muted">The field appears here once NASCAR posts the entry list.</p>}
        </section>
      </div>
    </>
  );
}
