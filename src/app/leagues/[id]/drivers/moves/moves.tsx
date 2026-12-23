"use client";

import { ArrowLeftRight, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { cancelBidAction, offerTradeAction, tradeAction } from "@/app/actions";
import { DriverRow, type RowDriver } from "@/components/driver";
import { TeamBadge, type BadgeTeam } from "@/components/team-badge";
import { LocalTime } from "@/components/time";
import { useAction } from "@/components/use-action";
import { ordinal, plural, points } from "@/lib/format";
import type { BidOutcome, PlacedBid } from "@/lib/game/waivers";
import type { TradeStatus } from "@/lib/db/schema";

export type MoveDriver = RowDriver & { id: number; rank: number };
export type TradeView = { id: string; from: string; to: string; gives: number[]; gets: number[]; note: string | null; status: TradeStatus; at: string };
type Side = BadgeTeam & { drivers: number[] };
type Shared = { leagueId: string; myTeamId: string; teams: Side[]; drivers: Record<number, MoveDriver> };

const driverOf = (drivers: Shared["drivers"], id: number): MoveDriver => drivers[id] ?? { id, name: `Driver ${id}`, first: "", last: `Driver ${id}`, photo: null, car: "", team: null, rank: 999 };
const Alert = ({ children }: { children: string | null }) => children && <p role="alert" className="mt-2 font-semibold text-stop">{children}</p>;

/** Who gets whom, one team above the other on phones. */
function Deal({ trade: t, teams, drivers, myTeamId }: { trade: TradeView } & Omit<Shared, "leagueId">) {
  // Read it from the manager's own side when they're in it.
  const sides = [{ id: t.to, gets: t.gives }, { id: t.from, gets: t.gets }].sort((a, b) => Number(b.id === myTeamId) - Number(a.id === myTeamId));
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {sides.map((s) => {
        const team = teams.find((x) => x.id === s.id);
        return (
          <div key={s.id} className="min-w-0">
            <p className="flex items-center gap-2 font-bold">{team && <TeamBadge team={team} size="sm" />}<span className="truncate">{s.id === myTeamId ? "You get" : `${team?.name ?? "A team that left"} gets`}</span></p>
            <ul className="mt-2 space-y-2">{s.gets.map((id) => { const d = driverOf(drivers, id); return <li key={id}><DriverRow driver={d} size="sm" detail={d.rank < 999 ? `${ordinal(d.rank)} in points` : d.team} /></li>; })}</ul>
          </div>
        );
      })}
    </div>
  );
}

/** Trades that are waiting on someone. */
export function TradeInbox({ trades, isCommissioner, ...shared }: Shared & { trades: TradeView[]; isCommissioner: boolean }) {
  const { leagueId, myTeamId, teams } = shared;
  const { pending, error, run } = useAction();
  const [acting, setActing] = useState<string | null>(null);
  const name = (id: string) => teams.find((t) => t.id === id)?.name ?? "A team";
  const act = (id: string, what: Parameters<typeof tradeAction>[2]) => { setActing(id); run(() => tradeAction(leagueId, id, what)); };
  const waiting = trades.filter((t) => t.status === "open" || t.status === "accepted");
  // Whatever needs this person first.
  const needsMe = (t: TradeView) => (t.status === "open" ? t.to === myTeamId : isCommissioner);
  waiting.sort((a, b) => Number(needsMe(b)) - Number(needsMe(a)));
  if (!waiting.length) return null;
  return (
    <section aria-labelledby="waiting">
      <h3 id="waiting" className="display mb-3 text-2xl uppercase">Waiting for an answer</h3>
      <ul className="grid gap-3 lg:grid-cols-2">
        {waiting.map((t) => (
          <li key={t.id} className={`panel min-w-0 p-4 ${needsMe(t) ? "border-action" : ""}`}>
            <p className="mb-3 font-semibold">
              {t.status === "accepted" ? (isCommissioner ? `${name(t.from)} and ${name(t.to)} agreed. Approve it?` : `${name(t.from)} and ${name(t.to)} agreed. The commissioner has to approve it.`)
                : t.to === myTeamId ? `${name(t.from)} offered you a trade` : `You offered ${name(t.to)} a trade`}
            </p>
            <Deal trade={t} {...shared} />
            {t.note && t.status === "open" && <p className="mt-3 wrap-anywhere text-muted italic">&ldquo;{t.note}&rdquo;</p>}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {t.status === "accepted" ? isCommissioner && (
                <>
                  <button type="button" className="btn btn-primary" disabled={pending} onClick={() => act(t.id, "approve")}>Approve</button>
                  <button type="button" className="btn btn-danger" disabled={pending} onClick={() => act(t.id, "veto")}>Turn down</button>
                </>
              ) : t.to === myTeamId ? (
                <>
                  <button type="button" className="btn btn-primary" disabled={pending} onClick={() => act(t.id, "accept")}>Accept</button>
                  <button type="button" className="btn btn-quiet" disabled={pending} onClick={() => act(t.id, "decline")}>Decline</button>
                </>
              ) : <button type="button" className="btn btn-quiet" disabled={pending} onClick={() => act(t.id, "cancel")}>Take back</button>}
            </div>
            {acting === t.id && <Alert>{error}</Alert>}
          </li>
        ))}
      </ul>
      {!waiting.some((t) => t.id === acting) && <Alert>{error}</Alert>}
    </section>
  );
}

function PickList({ title, ids, drivers, picked, onToggle }: { title: string; ids: number[]; drivers: Shared["drivers"]; picked: Set<number>; onToggle: (id: number) => void }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 font-bold">{title}</legend>
      {ids.length === 0 ? <p className="text-muted">No drivers.</p> : (
        <ul className="divide-y divide-line rounded-md border border-line">
          {ids.map((id) => {
            const d = driverOf(drivers, id);
            return (
              <li key={id}>
                <label className={`block px-3 py-2 has-focus-visible:outline-2 ${picked.has(id) ? "bg-you" : ""}`}>
                  <DriverRow driver={d} size="sm" detail={d.rank < 999 ? `${ordinal(d.rank)} in points` : d.team}>
                    <input type="checkbox" className="size-5 shrink-0 accent-(--action)" checked={picked.has(id)} onChange={() => onToggle(id)} aria-label={d.name} />
                  </DriverRow>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </fieldset>
  );
}

export function ProposeTrade({ leagueId, myTeamId, teams, drivers, size, review, initial }: Shared & { size: number; review: boolean; initial: string }) {
  const [partner, setPartner] = useState(initial);
  const [gives, setGives] = useState(new Set<number>());
  const [gets, setGets] = useState(new Set<number>());
  const [note, setNote] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const { pending, error, setError, run } = useAction();
  const mine = teams.find((t) => t.id === myTeamId);
  const other = teams.find((t) => t.id === partner);
  const toggle = (set: Set<number>, id: number) => { const next = new Set(set); if (!next.delete(id)) next.add(id); return next; };
  const choose = (id: string) => { setPartner(id); setGets(new Set()); setSent(null); setError(null); };
  // Only drivers still on the two rosters, which may have changed since they were ticked.
  const giving = [...gives].filter((d) => mine?.drivers.includes(d));
  const getting = [...gets].filter((d) => other?.drivers.includes(d));
  const after = (side: Side | undefined, out: number, into: number) => (side?.drivers.length ?? 0) - out + into;
  const over = mine && after(mine, giving.length, getting.length) > size ? "You" : other && after(other, getting.length, giving.length) > size ? other.name : null;
  const submit = () => run(() => offerTradeAction(leagueId, { toTeamId: partner, gives: giving, gets: getting, note }), () => {
    setSent(other!.name); setGives(new Set()); setGets(new Set()); setNote(""); setPartner("");
  });
  return (
    <section aria-labelledby="propose">
      <h3 id="propose" className="display text-2xl uppercase">Offer a trade</h3>
      <p className="mt-1 mb-3 max-w-2xl text-muted">Only the two of you can see an offer. {review ? "If they accept, the commissioner has to approve it before anyone changes teams." : "If they accept, the drivers change teams right away."} Traded drivers come out of the lineups their old team had set.</p>
      {sent && <p role="status" className="mb-3 rounded-md bg-you px-3 py-2 font-semibold">Your offer to {sent} is on its way.</p>}
      <div className="panel p-4">
        <label className="block max-w-sm font-semibold">Trade with
          <select className="input mt-1 font-normal" value={partner} onChange={(e) => choose(e.target.value)}>
            <option value="">Choose a team</option>
            {teams.filter((t) => t.id !== myTeamId).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        {other && mine && (
          <>
            <div className="mt-4 grid gap-6 md:grid-cols-2">
              <PickList title="You give" ids={mine.drivers} drivers={drivers} picked={gives} onToggle={(id) => setGives((s) => toggle(s, id))} />
              <PickList title="You get" ids={other.drivers} drivers={drivers} picked={gets} onToggle={(id) => setGets((s) => toggle(s, id))} />
            </div>
            <label className="mt-4 block font-semibold">Note <span className="font-normal text-muted">(optional)</span>
              <input className="input mt-1 font-normal" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="button" className="btn btn-primary" disabled={pending || !giving.length || !getting.length || !!over} onClick={submit}><ArrowLeftRight className="size-4" aria-hidden />{pending ? "Sending…" : "Send offer"}</button>
              <p className={over ? "font-semibold text-stop" : "text-muted"}>
                {over ? `${over} would have too many drivers. The limit is ${size}.` : !giving.length || !getting.length ? "Pick at least one driver from each team." : `${plural(giving.length, "driver")} for ${getting.length}`}
              </p>
            </div>
            <Alert>{error}</Alert>
          </>
        )}
      </div>
    </section>
  );
}

const ENDED: Partial<Record<TradeStatus, string>> = { declined: "Declined", cancelled: "Taken back", vetoed: "Turned down by the commissioner", void: "Called off, because a driver or team in it is no longer available" };

export function TradeHistory({ trades, ...shared }: Shared & { trades: TradeView[] }) {
  const done = trades.filter((t) => t.status === "done");
  const ended = trades.filter((t) => ENDED[t.status]).slice(0, 5);
  const name = (id: string) => shared.teams.find((t) => t.id === id)?.name ?? "A team that left";
  const list = (ids: number[]) => ids.map((id) => driverOf(shared.drivers, id).name).join(", ");
  if (!done.length && !ended.length) return null;
  return (
    <div className="grid gap-8 lg:grid-cols-2">
      {done.length > 0 && (
        <section aria-labelledby="done">
          <h3 id="done" className="display mb-3 text-2xl uppercase">Completed trades</h3>
          <ul className="panel divide-y divide-line">
            {done.map((t) => <li key={t.id} className="px-4 py-3"><p><strong>{name(t.from)}</strong> got {list(t.gets)}. <strong>{name(t.to)}</strong> got {list(t.gives)}.</p><p className="text-sm text-muted"><LocalTime at={t.at} format="day" /></p></li>)}
          </ul>
        </section>
      )}
      {ended.length > 0 && (
        <section aria-labelledby="ended">
          <h3 id="ended" className="display mb-3 text-2xl uppercase">Offers that didn&apos;t happen</h3>
          <ul className="panel divide-y divide-line">
            {ended.map((t) => <li key={t.id} className="px-4 py-3"><p>{t.from === shared.myTeamId ? `You offered ${name(t.to)} ${list(t.gives)} for ${list(t.gets)}.` : `${name(t.from)} offered you ${list(t.gives)} for ${list(t.gets)}.`}</p><p className="text-sm text-muted">{ENDED[t.status]}</p></li>)}
          </ul>
        </section>
      )}
    </div>
  );
}

const OUTCOME: Record<BidOutcome, string> = { won: "Won", outbid: "Outbid", budget: "Not enough left in the budget", full: "No room on the roster", gone: "Driver was already taken", out: "Team is out" };

export function Bids({ leagueId, myTeamId, teams, drivers, playing, open, opensAt, left, budget, mine, results }: Shared & {
  playing: boolean; /** Free agents can be added right away. */ open: boolean; opensAt: string | null; left: number; budget: number; mine: PlacedBid[]; results: { at: string; bids: (PlacedBid & { outcome: BidOutcome })[] } | null;
}) {
  const { pending, error, run } = useAction();
  const find = <Link href={`/leagues/${leagueId}/drivers`} className="font-semibold text-action underline underline-offset-4">Drivers page</Link>;
  const when = opensAt ? <>They&apos;re opened <strong><LocalTime at={opensAt} /></strong>.</> : "They're opened after the next race.";
  return (
    <section aria-labelledby="bids">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
        <h3 id="bids" className="display text-2xl uppercase">Your bids</h3>
        {playing && <p><span className="display text-3xl">${points(left)}</span> <span className="text-muted">left of ${points(budget)}</span></p>}
      </div>
      <p className="mt-1 mb-3 max-w-2xl text-muted">
        {!playing ? "Your team has been chopped, so it can't bid anymore." : open ? <>No bidding right now. Drivers nobody owns are free to add from the {find} until the next race starts.</> : <>Bid on drivers nobody owns from the {find}. Nobody sees a bid until they&apos;re all opened together. {when}</>}
      </p>
      {playing && !open && (
        mine.length === 0 ? <p className="panel p-4 text-muted">You haven&apos;t placed any bids.</p> : (
          <ul className="panel divide-y divide-line">
            {mine.map((b) => (
              <li key={b.id} className="px-4 py-2.5">
                <DriverRow driver={driverOf(drivers, b.driverId)} size="sm" detail={b.dropId == null ? "Nobody dropped" : `Drops ${driverOf(drivers, b.dropId).name}`}>
                  <span className="display text-2xl">${points(b.amount)}</span>
                  <button type="button" className="btn btn-quiet btn-sm" disabled={pending} onClick={() => run(() => cancelBidAction(leagueId, b.id))} aria-label={`Take back your bid on ${driverOf(drivers, b.driverId).name}`}><X className="size-4" aria-hidden /></button>
                </DriverRow>
              </li>
            ))}
          </ul>
        )
      )}
      <Alert>{error}</Alert>
      {results && results.bids.length > 0 && (
        <div className="mt-6">
          <h3 className="display mb-3 text-2xl uppercase">Last results</h3>
          <div className="panel overflow-x-auto">
            <table className="w-full">
              <caption className="sr-only">Every bid from the last time they were opened</caption>
              <thead className="border-b border-line"><tr><th className="th">Driver</th><th className="th">Team</th><th className="th text-right">Bid</th><th className="th">Result</th></tr></thead>
              <tbody className="divide-y divide-line">
                {results.bids.map((b) => (
                  <tr key={b.id} className={b.teamId === myTeamId ? "bg-you" : ""}>
                    <td className="td font-semibold">{driverOf(drivers, b.driverId).name}</td>
                    <td className="td">{teams.find((t) => t.id === b.teamId)?.name}</td>
                    <td className="td text-right">${points(b.amount)}</td>
                    <td className={`td ${b.outcome === "won" ? "font-bold text-go" : "text-muted"}`}>{OUTCOME[b.outcome]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-sm text-muted">Opened <LocalTime at={results.at} />.</p>
        </div>
      )}
    </section>
  );
}
