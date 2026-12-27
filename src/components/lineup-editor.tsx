"use client";

import { ArrowDown, ArrowLeftRight, ArrowUp, ArrowUpDown, Plus, Search, Sparkles, Warehouse, X } from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { saveLineupAction } from "@/app/actions";
import { lateChanges, type Lineup } from "@/lib/game/lineup";
import { clear, compare, fillEmpty, filled, filterPool, pad, place, sameSpot, SORTS, targetSpot, trade, usable, type Area, type PoolDriver, type Slots, type SortKey, type Spot } from "@/lib/game/lineup-picker";
import { formatOdds } from "@/lib/game/odds";
import type { LateRules } from "@/lib/game/settings";
import { CarNumber, DriverRow } from "./driver";
import { OddsPanel } from "./odds-panel";
import { useAction } from "./use-action";

export type LineupDriver = PoolDriver & {
  first: string; photo: string | null; top10: number; starts: number; recent: number[];
};

/** A short bench doesn't need a search box. */
const SEARCH_FROM = 8;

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
  const openTo = (area: Area) => !late || (late.rules.changes > 0 && late.rules.from === "any") || (area === "garage" && late.rules.garageOpen);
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
  /** The spot the manager tapped. When it's filled, the next driver they pick takes it over. */
  const [picked, setPicked] = useState<Spot | null>(null);
  const [query, setQuery] = useState("");
  const [inRace, setInRace] = useState(true);
  const [hasStarts, setHasStarts] = useState(true);
  const [sort, setSortKey] = useState<SortKey>("points");
  const [flipped, setFlipped] = useState(false);
  const setSort = (key: SortKey) => { setSortKey(key); setFlipped(false); };
  const way = SORTS[sort].ways[flipped ? 1 : 0];
  const [justSaved, setJustSaved] = useState(false);
  const { pending, error, setError, run } = useAction();
  const pool = useRef<HTMLElement>(null);

  const used = new Set([...filled(slots.starters), ...filled(slots.garage)]);
  const dirty = JSON.stringify(slots) !== JSON.stringify(saved);

  const lateCheck = late && lateChanges(late.before, { starters: filled(slots.starters), garage: filled(slots.garage) }, late.rules);

  const change = (next: Slots) => { setSlots(next); setError(null); setJustSaved(false); };
  const target = targetSpot(slots, picked, openTo);
  const replacing = target && slots[target.area][target.index] != null ? byId.get(slots[target.area][target.index]!) : undefined;
  const add = (id: number) => { if (target) { change(place(slots, target, id)); setPicked(null); } };
  const pick = (spot: Spot) => {
    if (sameSpot(picked, spot)) return setPicked(null);
    setPicked(spot);
    // On a phone the list starts below the lineup, so bring it up when it's out of sight.
    const top = pool.current?.getBoundingClientRect().top;
    if (openTo(spot.area) && top != null && top > window.innerHeight * 0.6) pool.current!.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const save = () =>
    run(() => saveLineupAction(props.leagueId, props.raceId, { starters: filled(slots.starters), garage: filled(slots.garage) }), () => setJustSaved(true));

  const showSearch = !props.ownedOnly || drivers.length >= SEARCH_FROM;
  const anyOut = drivers.some((d) => !d.entered);
  const anySpent = startCap != null && drivers.some((d) => d.startsLeft === 0);
  const filter = { query: showSearch ? query : "", inRace: anyOut && inRace, hasStarts: anySpent && hasStarts };
  const list = filterPool(drivers, used, filter).sort(compare(SORTS[sort], way.up));
  const hidden = filterPool(drivers, used, { ...filter, inRace: false, hasStarts: false }).length - list.length;
  const hasOdds = props.oddsAt != null;
  const openStarters = slots.starters.filter((d) => d == null).length;
  const canFill = list.some(usable) && (["starters", "garage"] as const).some((a) => openTo(a) && slots[a].includes(null));
  const fill = () => { change(fillEmpty(slots, list, openTo)); setPicked(null); };
  const poolOpen = openTo("starters") || (openTo("garage") && props.garageSlots > 0);
  const spotName = (spot: Spot) =>
    spot.area === "garage" ? (props.garageSlots === 1 ? "your garage driver" : `garage spot ${spot.index + 1}`) : props.starterSlots === 1 ? "your driver" : `starter ${spot.index + 1}`;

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
    const on = sameSpot(target, spot);
    const open = openTo(spot.area);
    if (id == null || !d) {
      const label = garage ? "Garage" : props.starterSlots === 1 ? "Your driver" : `Starter ${spot.index + 1}`;
      return (
        <li key={spot.index}>
          <button type="button" disabled={!open} onClick={() => pick(spot)} aria-pressed={on} aria-label={`Fill ${spotName(spot)}`} className={`flex w-full items-center gap-2.5 px-3 py-2.5 text-left sm:gap-3 sm:px-4 ${on ? "bg-you" : "text-muted hover:bg-inset hover:text-ink"}`}>
            <span className={`grid size-14 shrink-0 place-items-center rounded-md border-2 border-dashed sm:size-16 ${on ? "border-action text-action" : "border-line"}`}>{garage ? <Warehouse className="size-6" aria-hidden /> : <Plus className="size-6" aria-hidden />}</span>
            <span><span className="block font-semibold">{label}</span><span className="block text-sm text-muted">{id != null ? "Driver unavailable" : on ? "Tap a driver below" : open ? "Empty" : "Empty, locked at qualifying"}</span></span>
          </button>
        </li>
      );
    }
    const Move = garage ? ArrowUp : ArrowDown;
    return (
      <li key={spot.index} className={`relative px-3 py-2.5 sm:px-4 ${on ? "bg-you" : open ? "hover:bg-inset" : ""}`}>
        {/* The whole row picks this driver to replace, so it's an easy target on a phone. */}
        {open && <button type="button" onClick={() => pick(spot)} aria-pressed={on} aria-label={on ? `Keep ${d.name}` : `Replace ${d.name}`} className="absolute inset-0" />}
        <DriverRow driver={d} dim={garage} detail={on ? <span className="font-semibold text-action">Tap a driver below to put in instead</span> : <>{brief(d)}{team(d)}</>}>
          {stats(d)}
          <div className="relative flex shrink-0 justify-end gap-1.5 lg:w-60">
            {open && (
              <button type="button" onClick={() => pick(spot)} aria-hidden tabIndex={-1} className={`btn btn-sm min-h-10 min-w-10 shrink-0 gap-1.5 px-2 sm:min-h-8 sm:w-24 ${on ? "btn-primary" : "btn-quiet"}`}>
                <ArrowLeftRight className="size-4 shrink-0" aria-hidden /><span className="hidden sm:inline">{on ? "Keep" : "Replace"}</span>
              </button>
            )}
            {canTrade && (
              <button type="button" onClick={() => change(trade(slots, spot))} aria-label={`Move ${d.name} to ${garage ? "starters" : "the garage"}`} className="btn btn-quiet btn-sm min-h-10 min-w-10 shrink-0 gap-1.5 px-2 sm:min-h-8 sm:w-22">
                <Move className="size-4 shrink-0" aria-hidden /><span className="hidden sm:inline">{garage ? "Start" : "Garage"}</span>
              </button>
            )}
            {open && <button type="button" onClick={() => { change(clear(slots, spot)); setPicked(null); }} aria-label={`Remove ${d.name}`} className="btn btn-quiet btn-sm size-10 shrink-0 px-0 sm:size-8"><X className="size-4 shrink-0" aria-hidden /></button>}
          </div>
        </DriverRow>
      </li>
    );
  };

  /** A small copy of the lineup that stays on screen while the list scrolls. */
  const chip = (spot: Spot) => {
    const id = slots[spot.area][spot.index];
    const d = id != null ? byId.get(id) : undefined;
    const on = sameSpot(target, spot);
    const name = d ? `${d.name}, ${spotName(spot)}` : `${spotName(spot)}, empty`;
    return (
      <li key={`${spot.area}${spot.index}`}>
        <button type="button" disabled={!openTo(spot.area)} onClick={() => pick(spot)} aria-pressed={on} aria-label={d ? `Replace ${name}` : `Fill ${spotName(spot)}`} title={name}
          className={`grid size-10 place-items-center rounded-full ring-offset-2 ring-offset-panel ${on ? "ring-2 ring-action" : ""} ${spot.area === "garage" && d ? "saturate-40" : ""}`}>
          {d ? <CarNumber car={d.car} team={d.team} />
            : <span className={`grid size-9 place-items-center rounded-full border-2 border-dashed ${on ? "border-action text-action" : "border-line text-muted"}`}>{spot.area === "garage" ? <Warehouse className="size-4" aria-hidden /> : <Plus className="size-4 shrink-0" aria-hidden />}</span>}
        </button>
      </li>
    );
  };

  const problem = error ?? lateCheck?.problem;
  const status = problem ?? (justSaved && !dirty ? "Lineup saved." : openStarters ? `${openStarters} starter ${openStarters === 1 ? "spot" : "spots"} empty.` : dirty ? "Unsaved changes." : "Lineup set.");

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 pb-40">
      {late && <LateNote rules={late.rules} used={lateCheck!.used} garage={props.garageSlots > 0} />}
      {props.auto && !dirty && !late && (
        <p className="mb-4 rounded-md bg-you px-3 py-2">We filled in this lineup for you. Change anything you like before the race locks.</p>
      )}
      <section aria-labelledby="starters">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <h2 id="starters" className="display text-3xl uppercase">{props.starterSlots === 1 ? "Your driver" : "Starters"}</h2>
          <div className="flex items-center gap-3">
            {props.starterSlots > 1 && <p className="text-muted">{props.starterSlots - openStarters} of {props.starterSlots} set</p>}
            {canFill && <button type="button" className="btn btn-quiet btn-sm min-h-10 sm:min-h-8" onClick={fill}><Sparkles className="size-4" aria-hidden />Fill empty spots</button>}
          </div>
        </div>
        <ol className="panel divide-y divide-line overflow-hidden">{slots.starters.map((_, index) => row({ area: "starters", index }))}</ol>
        {canFill && <p className="mt-2 text-sm text-muted">Fill empty spots uses the top drivers in the list below, in the order it&apos;s sorted. Nothing is saved until you tap Save.</p>}
      </section>
      {props.garageSlots > 0 && (
        <section className="mt-6" aria-labelledby="garage">
          <h2 id="garage" className="display mb-3 text-3xl uppercase">Garage</h2>
          <ol className="panel divide-y divide-line overflow-hidden">{slots.garage.map((_, index) => row({ area: "garage", index }))}</ol>
          <p className="mt-2 max-w-prose text-muted">Garage drivers don&apos;t score. During the race you can swap one in for a starter, right up until stage 3 begins.</p>
        </section>
      )}

      {poolOpen && <section ref={pool} className="mt-8 scroll-mt-20" aria-labelledby="pool">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="pool" className="display text-3xl uppercase">{props.ownedOnly ? "Your bench" : "Available drivers"}</h2>
            <p className="text-muted" aria-live="polite">
              {!target ? "Your lineup is full. Tap a driver above to replace them."
                : replacing ? <>Picking a driver to replace <strong className="text-ink">{replacing.name}</strong>.</>
                : <>Tap a driver to make them {spotName(target)}.</>}
              {picked && <>{" "}<button type="button" className="font-semibold text-action underline underline-offset-4" onClick={() => setPicked(null)}>Cancel</button></>}
            </p>
          </div>
          {showSearch && (
            <div className="flex w-full flex-wrap gap-2 sm:w-auto">
              <label className="relative w-full min-w-0 sm:w-auto sm:flex-1">
                <span className="sr-only">Search drivers</span>
                <Search className="absolute left-3 top-3 size-4 text-muted" aria-hidden />
                <input className="input pl-9" type="search" enterKeyHint="search" placeholder="Name, number or team" value={query} onChange={(e) => setQuery(e.target.value)} />
              </label>
              <label className="min-w-0 flex-1 sm:flex-none">
                <span className="sr-only">Sort by</span>
                <select className="input" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                  {Object.entries(SORTS).filter(([k]) => k !== "starts" || startCap != null).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
                </select>
              </label>
              <button type="button" className="btn btn-quiet shrink-0" onClick={() => setFlipped(!flipped)} aria-label={`${way.label}. Reverse the order`}><ArrowUpDown className="size-4" aria-hidden />{way.label}</button>
            </div>
          )}
        </div>
        {(anyOut || anySpent) && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {anyOut && <Toggle on={inRace} onChange={setInRace}>In this race</Toggle>}
            {anySpent && <Toggle on={hasStarts} onChange={setHasStarts}>{startCap === 1 ? "Not used yet" : "Has starts left"}</Toggle>}
            {hidden > 0 && <span className="text-sm text-muted">{hidden} hidden</span>}
          </div>
        )}
        {props.oldStats && <p className="mt-2 text-sm text-muted">Stats are from {props.oldStats} until this season&apos;s first results.</p>}
        {!props.ownedOnly && (hasOdds || sort === "odds") && (
          <OddsPanel leagueId={props.leagueId} raceId={props.raceId} updatedAt={props.oddsAt} canEdit={props.canEditOdds} drivers={drivers} onSaved={() => setSort("odds")} />
        )}
        <ul className="panel mt-3 divide-y divide-line overflow-hidden">
          {list.length === 0 && (
            <li className="p-4 text-muted">
              {query && showSearch ? "No drivers match that search."
                : hidden ? <>Everyone left is hidden by the filters above. <button type="button" className="font-semibold text-action underline underline-offset-4" onClick={() => { setInRace(false); setHasStarts(false); }}>Show them</button></>
                : props.ownedOnly ? (drivers.length ? "Everyone on your team is in the lineup." : "Your drivers show up here after the draft.") : "No drivers yet. They appear once NASCAR data has loaded."}
            </li>
          )}
          {list.map((d) => {
            const spent = d.startsLeft === 0;
            const off = spent || !d.entered;
            return (
              <li key={d.id} className={`relative px-3 py-2.5 sm:px-4 ${off ? "text-muted" : ""} ${target && !spent ? "hover:bg-inset" : ""}`}>
                <DriverRow driver={d} dim={off} detail={<>{brief(d)}{team(d)}</>}>
                  {stats(d)}
                  <div className="flex shrink-0 justify-end lg:w-60">
                    {/* Stretched over the whole row, so tapping anywhere on a driver adds them. */}
                    <button type="button" className="btn btn-quiet btn-sm min-h-10 gap-1.5 after:absolute after:inset-0 sm:min-h-8 sm:w-24" disabled={!target || spent} onClick={() => add(d.id)} aria-label={replacing ? `Put in ${d.name} for ${replacing.name}` : `Add ${d.name}`}>
                      {replacing ? <ArrowLeftRight className="size-4 shrink-0" aria-hidden /> : <Plus className="size-4 shrink-0" aria-hidden />}{replacing ? "Swap in" : "Add"}
                    </button>
                  </div>
                </DriverRow>
              </li>
            );
          })}
        </ul>
      </section>}

      {(poolOpen || dirty || pending || error || justSaved) && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-panel pb-[env(safe-area-inset-bottom)]">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3">
            {poolOpen && (
              <ol className="flex min-w-0 flex-wrap items-center gap-1.5" aria-label="Your lineup">
                {slots.starters.map((_, index) => chip({ area: "starters", index }))}
                {props.garageSlots > 0 && <li aria-hidden className="mx-1 h-8 w-px bg-line" />}
                {slots.garage.map((_, index) => chip({ area: "garage", index }))}
              </ol>
            )}
            <div className="flex flex-1 flex-wrap items-center justify-end gap-3">
              <p role={problem ? "alert" : "status"} className={`text-right ${problem ? "font-semibold text-stop" : "text-muted"}`}>{status}</p>
              {dirty && (
                <div className="flex gap-2">
                  <button type="button" className="btn btn-quiet" disabled={pending} onClick={() => { change(saved); setPicked(null); }}>Undo</button>
                  <button type="button" className="btn btn-primary" disabled={pending || !!lateCheck?.problem} onClick={save}>{pending ? "Saving…" : "Save lineup"}</button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Toggle({ on, onChange, children }: { on: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={() => onChange(!on)} className={`min-h-9 rounded-full border px-3 text-sm font-semibold ${on ? "border-action bg-you" : "border-line text-muted hover:bg-inset hover:text-ink"}`}>
      {children}
    </button>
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
