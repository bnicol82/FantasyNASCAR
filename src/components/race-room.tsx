"use client";

import { ArrowRightLeft, ChevronDown, Gavel, Lock, Warehouse } from "lucide-react";
import useSWR from "swr";
import { useState, type ReactNode } from "react";
import { swapGarageAction } from "@/app/actions";
import type { RaceView } from "@/lib/services/live";
import { ordinal, points, signed } from "@/lib/format";
import { GARAGE_MESSAGES } from "@/lib/game/race-window";
import { sideOf } from "@/lib/game/matchups";
import { CarNumber, DriverRow } from "./driver";
import { AVERAGE, AVERAGE_NOTE, MatchupStrip, verdict } from "./matchup";
import { RaceBanner } from "./race-banner";
import { TeamBadge, type BadgeTeam } from "./team-badge";
import { useAction } from "./use-action";

type Field = RaceView["field"][number];
type Teams = Record<string, BadgeTeam & { manager: string; catchphrase: string | null }>;

// POST, because each poll is what brings in new laps and settles the league. GET on the same address only reads.
const fetcher = async (url: string): Promise<RaceView> => {
  const res = await fetch(url, { method: "POST" });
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

/** Where a driver's points come from. */
function Lines({ driver }: { driver: Field }) {
  if (!driver.score.lines.length) return <p className="text-sm text-muted">No points yet</p>;
  return (
    <dl className="flex flex-wrap gap-x-4 gap-y-0.5 text-sm">
      {driver.score.lines.map((l) => (
        <div key={l.key} className="flex gap-1.5">
          <dt className="text-muted">{l.label}</dt>
          <dd className="font-semibold tabular-nums">{points(l.points)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Points the commissioner added or took away, with the reason they gave. */
const Adjustments = ({ list, className }: { list: RaceView["teams"][number]["adjustments"]; className: string }) =>
  list.map((a, i) => (
    <p key={i} className={`text-sm text-muted ${className}`}><Gavel className="mr-1.5 inline size-3.5" aria-hidden /><strong className="text-ink">{signed(a.points)}</strong> from the commissioner: {a.reason}</p>
  ));

function YourMatchup({ view, teams, myTeamId }: { view: RaceView; teams: Teams; myTeamId: string }) {
  const side = view.matchups.map((m) => sideOf(m, myTeamId)).find(Boolean);
  if (!side) return null;
  const note = (id: string) => view.teams.find((t) => t.teamId === id)?.note ?? "";
  const opponent = side.opponent ? teams[side.opponent] : undefined;
  return (
    <MatchupStrip
      you={{ team: teams[myTeamId] ?? null, note: note(myTeamId), points: side.points }}
      opponent={{ team: opponent ?? null, note: opponent ? note(opponent.id) : AVERAGE_NOTE, points: side.against }}
      result={verdict(side, view.race.status, true, "", opponent?.name ?? AVERAGE)}
    />
  );
}

/** Your lineup once the race has locked it, with garage swaps while they're allowed. */
export function RaceGarage({ leagueId, initial, teams, myTeamId, usesGarage, picker }: {
  leagueId: string; initial: RaceView; teams: Teams; myTeamId: string; usesGarage: boolean; picker: ReactNode;
}) {
  const { data, error, mutate } = useRaceView(leagueId, initial);
  const view = data ?? initial;
  const [incoming, setIncoming] = useState<number | null>(null);
  const swap = useAction();
  const byId = new Map(view.field.map((d) => [d.driverId, d]));
  const mine = view.myLineup;
  const me = view.teams.find((t) => t.teamId === myTeamId);
  const open = view.garage.state === "open";
  const live = view.race.status === "live";

  const doSwap = (out: number) => {
    const inId = incoming!;
    // A refusal usually means the race moved on, so show where it is now either way.
    const refresh = () => { setIncoming(null); void mutate(); };
    swap.run(() => swapGarageAction(leagueId, view.race.id, out, inId), refresh, refresh);
  };

  const row = (id: number, garage: boolean) => {
    const d = byId.get(id);
    if (!d) return null;
    const button =
      incoming != null && !garage ? <button type="button" className="btn btn-primary btn-sm" disabled={swap.pending} onClick={() => doSwap(id)}>Take out {d.last}</button>
      : incoming === id ? <button type="button" className="btn btn-quiet btn-sm" onClick={() => setIncoming(null)}>Cancel</button>
      : garage && open ? <button type="button" className="btn btn-primary btn-sm" onClick={() => { setIncoming(id); swap.setError(null); }}><ArrowRightLeft className="size-4" aria-hidden />Swap in</button>
      : garage && view.garage.state === "closed" ? <p className="flex items-center gap-1.5 text-sm text-muted"><Lock className="size-4" aria-hidden />Garage closed</p>
      : null;
    return (
      <li key={id} className={`px-3 py-3 sm:px-4 ${incoming === id ? "bg-you" : ""}`}>
        <DriverRow driver={d} dim={garage} detail={live ? "Running" : "Finished"}>
          <p className="w-12 text-right"><span className="display text-3xl">{place(d)}</span></p>
          <p className="w-20 text-right"><span className={`display text-3xl ${garage ? "text-muted" : ""}`}>{points(d.score.total)}</span><span className="block text-sm text-muted">{garage ? "Not counted" : "Points"}</span></p>
        </DriverRow>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2"><Lines driver={d} />{button && <div className="ml-auto">{button}</div>}</div>
      </li>
    );
  };

  return (
    <>
      <Banner view={view} garage={usesGarage} error={error}>{picker}</Banner>
      <YourMatchup view={view} teams={teams} myTeamId={myTeamId} />
      <div className="mx-auto max-w-6xl px-4 py-6">
        {!mine ? (
          <div className="panel p-6">
            <h2 className="display text-3xl uppercase">{me && !me.counts ? "Your season is over" : "No lineup for this race"}</h2>
            <p className="mt-2 text-muted">{me && !me.counts ? `${me.note}. You can still follow along on the Scores tab.` : "You didn't have a lineup in when this race locked, so it scores zero."}</p>
            <Adjustments list={me?.adjustments ?? []} className="mt-2" />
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
            <ol className="panel divide-y divide-line overflow-hidden">{mine.starters.map((id) => row(id, false))}</ol>
            {mine.garage.length > 0 && (
              <>
                <h3 className="mt-6 mb-3 flex items-center gap-2 text-2xl"><Warehouse className="size-6" aria-hidden /><span className="display uppercase">Garage</span></h3>
                <ol className="panel divide-y divide-line overflow-hidden">{mine.garage.map((id) => row(id, true))}</ol>
              </>
            )}
            <Adjustments list={me?.adjustments ?? []} className="mt-3" />
            {mine.auto && <p className="mt-3 text-muted">You didn&apos;t set a lineup for this race, so we filled one in.</p>}
          </>
        )}
      </div>
    </>
  );
}

/** Every team's score for one race beside the running order. */
export function Scoreboard({ leagueId, initial, teams, myTeamId, usesGarage, picker }: {
  leagueId: string; initial: RaceView; teams: Teams; myTeamId: string; usesGarage: boolean; picker: ReactNode;
}) {
  const { data, error } = useRaceView(leagueId, initial);
  const view = data ?? initial;
  const byId = new Map(view.field.map((d) => [d.driverId, d]));
  const owner = new Map(view.teams.flatMap((t) => t.starters.map((d) => [d, t.teamId] as const)));
  const mine = view.matchups.find((m) => sideOf(m, myTeamId));
  const others = view.matchups.filter((m) => m !== mine);
  const [open, setOpen] = useState(new Set<string | null>(mine ? [mine.a, mine.b] : [myTeamId]));
  const toggle = (id: string) => setOpen((all) => { const next = new Set(all); if (!next.delete(id)) next.add(id); return next; });
  const exclusive = new Set(view.teams.flatMap((t) => t.starters)).size === view.teams.flatMap((t) => t.starters).length;
  const row = (id: number, garage: boolean) => {
    const d = byId.get(id);
    return d && (
      <li key={id} className="px-4 py-2">
        <DriverRow driver={d} size="sm" dim={garage} detail={garage ? "Garage, not counted" : d.team}>
          <span className="w-10 text-right tabular-nums">{place(d)}</span>
          <span className={`display w-14 text-right text-2xl ${garage ? "text-muted" : ""}`}>{points(d.score.total)}</span>
        </DriverRow>
      </li>
    );
  };

  /** A team's score, opening to show who they ran. */
  const teamRow = (t: RaceView["teams"][number], lead: ReactNode = null) => {
    const team = teams[t.teamId]!;
    const shown = open.has(t.teamId);
    return (
      <>
        <button type="button" aria-expanded={shown} onClick={() => toggle(t.teamId)} className={`flex w-full items-center gap-3 px-4 py-3 text-left ${t.teamId === myTeamId ? "bg-you" : "hover:bg-inset"}`}>
          {lead}
          <TeamBadge team={team} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-bold">{team.name}</span>
            <span className="block truncate text-sm text-muted">{team.manager}, <span className={t.risk ? "font-semibold text-stop" : ""}>{t.note}</span></span>
          </span>
          <span className="display text-3xl">{points(t.points)}</span>
          <ChevronDown className={`size-5 shrink-0 text-muted ${shown ? "rotate-180" : ""}`} aria-hidden />
        </button>
        {shown && (
          <div className="border-t border-line">
            {t.starters.length + t.garage.length === 0 ? <p className="px-4 py-3 text-muted">No lineup for this race.</p> : <ul className="divide-y divide-line">{t.starters.map((d) => row(d, false))}{t.garage.map((d) => row(d, true))}</ul>}
            {t.swaps.map((s) => (
              <p key={`${s.lap}-${s.in}`} className="border-t border-line px-4 py-2 text-sm text-muted"><ArrowRightLeft className="mr-1.5 inline size-3.5" aria-hidden />Lap {s.lap}: {byId.get(s.in)?.name} in for {byId.get(s.out)?.name}</p>
            ))}
            <Adjustments list={t.adjustments} className="border-t border-line px-4 py-2" />
          </div>
        )}
      </>
    );
  };
  /** Both sides of a matchup. Yours gets the full width, so the two lineups can sit side by side. */
  const matchup = (m: RaceView["matchups"][number], wide: boolean) => {
    const ids = m.b === myTeamId ? [m.b, m.a] : [m.a, m.b];
    const name = (id: string | null | undefined) => (id ? (teams[id]?.name ?? "") : AVERAGE);
    return (
      <div className={`panel overflow-hidden ${wide ? "border-action" : ""}`}>
        <p className={`border-b border-line px-4 py-2 font-semibold ${wide ? "" : "text-sm"}`}>{verdict(sideOf(m, ids[0]!)!, view.race.status, wide, name(ids[0]), name(ids[1]))}</p>
        <div className={`grid divide-y divide-line ${wide ? "md:grid-cols-2 md:divide-x md:divide-y-0" : ""}`}>
          {ids.map((id) => {
            const t = view.teams.find((x) => x.teamId === id);
            return (
              <div key={id ?? "average"} className="min-w-0">
                {t ? teamRow(t) : (
                  <div className="flex items-center gap-3 px-4 py-3">
                    <span className="min-w-0 flex-1"><span className="block font-bold">{AVERAGE}</span><span className="block text-sm text-muted">{AVERAGE_NOTE}</span></span>
                    <span className="display text-3xl">{points(m.bPoints)}</span>
                    <span className="size-5" aria-hidden />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };
  const paired = new Set(view.matchups.flatMap((m) => [m.a, m.b]));
  // Leagues playing for total points have no matchups, so everyone is listed by score.
  const unpaired = view.teams.filter((t) => !paired.has(t.teamId));
  const list = (rows: RaceView["teams"], ranked: boolean) => (
    <ol className="space-y-2">
      {rows.map((t, i) => (
        <li key={t.teamId} className={`panel overflow-hidden ${t.teamId === myTeamId ? "border-action" : ""}`}>
          {teamRow(t, ranked ? <span className="display w-6 text-3xl text-muted">{i + 1}</span> : null)}
        </li>
      ))}
    </ol>
  );
  const counting = unpaired.filter((t) => t.counts);
  const out = unpaired.filter((t) => !t.counts);

  return (
    <>
      <Banner view={view} garage={usesGarage} error={error}>{picker}</Banner>
      {mine && (
        <section className="mx-auto max-w-6xl px-4 pt-6" aria-labelledby="mine">
          <h2 id="mine" className="display mb-3 text-3xl uppercase">Your matchup</h2>
          {matchup(mine, true)}
        </section>
      )}
      <div className="mx-auto grid max-w-6xl grid-cols-1 gap-6 px-4 py-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <section aria-labelledby="teams">
          <h2 id="teams" className="display mb-3 text-3xl uppercase">{others.length ? (mine ? "Other matchups" : "Matchups") : view.race.status === "live" ? "Live scores" : "Team scores"}</h2>
          {view.chop && <p className="mb-3 text-muted">{view.chop}</p>}
          {others.length > 0 && <ul className="space-y-3">{others.map((m) => <li key={m.a}>{matchup(m, false)}</li>)}</ul>}
          {view.matchups.length > 0 && unpaired.length > 0 && <h3 className="mt-6 mb-2 font-bold">Not matched up for this race</h3>}
          {list(counting, !view.matchups.length)}
          {out.length > 0 && <h3 className="mt-6 mb-2 font-bold">{view.outLabel}</h3>}
          {list(out, false)}
          {!others.length && !unpaired.length && <p className="text-muted">Yours is the only matchup in this league.</p>}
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
                      <td className="td"><span className="flex items-center gap-2.5"><CarNumber car={d.car} team={d.team} size="sm" /><span className="min-w-0"><span className="block truncate font-semibold">{d.name}</span>{team && <span className="block truncate text-xs text-muted">{teams[team]?.name}</span>}</span></span></td>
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
