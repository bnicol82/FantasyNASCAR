"use client";

import { useId, useState, type ReactNode } from "react";
import { duration, ordinal, plural } from "@/lib/format";
import { SCORING_PRESETS, type Scoring } from "@/lib/game/scoring";
import { racesToWin } from "@/lib/game/chopped";
import { BID_DAYS, CHAMPIONSHIP, CHAMPIONSHIP_INFO, chopRules, DEFAULT_CHOPPED, DEFAULT_LOCK, DEFAULT_PLAYOFFS, DEFAULT_TRADES, DEFAULT_WAIVERS, isHeadToHead, isOpenPool, rosterSize, STANDINGS, STANDINGS_INFO, type LeagueFormat, type LeagueSettings, type PlayoffRules } from "@/lib/game/settings";

export type Rules = { settings: LeagueSettings; scoring: Scoring; maxTeams: number; draftAt: string | null };

/** Keeps what's typed ("0.", "-") while passing on only real numbers. */
export function NumberField({ label, hint, value, onChange, step = 1, min, max, disabled, compact }: {
  label: string; hint?: string; value: number; onChange: (n: number) => void; step?: number; min?: number; max?: number; disabled?: boolean; compact?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const id = useId();
  const commit = (n: number) => {
    if (Number.isFinite(n)) onChange(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, step === 1 ? Math.round(n) : n)));
  };
  return (
    <div className={compact ? "" : "flex items-center justify-between gap-4 py-2"}>
      <label htmlFor={id} className={compact ? "block text-xs text-muted" : ""}>{label}{hint && <span className="block text-sm text-muted">{hint}</span>}</label>
      <input
        // "any" lets people type 0.25 or 0.0015; the arrow keys below still move by `step`.
        id={id} type="number" inputMode="decimal" step={step === 1 ? 1 : "any"} min={min} max={max} disabled={disabled}
        className={`input text-right tabular-nums ${compact ? "mt-0.5 min-h-9 px-1.5" : "w-24 shrink-0"}`}
        value={draft ?? String(value)}
        onChange={(e) => {
          setDraft(e.target.value);
          commit(e.target.valueAsNumber);
        }}
        onKeyDown={(e) => {
          if (step === 1 || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
          e.preventDefault();
          setDraft(null);
          commit(Number((value + (e.key === "ArrowUp" ? step : -step)).toFixed(6)));
        }}
        onBlur={() => setDraft(null)}
      />
    </div>
  );
}

function Toggle({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="flex items-start gap-3 py-2">
      <input type="checkbox" role="switch" className="peer sr-only" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span aria-hidden className="mt-0.5 flex h-6 w-11 shrink-0 items-center rounded-full bg-line p-0.5 transition-colors peer-checked:bg-action peer-checked:[&>span]:translate-x-5 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-action peer-disabled:opacity-50">
        <span className="size-5 rounded-full bg-white shadow transition-transform" />
      </span>
      <span>{label}{hint && <span className="block text-sm text-muted">{hint}</span>}</span>
    </label>
  );
}

function Choice({ group, name, text, checked, onChange }: { group: string; name: string; text: string; checked: boolean; onChange: () => void }) {
  return (
    <label className={`rounded-md border p-3 has-focus-visible:outline-2 ${checked ? "border-action bg-you" : "border-line"}`}>
      <input type="radio" name={group} className="sr-only" checked={checked} onChange={onChange} />
      <span className="block font-bold">{name}</span>
      <span className="mt-1 block text-sm text-muted">{text}</span>
    </label>
  );
}

function Group({ title, wide, children }: { title: string; wide?: boolean; children: ReactNode }) {
  return (
    <fieldset className={`panel min-w-0 p-4 sm:p-5 ${wide ? "lg:col-span-2" : ""}`}>
      <legend className="sr-only">{title}</legend>
      <h3 aria-hidden className="display mb-2 text-2xl uppercase">{title}</h3>
      {children}
    </fieldset>
  );
}

const PRESETS = [
  { key: "nascar", name: "NASCAR points", text: "The Cup Series system: 55 for a win, 35 down to 1 for the rest, stage points for the top 10, and 1 for the fastest lap." },
  { key: "stats", name: "Stat scoring", text: "40 down to 1 by finish, plus fractions for laps completed and led, and bonuses for wins, top 3s, top 5s and top 10s." },
  { key: "custom", name: "Custom", text: "Set every number yourself. Starts from whichever system you had selected." },
] as const;

/** How long a chopped league lasts, and how to make it last longer. */
function pace(teams: number, rules: { every: number; out: number }) {
  const races = racesToWin(teams, rules);
  if (races > 36) return `With ${teams} teams, that takes ${races} races, longer than a season. Whoever has the most points among the teams left would win.`;
  const longest = Math.floor(36 / Math.ceil((teams - 1) / rules.out));
  return `A full league of ${teams} would have a winner after ${plural(races, "race")}.${longest > rules.every && longest <= 12 ? ` To last most of a Cup season, chop every ${longest}.` : ""}`;
}

const PICK_TIMES = [30, 60, 90, 120, 300, 3600, 14_400, 28_800];

/** datetime-local wants the visitor's own wall clock without an offset. */
const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

export function RulesFields({ format, value, onChange }: { format: LeagueFormat; value: Rules; onChange: (next: Rules) => void }) {
  const { settings, scoring } = value;
  const set = (patch: Partial<LeagueSettings>) => onChange({ ...value, settings: { ...settings, ...patch } });
  const score = (patch: Partial<Scoring>) => onChange({ ...value, scoring: { ...scoring, ...patch, preset: "custom" } });
  const custom = scoring.preset === "custom";
  const roster = rosterSize(format, settings);
  const drafts = !isOpenPool(format);
  // 36 for 36 is a fixed game, so most of these don't apply.
  const fixed = format === "one_and_done";
  const needed = value.maxTeams * roster;
  // Leagues made before there were playoffs have nothing stored.
  const playoffs = settings.playoffs ?? DEFAULT_PLAYOFFS;
  const chopping = chopRules(settings);
  const setChopped = (patch: Partial<LeagueSettings["chopped"]>) => set({ chopped: { ...(settings.chopped ?? DEFAULT_CHOPPED), ...patch } });
  const lock = settings.lineupLock ?? DEFAULT_LOCK;
  const setLock = (patch: Partial<LeagueSettings["lineupLock"]>) => set({ lineupLock: { ...lock, ...patch } });
  const waivers = settings.waivers ?? DEFAULT_WAIVERS;
  const setWaivers = (patch: Partial<LeagueSettings["waivers"]>) => set({ waivers: { ...waivers, ...patch } });
  const trades = settings.trades ?? DEFAULT_TRADES;
  const setTrades = (patch: Partial<LeagueSettings["trades"]>) => set({ trades: { ...trades, ...patch } });
  // Bidding is the usual way to share out a chopped team's drivers, so it goes on and off with that.
  const setStandings = (standings: LeagueSettings["standings"]) =>
    set({ standings, ...(format === "season_draft" && (standings === "chopped") !== (chopping != null) && { waivers: { ...waivers, bids: standings === "chopped" } }) });
  const setPlayoffs = (patch: Partial<PlayoffRules>) => set({ playoffs: { ...playoffs, ...patch } });

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {!fixed && <Group title="How to win the league" wide>
        <div className="grid gap-2 sm:grid-cols-3">
          {STANDINGS.map((mode) => (
            <Choice key={mode} group="standings" name={STANDINGS_INFO[mode].name} text={STANDINGS_INFO[mode].summary} checked={(settings.standings ?? "points") === mode} onChange={() => setStandings(mode)} />
          ))}
        </div>
        {isHeadToHead(settings) && <p className="mt-3 text-sm text-muted">Everyone faces every other team once before any rematches. With an odd number of teams, the one left over faces the average score of the other teams, so nobody sits out a week.</p>}
        {chopping && (
          <div className="mt-3 grid gap-x-10 md:grid-cols-2">
            <div>
              <NumberField label="Races between chops" hint="With more than one, scores add up until the next chop." value={chopping.every} min={1} max={12} onChange={(every) => setChopped({ every })} />
              <NumberField label="Teams chopped each time" value={chopping.out} min={1} max={10} onChange={(out) => setChopped({ out })} />
            </div>
            <div className="py-2 text-sm text-muted">
              <p className="text-base text-ink">{pace(value.maxTeams, chopping)}</p>
              <p className="mt-2">A chop becomes official a day after the race, in case NASCAR throws out a result.{format === "season_draft" && settings.freeAgents && ` That's when a chopped team's drivers become free agents${waivers.bids ? ", and everyone else can bid on them" : ""}.`} Nobody can join once the first race has started.</p>
            </div>
          </div>
        )}
      </Group>}

      {!fixed && !chopping && <Group title="Playoffs" wide>
        <Toggle
          label="Finish the season with playoffs"
          hint="They start when NASCAR's playoffs do and always go by total points, even in head-to-head leagues. The lowest team goes home every three races, until three are left for the championship race."
          checked={playoffs.enabled}
          onChange={(enabled) => setPlayoffs({ enabled })}
        />
        {playoffs.enabled && (
          <div className="mt-2 grid gap-x-10 gap-y-5 md:grid-cols-2">
            <div>
              <NumberField label="Teams that make it" hint={playoffs.teams > 6 ? "With more than six, some rounds send home more than one team." : undefined} value={playoffs.teams} min={4} max={16} onChange={(teams) => setPlayoffs({ teams })} />
              <h4 className="mt-3 font-bold">Bonus points for making the playoffs</h4>
              <p className="text-sm text-muted">What each team starts with, by where it finished the regular season.</p>
              <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-6">
                {Array.from({ length: playoffs.teams }, (_, i) => (
                  <NumberField key={i} compact label={ordinal(i + 1)} step={0.5} value={playoffs.bonus[i] ?? 0} min={0} max={10_000} onChange={(n) => setPlayoffs({ bonus: Array.from({ length: Math.max(playoffs.teams, playoffs.bonus.length) }, (_, j) => (j === i ? n : (playoffs.bonus[j] ?? 0))) })} />
                ))}
              </div>
            </div>
            <div>
              <h4 className="mt-2 font-bold">How the champion is decided</h4>
              <div className="mt-2 grid gap-2">
                {CHAMPIONSHIP.map((how) => <Choice key={how} group="championship" name={CHAMPIONSHIP_INFO[how].name} text={CHAMPIONSHIP_INFO[how].summary} checked={playoffs.championship === how} onChange={() => setPlayoffs({ championship: how })} />)}
              </div>
            </div>
          </div>
        )}
      </Group>}

      <Group title="Teams and lineups">
        <NumberField label="Team limit" value={value.maxTeams} min={2} max={100} onChange={(maxTeams) => onChange({ ...value, maxTeams })} />
        {!fixed && <NumberField label="Starters" hint="Drivers who score each race" value={settings.starters} min={1} max={10} onChange={(starters) => set({ starters })} />}
        {fixed && <p className="mt-1 text-sm text-muted">Each team picks one driver per race and can&apos;t use anyone twice. A missed pick scores zero.</p>}
        {format === "season_draft" && <NumberField label="Bench" hint="Extra drivers each team keeps in reserve" value={settings.bench} min={0} max={8} onChange={(bench) => set({ bench })} />}
        {drafts && (
          <p className={`mt-1 text-sm ${needed > 36 ? "font-semibold text-stop" : "text-muted"}`}>
            Each team drafts {plural(roster, "driver")}, so a full league needs {needed}. {needed > 36 ? "A field has about 36. Lower the team limit or the roster." : "A field has about 36."}
          </p>
        )}
      </Group>

      {!fixed && <Group title="Garage">
        <Toggle label="Use a garage" hint="Park a backup driver, then swap them in for a starter during the race. Swaps close when stage 3 starts." checked={settings.garage.enabled} onChange={(enabled) => set({ garage: { ...settings.garage, enabled } })} />
        {settings.garage.enabled && <NumberField label="Garage spots" value={settings.garage.slots} min={1} max={3} onChange={(slots) => set({ garage: { ...settings.garage, slots } })} />}
      </Group>}

      <Group title="Lineup lock" wide>
        <div className="grid gap-2 sm:grid-cols-2">
          <Choice group="lock" name="When the race starts" text="Managers can change anything until the green flag." checked={lock.at === "race"} onChange={() => setLock({ at: "race" })} />
          <Choice group="lock" name="When qualifying starts" text="Lineups have to be in before anyone knows the starting order." checked={lock.at === "qualifying"} onChange={() => setLock({ at: "qualifying" })} />
        </div>
        {lock.at === "qualifying" && (
          <div className="mt-3 grid gap-x-10 gap-y-3 md:grid-cols-2">
            <div>
              <NumberField label="Changes after qualifying" hint="Drivers each team can still change before the race. Use 0 for none." value={lock.changes} min={0} max={10} onChange={(changes) => setLock({ changes })} />
              {settings.garage.enabled && <Toggle label="Garage stays open" hint="Managers can change who's in the garage until the race starts. It doesn't count as a change." checked={lock.garageOpen} onChange={(garageOpen) => setLock({ garageOpen })} />}
            </div>
            {lock.changes > 0 && settings.garage.enabled && (
              <div>
                <h4 className="mt-2 font-bold">Who can come in</h4>
                <div className="mt-2 grid gap-2">
                  <Choice group="late" name="Any available driver" text="A change can bring in anyone the team could start." checked={lock.from === "any"} onChange={() => setLock({ from: "any" })} />
                  <Choice group="late" name="Only the garage" text="A new starter has to come from the garage the team had when qualifying started." checked={lock.from === "garage"} onChange={() => setLock({ from: "garage" })} />
                </div>
              </div>
            )}
          </div>
        )}
        <p className="mt-3 text-sm text-muted">Nobody sees anyone else&apos;s lineup until the race starts either way.{lock.at === "qualifying" && " If NASCAR hasn't posted a qualifying time, lineups lock when the race starts."}</p>
      </Group>

      {format === "weekly_starts" && (
        <Group title="Start limit">
          <Toggle label="Limit how often each driver can start" checked={settings.startCap.enabled} onChange={(enabled) => set({ startCap: { ...settings.startCap, enabled } })} />
          {settings.startCap.enabled && (
            <>
              <NumberField label="Starts per driver" value={settings.startCap.max} min={1} max={38} onChange={(max) => set({ startCap: { ...settings.startCap, max } })} />
              <Toggle label="Reset for the postseason" hint="Everyone gets a fresh set of starts when the Chase begins." checked={settings.startCap.resetForPlayoffs} onChange={(resetForPlayoffs) => set({ startCap: { ...settings.startCap, resetForPlayoffs } })} />
              <NumberField label="Full-time drivers" hint="Drivers each team can name who start as often as they like. Once a pick's first race begins, only you can replace the driver, for an injury or a disqualification." value={settings.startCap.fullTime ?? 0} min={0} max={10} onChange={(fullTime) => set({ startCap: { ...settings.startCap, fullTime } })} />
            </>
          )}
        </Group>
      )}

      {drafts && (
        <Group title="Draft">
          <label className="flex items-center justify-between gap-4 py-2">Time per pick
            <select className="input w-40" value={settings.draft.pickSeconds} onChange={(e) => set({ draft: { ...settings.draft, pickSeconds: Number(e.target.value) } })}>
              {[...new Set([...PICK_TIMES, settings.draft.pickSeconds])].sort((a, b) => a - b).map((s) => <option key={s} value={s}>{duration(s)}</option>)}
            </select>
          </label>
          {format === "season_draft" ? (
            <label className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
              <span>Draft time<span className="block text-sm text-muted">Optional. Leave blank to start it yourself.</span></span>
              <input type="datetime-local" className="input w-56" value={value.draftAt ? toLocalInput(value.draftAt) : ""} onChange={(e) => onChange({ ...value, draftAt: e.target.value ? new Date(e.target.value).toISOString() : null })} />
            </label>
          ) : (
            <>
              <NumberField label="Draft opens" hint={lock.at === "qualifying" ? "Hours before qualifying, when lineups lock" : "Hours before the green flag"} value={settings.draft.hoursBeforeRace} min={1} max={120} onChange={(hoursBeforeRace) => set({ draft: { ...settings.draft, hoursBeforeRace } })} />
              <label className="flex items-center justify-between gap-4 py-2">Draft order
                <select className="input w-56" value={settings.draft.order} onChange={(e) => set({ draft: { ...settings.draft, order: e.target.value as LeagueSettings["draft"]["order"] } })}>
                  <option value="reverse_standings">Last place picks first</option>
                  <option value="rotate">Rotate each week</option>
                  <option value="random">Random</option>
                </select>
              </label>
            </>
          )}
        </Group>
      )}

      {format === "season_draft" && (
        <Group title="Free agents and trades" wide>
          <div className="grid gap-x-10 gap-y-3 md:grid-cols-2">
            <div>
              <Toggle label="Free agents" hint="Managers can swap a driver for one nobody owns." checked={settings.freeAgents} onChange={(freeAgents) => set({ freeAgents })} />
              {settings.freeAgents && (
                <>
                  <div className="mt-1 grid gap-2">
                    <Choice group="waivers" name="First come, first served" text="Anyone can add a free agent at any time." checked={!waivers.bids} onChange={() => setWaivers({ bids: false })} />
                    <Choice group="waivers" name="Bidding" text="After each race, managers place secret bids on the drivers nobody owns, and the highest bid wins. Anyone left can then be added for free until the next race." checked={waivers.bids} onChange={() => setWaivers({ bids: true })} />
                  </div>
                  {waivers.bids && (
                    <div className="mt-1">
                      <NumberField label="Budget" hint="Pretend dollars each team has for the whole season" value={waivers.budget} min={1} max={10_000} onChange={(budget) => setWaivers({ budget })} />
                      <label className="flex items-center justify-between gap-4 py-2"><span>Bids are opened<span className="block text-sm text-muted">At noon Eastern, or earlier if the next race is close</span></span>
                        <select className="input w-36 shrink-0" value={waivers.day} onChange={(e) => setWaivers({ day: Number(e.target.value) })}>{Object.entries(BID_DAYS).map(([n, day]) => <option key={n} value={n}>{day}</option>)}</select>
                      </label>
                      <p className="text-sm text-muted">A tie goes to the team that&apos;s lower in the standings.</p>
                    </div>
                  )}
                </>
              )}
            </div>
            <div>
              <Toggle label="Trades" hint="Managers can offer each other drivers, one for one or in any mix that fits both rosters." checked={trades.enabled} onChange={(enabled) => setTrades({ enabled })} />
              {trades.enabled && (
                <>
                  <div className="mt-1 grid gap-2">
                    <Choice group="review" name="Commissioner approves" text="A trade goes through once the commissioner says yes. Trades with the commissioner's own team don't wait." checked={trades.review === "commissioner"} onChange={() => setTrades({ review: "commissioner" })} />
                    <Choice group="review" name="No approval" text="A trade goes through as soon as both teams agree." checked={trades.review === "none"} onChange={() => setTrades({ review: "none" })} />
                  </div>
                  <Toggle label="Trade deadline" hint="No new trades once NASCAR's playoffs start." checked={trades.deadline === "playoffs"} onChange={(on) => setTrades({ deadline: on ? "playoffs" : "none" })} />
                </>
              )}
            </div>
          </div>
        </Group>
      )}

      {format !== "weekly_draft" && !fixed && (
        <Group title="Season rules">
          <Toggle
            label="Carry lineups over"
            hint={format === "season_draft" ? "If someone forgets, last week's lineup runs again. Turned off, we start their best-ranked drivers." : "If someone forgets, last week's lineup runs again and uses those starts. Turned off, they score zero."}
            checked={settings.carryOver}
            onChange={(carryOver) => set({ carryOver })}
          />
        </Group>
      )}

      <Group title="Scoring" wide>
        <div className="grid gap-2 sm:grid-cols-3">
          {PRESETS.map((p) => (
            <Choice key={p.key} group="scoring" name={p.name} text={p.text} checked={scoring.preset === p.key} onChange={() => onChange({ ...value, scoring: p.key === "custom" ? { ...scoring, preset: "custom" } : SCORING_PRESETS[p.key] })} />
          ))}
        </div>
        {custom ? <ScoringEditor scoring={scoring} onChange={score} /> : <div className="mt-4"><ScoringSummary scoring={scoring} /></div>}
      </Group>
    </div>
  );
}

function ScoringEditor({ scoring: s, onChange }: { scoring: Scoring; onChange: (patch: Partial<Scoring>) => void }) {
  const at = (list: number[], i: number, n: number, size: number) => Array.from({ length: size }, (_, j) => (j === i ? n : (list[j] ?? 0)));
  return (
    <div className="mt-5 grid gap-x-10 gap-y-6 md:grid-cols-2">
      <div>
        <h4 className="font-bold">Laps</h4>
        <NumberField label="Per lap completed" step={0.001} value={s.perLapCompleted} min={-10} max={10} onChange={(perLapCompleted) => onChange({ perLapCompleted })} />
        <NumberField label="Per lap led" step={0.01} value={s.perLapLed} min={-10} max={10} onChange={(perLapLed) => onChange({ perLapLed })} />
        <NumberField label="Most laps led" step={0.5} value={s.mostLapsLedBonus} min={-100} max={1000} onChange={(mostLapsLedBonus) => onChange({ mostLapsLedBonus })} />
        <NumberField label="Fastest lap" step={0.5} value={s.fastestLapBonus} min={-100} max={1000} onChange={(fastestLapBonus) => onChange({ fastestLapBonus })} />
      </div>
      <div>
        <h4 className="font-bold">Finish bonuses</h4>
        <NumberField label="Race win" step={0.5} value={s.winBonus} min={-100} max={1000} onChange={(winBonus) => onChange({ winBonus })} />
        <NumberField label="Top 3" step={0.5} value={s.top3Bonus} min={-100} max={1000} onChange={(top3Bonus) => onChange({ top3Bonus })} />
        <NumberField label="Top 5" step={0.5} value={s.top5Bonus} min={-100} max={1000} onChange={(top5Bonus) => onChange({ top5Bonus })} />
        <NumberField label="Top 10" step={0.5} value={s.top10Bonus} min={-100} max={1000} onChange={(top10Bonus) => onChange({ top10Bonus })} />
        <Toggle label="Add bonuses together" hint={s.stackBonuses ? "A winner gets all four." : "Only the best one counts."} checked={s.stackBonuses} onChange={(stackBonuses) => onChange({ stackBonuses })} />
      </div>
      <div>
        <h4 className="font-bold">Starting spot</h4>
        <NumberField label="Pole" step={0.5} value={s.poleBonus} min={-100} max={1000} onChange={(poleBonus) => onChange({ poleBonus })} />
        <NumberField label="Per position gained" hint="Positions lost cost the same" step={0.1} value={s.perPositionGained} min={-10} max={10} onChange={(perPositionGained) => onChange({ perPositionGained })} />
      </div>
      <div>
        <h4 className="font-bold">Other</h4>
        <NumberField label="Stage win" hint="On top of stage points" step={0.5} value={s.stageWinBonus} min={-100} max={1000} onChange={(stageWinBonus) => onChange({ stageWinBonus })} />
        <NumberField label="Did not finish" hint="Use a negative number for a penalty" step={0.5} value={s.dnfPenalty} min={-1000} max={100} onChange={(dnfPenalty) => onChange({ dnfPenalty })} />
      </div>
      <div className="md:col-span-2">
        <h4 className="font-bold">Stage points</h4>
        <p className="text-sm text-muted">By position at the end of each stage before the last one.</p>
        <div className="mt-2 grid grid-cols-5 gap-2 sm:grid-cols-10">
          {Array.from({ length: 10 }, (_, i) => <NumberField key={i} compact label={`P${i + 1}`} step={0.5} value={s.stage[i] ?? 0} onChange={(n) => onChange({ stage: at(s.stage, i, n, 10) })} min={-100} max={1000} />)}
        </div>
      </div>
      <details className="md:col-span-2" open>
        <summary className="font-bold">Points by finishing position</summary>
        <div className="mt-2 grid grid-cols-5 gap-2 sm:grid-cols-10">
          {Array.from({ length: 40 }, (_, i) => <NumberField key={i} compact label={`P${i + 1}`} step={0.5} value={s.finish[i] ?? 0} onChange={(n) => onChange({ finish: at(s.finish, i, n, 40) })} min={-100} max={1000} />)}
        </div>
      </details>
    </div>
  );
}

/** "55, 35, 34 … 1" */
const sequence = (list: number[]) => (list.length > 6 ? `${list.slice(0, 5).join(", ")} … ${list.at(-1)}` : list.join(", "));

export function ScoringSummary({ scoring: s }: { scoring: Scoring }) {
  const rows: [string, string | number][] = [
    ["Finish, 1st to 40th", sequence(s.finish)],
    ["Stage finish, 1st to 10th", s.stage.some(Boolean) ? sequence(s.stage) : 0],
    ["Stage win", s.stageWinBonus],
    ["Each lap completed", s.perLapCompleted],
    ["Each lap led", s.perLapLed],
    ["Most laps led", s.mostLapsLedBonus],
    ["Fastest lap", s.fastestLapBonus],
    ["Race win bonus", s.winBonus],
    ["Top 3 bonus", s.top3Bonus],
    ["Top 5 bonus", s.top5Bonus],
    ["Top 10 bonus", s.top10Bonus],
    ["Pole", s.poleBonus],
    ["Each position gained or lost", s.perPositionGained],
    ["Did not finish", s.dnfPenalty],
  ];
  return (
    <>
      <dl className="divide-y divide-line">
        {rows.filter(([, v]) => v !== 0).map(([label, v]) => (
          <div key={label} className="flex justify-between gap-4 py-1.5"><dt className="text-muted">{label}</dt><dd className="text-right font-semibold tabular-nums">{v}</dd></div>
        ))}
      </dl>
      {[s.winBonus, s.top3Bonus, s.top5Bonus, s.top10Bonus].filter(Boolean).length > 1 && (
        <p className="mt-2 text-sm text-muted">{s.stackBonuses ? "Finish bonuses add together, so a winner collects all of them." : "Only the best finish bonus counts."}</p>
      )}
    </>
  );
}
