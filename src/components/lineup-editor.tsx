"use client";

import { ArrowDown, ArrowUp, ArrowUpDown, Plus, Search, Warehouse, X } from "lucide-react";
import { useMemo, useState } from "react";
import { saveLineupAction } from "@/app/actions";
import { lateChanges, type Lineup } from "@/lib/game/lineup";
import { formatOdds, oddsChance } from "@/lib/game/odds";
import type { LateRules } from "@/lib/game/settings";
import { DriverRow } from "./driver";
import { OddsPanel } from "./odds-panel";
import { useAction } from "./use-action";

export type LineupDriver = {
  id: number; first: string; last: string; name: string; photo: string | null; car: string; team: string | null;
  avgFinish: number | null; points: number; top10: number; starts: number; recent: number[];
  /** Null without a limit, and for full-time drivers. */
  startsLeft: number | null;
  fullTime: boolean;
  entered: boolean;
  /** American odds to win this race. */
  odds: number | null;
};

type Slots = { starters: (number | null)[]; garage: (number | null)[] };
type Spot = { area: "starters" | "garage"; index: number };

const pad = (ids: number[], size: number) => Array.from({ length: size }, (_, i) => ids[i] ?? null);
const filled = (ids: (number | null)[]) => ids.filter((d): d is number => d != null);

type Sort = {
  label: string;
  value: (d: LineupDriver) => number | string | null;
  /** The two ways to run, the usual one first. */
  ways: [{ up: boolean; label: string }, { up: boolean; label: string }];
};
const HIGH = { up: false, label: "High to low" };
const LOW = { up: true, label: "Low to high" };
const SORTS: Record<"points" | "avg" | "odds" | "starts" | "name", Sort> = {
  points: { label: "Season points", value: (d) => d.points, ways: [HIGH, LOW] },
  avg: { label: "Average finish", value: (d) => d.avgFinish, ways: [LOW, HIGH] },
  odds: { label: "Vegas odds", value: (d) => (d.odds == null ? null : oddsChance(d.odds)), ways: [{ up: false, label: "Favorites first" }, { up: true, label: "Longshots first" }] },
  starts: { label: "Starts", value: (d) => d.startsLeft ?? Infinity, ways: [HIGH, LOW] },
  name: { label: "Name", value: (d) => d.last, ways: [{ up: true, label: "A to Z" }, { up: false, label: "Z to A" }] },
};
const compare = ({ value }: Sort, up: boolean) => (a: LineupDriver, b: LineupDriver) => {
  const [x, y] = [value(a), value(b)];
  // Drivers with nothing to sort by go last either way.
  if (x == null || y == null) return Number(x == null) - Number(y == null) || b.points - a.points;
  if (x === y) return b.points - a.points;
  const order = typeof x === "string" ? x.localeCompare(String(y)) : x < Number(y) ? -1 : 1;
  return up ? order : -order;
};

export function LineupEditor(props: {
  leagueId: string;
  raceId: number;
  starterSlots: number;
  garageSlots: number;
  startCap: number | null;
  drivers: LineupDriver[];
  initial: { starters: number[]; garage: number[] };
  auto: boolean;
  /** Set once qualifying has started, in leagues that lock then. */
  late: { before: Lineup; rules: LateRules } | null;
  /** Drafted leagues list only the manager's own drivers. */
  ownedOnly: boolean;
  /** Set before the season's first result, when the numbers shown are last season's. */
  oldStats: number | null;
  /** When this race's odds were added, or null without any. */
  oddsAt: string | null;
  canEditOdds: boolean;
}) {
  const { drivers, startCap, late } = props;
  /** Whether a driver from outside the lineup can go in a spot. */
  const openTo = (area: Spot["area"]) => !late || (late.rules.changes > 0 && late.rules.from === "any") || (area === "garage" && late.rules.garageOpen);
  const canTrade = props.garageSlots > 0 && (!late || late.rules.changes > 0);
  const byId = useMemo(() => new Map(drivers.map((d) => [d.id, d])), [drivers]);
  const saved: Slots = useMemo(
    () => ({ starters: pad(props.initial.starters, props.starterSlots), garage: pad(props.initial.garage, props.garageSlots) }),
    [props.initial, props.starterSlots, props.garageSlots],
  );
  const [slots, setSlots] = useState(saved);
  // Start over when the stored lineup really changes, but not when the page just refreshes around unsaved edits.
  const [stored, setStored] = useState(saved);
  if (JSON.stringify(stored) !== JSON.stringify(saved)) {
    setStored(saved);
    setSlots(saved);
  }
  const [active, setActive] = useState<Spot | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSortKey] = useState<keyof typeof SORTS>("points");
  const [flipped, setFlipped] = useState(false);
  const setSort = (key: keyof typeof SORTS) => { setSortKey(key); setFlipped(false); };
  const way = SORTS[sort].ways[flipped ? 1 : 0];
  const [justSaved, setJustSaved] = useState(false);
  const { pending, error, setError, run } = useAction();

  const used = new Set([...filled(slots.starters), ...filled(slots.garage)]);
  const dirty = JSON.stringify(slots) !== JSON.stringify(saved);

  const lateCheck = late && lateChanges(late.before, { starters: filled(slots.starters), garage: filled(slots.garage) }, late.rules);

  const change = (next: Slots) => { setSlots(next); setError(null); setJustSaved(false); };
  const put = (spot: Spot, id: number | null) =>
    change({ ...slots, [spot.area]: slots[spot.area].map((d, i) => (i === spot.index ? id : d)) });
  const nextOpen = (): Spot | null => {
    for (const area of ["starters", "garage"] as const) {
      const index = slots[area].indexOf(null);
      if (index >= 0 && openTo(area)) return { area, index };
    }
    return null;
  };
  const target = active && slots[active.area][active.index] == null ? active : nextOpen();
  const add = (id: number) => { if (target) { put(target, id); setActive(null); } };
  /** Before the race a starter and a garage driver can trade places freely. */
  const trade = (from: Spot) => {
    const to: Spot = from.area === "starters" ? { area: "garage", index: Math.max(0, slots.garage.indexOf(null)) } : { area: "starters", index: Math.max(0, slots.starters.indexOf(null)) };
    const next: Slots = { starters: [...slots.starters], garage: [...slots.garage] };
    const a = next[from.area][from.index]!;
    next[from.area][from.index] = next[to.area][to.index]!;
    next[to.area][to.index] = a;
    change(next);
  };
  const save = () =>
    run(() => saveLineupAction(props.leagueId, props.raceId, { starters: filled(slots.starters), garage: filled(slots.garage) }), () => setJustSaved(true));

  const list = drivers
    .filter((d) => !used.has(d.id) && `${d.name} ${d.car} ${d.team ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()))
    .sort(compare(SORTS[sort], way.up));
  const hasOdds = props.oddsAt != null;
  const openStarters = slots.starters.filter((d) => d == null).length;

  /** What a phone has room for. Wider screens get columns instead. */
  const brief = (d: LineupDriver) => (
    <span className="lg:hidden">
      {[d.fullTime ? "Full-time" : d.startsLeft != null && (startCap === 1 ? (d.startsLeft ? "Not used yet" : "Already used") : `${d.startsLeft} of ${startCap} left`), d.avgFinish != null ? `avg ${d.avgFinish.toFixed(1)}` : "no starts yet"].filter(Boolean).join(", ")}
    </span>
  );
  const stats = (d: LineupDriver) => (
    <>
      {hasOdds && <Stat label="Odds" value={d.odds == null ? "–" : formatOdds(d.odds)} always />}
      <Stat label="Points" value={d.points} />
      <Stat label="Avg finish" value={d.avgFinish?.toFixed(1) ?? "–"} />
      <Stat label="Last 3" value={d.recent.slice(0, 3).join(", ") || "–"} />
      <Stat label={d.fullTime ? "Every race" : d.startsLeft != null ? (startCap === 1 ? "This season" : "Starts left") : "Top 10s"} value={d.fullTime ? "Full-time" : d.startsLeft != null ? (startCap === 1 ? (d.startsLeft ? "Not used" : "Used") : `${d.startsLeft} of ${startCap}`) : d.top10} />
    </>
  );
  const team = (d: LineupDriver) => (d.entered ? <span className="hidden lg:inline">{d.team ?? "Independent"}</span> : <span className="block font-semibold text-caution lg:inline">Not on the entry list</span>);

  const row = (spot: Spot) => {
    const id = slots[spot.area][spot.index];
    const d = id != null ? byId.get(id) : undefined;
    const garage = spot.area === "garage";
    if (id == null || !d) {
      const open = openTo(spot.area);
      const on = target?.area === spot.area && target.index === spot.index;
      const label = garage ? "Garage" : `Starter ${spot.index + 1}`;
      return (
        <li key={spot.index}>
          <button type="button" disabled={!open} onClick={() => setActive(spot)} aria-pressed={on} aria-label={`Fill ${label.toLowerCase()}`} className={`flex w-full items-center gap-2.5 px-3 py-2.5 text-left sm:gap-3 sm:px-4 ${on ? "bg-you" : "text-muted hover:bg-inset hover:text-ink"}`}>
            <span className={`grid size-14 shrink-0 place-items-center rounded-md border-2 border-dashed sm:size-16 ${on ? "border-action text-action" : "border-line"}`}>{garage ? <Warehouse className="size-6" aria-hidden /> : <Plus className="size-6" aria-hidden />}</span>
            <span><span className="block font-semibold">{label}</span><span className="block text-sm text-muted">{id != null ? "Driver unavailable" : on ? "Pick a driver below" : open ? "Empty" : "Empty, locked at qualifying"}</span></span>
          </button>
        </li>
      );
    }
    const Move = garage ? ArrowUp : ArrowDown;
    return (
      <li key={spot.index} className="px-3 py-2.5 sm:px-4">
        <DriverRow driver={d} dim={garage} detail={<>{brief(d)}{team(d)}</>}>
          {stats(d)}
          <div className="flex justify-end gap-1.5 lg:w-36">
            {canTrade && (
              <button type="button" onClick={() => trade(spot)} aria-label={`Move ${d.name} to ${garage ? "starters" : "the garage"}`} className="btn btn-quiet btn-sm min-h-10 min-w-10 px-2 sm:min-h-8">
                <Move className="size-4" aria-hidden /><span className="hidden sm:inline">{garage ? "Start" : "Garage"}</span>
              </button>
            )}
            {openTo(spot.area) && <button type="button" onClick={() => put(spot, null)} aria-label={`Remove ${d.name}`} className="btn btn-quiet btn-sm min-h-10 min-w-10 px-2 sm:min-h-8 sm:min-w-8"><X className="size-4" aria-hidden /></button>}
          </div>
        </DriverRow>
      </li>
    );
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 pb-28">
      {late && <LateNote rules={late.rules} used={lateCheck!.used} garage={props.garageSlots > 0} />}
      {props.auto && !dirty && !late && (
        <p className="mb-4 rounded-md bg-you px-3 py-2">We filled in this lineup for you. Change anything you like before the race locks.</p>
      )}
      <section aria-labelledby="starters">
        <div className="mb-3 flex items-end justify-between gap-3">
          <h2 id="starters" className="display text-3xl uppercase">{props.starterSlots === 1 ? "Your driver" : "Starters"}</h2>
          {props.starterSlots > 1 && <p className="text-muted">{props.starterSlots - openStarters} of {props.starterSlots} set</p>}
        </div>
        <ol className="panel divide-y divide-line overflow-hidden">{slots.starters.map((_, index) => row({ area: "starters", index }))}</ol>
      </section>
      {props.garageSlots > 0 && (
        <section className="mt-6" aria-labelledby="garage">
          <h2 id="garage" className="display mb-3 text-3xl uppercase">Garage</h2>
          <ol className="panel divide-y divide-line overflow-hidden">{slots.garage.map((_, index) => row({ area: "garage", index }))}</ol>
          <p className="mt-2 max-w-prose text-muted">Garage drivers don&apos;t score. During the race you can swap one in for a starter, right up until stage 3 begins.</p>
        </section>
      )}

      {(openTo("starters") || (openTo("garage") && props.garageSlots > 0)) && <section className="mt-8" aria-labelledby="pool">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="pool" className="display text-3xl uppercase">{props.ownedOnly ? "Your bench" : "Available drivers"}</h2>
          {!props.ownedOnly && (
            <div className="flex w-full flex-wrap gap-2 sm:w-auto">
              <label className="relative w-full min-w-0 sm:w-auto sm:flex-1">
                <span className="sr-only">Search drivers</span>
                <Search className="absolute left-3 top-3 size-4 text-muted" aria-hidden />
                <input className="input pl-9" placeholder="Name, number or team" value={query} onChange={(e) => setQuery(e.target.value)} />
              </label>
              <label className="min-w-0 flex-1 sm:flex-none">
                <span className="sr-only">Sort by</span>
                <select className="input" value={sort} onChange={(e) => setSort(e.target.value as keyof typeof SORTS)}>
                  {Object.entries(SORTS).filter(([k]) => k !== "starts" || startCap != null).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
                </select>
              </label>
              <button type="button" className="btn btn-quiet shrink-0" onClick={() => setFlipped(!flipped)} aria-label={`${way.label}. Reverse the order`}><ArrowUpDown className="size-4" aria-hidden />{way.label}</button>
            </div>
          )}
        </div>
        {props.oldStats && <p className="mt-2 text-sm text-muted">Stats are from {props.oldStats} until this season&apos;s first results.</p>}
        {!props.ownedOnly && (hasOdds || sort === "odds") && (
          <OddsPanel leagueId={props.leagueId} raceId={props.raceId} updatedAt={props.oddsAt} canEdit={props.canEditOdds} drivers={drivers} onSaved={() => setSort("odds")} />
        )}
        <ul className="panel mt-3 divide-y divide-line">
          {list.length === 0 && (
            <li className="p-4 text-muted">
              {query ? "No drivers match that search." : props.ownedOnly ? (drivers.length ? "Everyone on your team is in the lineup." : "Your drivers show up here after the draft.") : "No drivers yet. They appear once NASCAR data has loaded."}
            </li>
          )}
          {list.map((d) => {
            const spent = d.startsLeft === 0;
            return (
              <li key={d.id} className={`px-3 py-2.5 sm:px-4 ${spent || !d.entered ? "text-muted" : ""}`}>
                <DriverRow driver={d} dim={spent || !d.entered} detail={<>{brief(d)}{team(d)}</>}>
                  {stats(d)}
                  <div className="flex justify-end lg:w-36">
                    <button type="button" className="btn btn-quiet btn-sm min-h-10 sm:min-h-8" disabled={!target || spent} onClick={() => add(d.id)} aria-label={`Add ${d.name}`}><Plus className="size-4" aria-hidden />Add</button>
                  </div>
                </DriverRow>
              </li>
            );
          })}
        </ul>
      </section>}

      {(dirty || pending || error || justSaved) && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-panel">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
            <p role={error || lateCheck?.problem ? "alert" : "status"} className={error || lateCheck?.problem ? "font-semibold text-stop" : "text-muted"}>
              {error ?? lateCheck?.problem ?? (justSaved && !dirty ? "Lineup saved." : openStarters ? `Unsaved changes. ${openStarters} starter ${openStarters === 1 ? "spot is" : "spots are"} still empty.` : "Unsaved changes.")}
            </p>
            {dirty && (
              <div className="flex gap-2">
                <button type="button" className="btn btn-quiet" disabled={pending} onClick={() => change(saved)}>Undo</button>
                <button type="button" className="btn btn-primary" disabled={pending || !!lateCheck?.problem} onClick={save}>{pending ? "Saving…" : "Save lineup"}</button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, always = false }: { label: string; value: string | number; /** Shown on phones too. */ always?: boolean }) {
  return (
    <div className={`shrink-0 text-right lg:w-20 ${always ? "" : "hidden lg:block"}`}>
      <p className="font-semibold tabular-nums">{value}</p>
      <p className="text-xs text-muted">{label}</p>
    </div>
  );
}

function LateNote({ rules, used, garage }: { rules: LateRules; used: number; garage: boolean }) {
  return (
    <p className="mb-4 rounded-md bg-you px-3 py-2">
      <strong>Qualifying has started.</strong>{" "}
      {rules.changes === 0 && !rules.garageOpen && `Lineups are locked.${garage ? " Once the race starts, you can still swap in your garage driver." : ""}`}
      {rules.changes > 0 && <>You can change {rules.changes === 1 ? "one driver" : `${rules.changes} drivers`} before the race{rules.from === "garage" && ", using the garage you had when it started"}. {used} of {rules.changes} used.</>}
      {rules.garageOpen && ` ${rules.changes > 0 ? "Your" : "Your starters are locked, but your"} garage stays open until the green flag.`}
    </p>
  );
}
