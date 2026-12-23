"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { adjustScoreAction, fixLineupAction, undoAdjustmentAction } from "@/app/actions";
import { useAction } from "@/components/use-action";
import { points, signed } from "@/lib/format";
import type { Lineup } from "@/lib/game/lineup";

export function PickTeamAndRace({ leagueId, team, week, teams, races }: { leagueId: string; team: string; week: number; teams: { id: string; name: string }[]; races: { week: number; name: string }[] }) {
  const router = useRouter();
  const go = (t: string, w: string | number) => router.replace(`/leagues/${leagueId}/settings/fix?team=${t}&week=${w}`, { scroll: false });
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block font-semibold">Team<select className="input mt-1 font-normal" value={team} onChange={(e) => go(e.target.value, week)}>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
      <label className="block font-semibold">Race<select className="input mt-1 font-normal" value={week} onChange={(e) => go(team, e.target.value)}>{races.map((r) => <option key={r.week} value={r.week}>{r.week}. {r.name}</option>)}</select></label>
    </div>
  );
}

const Reason = ({ value, onChange }: { value: string; onChange: (s: string) => void }) => (
  <label className="block text-sm font-semibold">Reason<input className="input mt-1 font-normal" required minLength={3} maxLength={200} placeholder="The league will see this" value={value} onChange={(e) => onChange(e.target.value)} /></label>
);

export function FixLineup({ leagueId, teamId, raceId, starters, garage, lineup, options, live }: {
  leagueId: string; teamId: string; raceId: number; starters: number; garage: number; lineup: Lineup; options: { id: number; name: string; owned: boolean }[]; live: boolean;
}) {
  const [picks, setPicks] = useState(() => [...Array.from({ length: starters }, (_, i) => lineup.starters[i] ?? null), ...Array.from({ length: garage }, (_, i) => lineup.garage[i] ?? null)]);
  const [reason, setReason] = useState("");
  const { pending, error, run } = useAction();
  const filled = (from: number, to: number) => picks.slice(from, to).filter((d) => d != null);
  const changed = JSON.stringify([filled(0, starters), filled(starters, picks.length)]) !== JSON.stringify([lineup.starters, lineup.garage]);
  const owned = options.filter((o) => o.owned);
  const others = options.filter((o) => !o.owned);
  const list = (all: typeof options, i: number) => all.map((o) => <option key={o.id} value={o.id} disabled={picks.some((p, j) => p === o.id && j !== i)}>{o.name}</option>);
  return (
    <form className="panel p-4 sm:p-5" onSubmit={(e) => { e.preventDefault(); run(() => fixLineupAction(leagueId, teamId, raceId, { starters: filled(0, starters), garage: filled(starters, picks.length) }, reason)); }}>
      <h3 className="display text-2xl uppercase">Lineup</h3>
      {live && <p className="mt-1 text-sm text-muted">This race is still going. The team can keep making its own garage swaps after your change.</p>}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {picks.map((id, i) => (
          <label key={i} className="block text-sm font-semibold">{i < starters ? (starters === 1 ? "Starter" : `Starter ${i + 1}`) : garage === 1 ? "Garage" : `Garage ${i - starters + 1}`}
            <select className="input mt-1 font-normal" value={id ?? ""} onChange={(e) => setPicks(picks.map((p, j) => (j === i ? (e.target.value ? Number(e.target.value) : null) : p)))}>
              <option value="">Nobody</option>
              {owned.length ? <><optgroup label="On this team">{list(owned, i)}</optgroup><optgroup label="Everyone else in the race">{list(others, i)}</optgroup></> : list(others, i)}
            </select>
          </label>
        ))}
        <div className="sm:col-span-2"><Reason value={reason} onChange={setReason} /></div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button className="btn btn-primary" disabled={pending || !changed}>{pending ? "Saving…" : "Save lineup"}</button>
        {!changed && <p className="text-muted">Pick different drivers to make a change.</p>}
        {error && <p role="alert" className="font-semibold text-stop">{error}</p>}
      </div>
    </form>
  );
}

export function AdjustScore({ leagueId, teamId, raceId, started, score, adjustments }: {
  leagueId: string; teamId: string; raceId: number; started: boolean; score: number; adjustments: { id: string; points: number; reason: string }[];
}) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const { pending, error, run } = useAction();
  const by = Number(amount);
  return (
    <form className="panel p-4 sm:p-5" onSubmit={(e) => { e.preventDefault(); run(() => adjustScoreAction(leagueId, teamId, raceId, amount === "" ? NaN : by, reason), () => { setAmount(""); setReason(""); }); }}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4"><h3 className="display text-2xl uppercase">Score</h3><p><span className="display text-3xl">{points(score)}</span> <span className="text-muted">points in this race</span></p></div>
      {adjustments.length > 0 && (
        <ul className="mt-3 divide-y divide-line border-y border-line">
          {adjustments.map((a) => <li key={a.id} className="flex items-center justify-between gap-3 py-2"><p className="min-w-0 wrap-anywhere"><strong>{signed(a.points)}</strong> {a.reason}</p><button type="button" className="btn btn-quiet btn-sm shrink-0" disabled={pending} onClick={() => run(() => undoAdjustmentAction(leagueId, a.id))}>Take back</button></li>)}
        </ul>
      )}
      {!started ? <p className="mt-2 text-muted">You can change the score once the race goes green.</p> : (
        <>
          <div className="mt-3 grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <label className="block text-sm font-semibold">Add or take away<input className="input mt-1 font-normal" type="number" step="any" required placeholder="5 or -5" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            <Reason value={reason} onChange={setReason} />
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button className="btn btn-primary" disabled={pending || !by}>{pending ? "Saving…" : "Change score"}</button>
            {by !== 0 && Number.isFinite(by) && <p className="text-muted">New score: {points(score + by)}</p>}
          </div>
        </>
      )}
      {error && <p role="alert" className="mt-3 font-semibold text-stop">{error}</p>}
    </form>
  );
}
