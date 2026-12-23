"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createLeagueAction } from "@/app/actions";
import { RulesFields, type Rules } from "@/components/rules-fields";
import { useAction } from "@/components/use-action";
import { SCORING_PRESETS } from "@/lib/game/scoring";
import { DEFAULT_SETTINGS, FORMAT_INFO, FORMATS, type LeagueFormat } from "@/lib/game/settings";

const defaults = (format: LeagueFormat): Rules => ({
  settings: DEFAULT_SETTINGS[format], scoring: SCORING_PRESETS.nascar, draftAt: null, maxTeams: format === "season_draft" ? 6 : format === "weekly_draft" ? 8 : 20,
});

export function NewLeagueForm({ seasons, userName }: { seasons: { seriesId: number; season: number; label: string; note: string }[]; userName: string }) {
  const router = useRouter();
  const { pending, error, run } = useAction();
  const [format, setFormat] = useState<LeagueFormat>("season_draft");
  const [rules, setRules] = useState<Record<LeagueFormat, Rules>>({ season_draft: defaults("season_draft"), weekly_starts: defaults("weekly_starts"), weekly_draft: defaults("weekly_draft"), one_and_done: defaults("one_and_done") });
  const [name, setName] = useState("");
  const [teamName, setTeamName] = useState("");
  const [seasonIndex, setSeasonIndex] = useState(0);
  const chosen = seasons[seasonIndex]!;

  // How the league is won doesn't depend on the format, so those choices survive looking at another one.
  const change = (next: Rules) =>
    setRules((all) => {
      if (format === "one_and_done") return { ...all, one_and_done: next };
      const { standings, playoffs, chopped } = next.settings;
      const keep = (f: LeagueFormat) => (f === format ? next : { ...all[f], settings: { ...all[f].settings, standings, playoffs, chopped } });
      return { season_draft: keep("season_draft"), weekly_starts: keep("weekly_starts"), weekly_draft: keep("weekly_draft"), one_and_done: all.one_and_done };
    });

  const submit = () =>
    run(
      () => createLeagueAction({ name, teamName: teamName || `${userName} Racing`.slice(0, 40), seriesId: chosen.seriesId, season: chosen.season, format, ...rules[format] }),
      (id) => router.push(`/leagues/${id}/settings`),
    );

  return (
    <form className="space-y-8" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <fieldset>
        <legend className="display mb-3 text-3xl uppercase">Pick a format</legend>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {FORMATS.map((f) => (
            <label key={f} className={`panel flex flex-col p-4 has-focus-visible:outline-2 ${format === f ? "border-action bg-you" : ""}`}>
              <input type="radio" name="format" className="sr-only" checked={format === f} onChange={() => setFormat(f)} />
              <span className="display text-3xl uppercase">{FORMAT_INFO[f].name}</span>
              <span className="mt-1 text-muted">{FORMAT_INFO[f].summary}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="panel grid gap-4 p-4 sm:p-5 md:grid-cols-3">
        <legend className="sr-only">League details</legend>
        <label className="font-semibold">League name<input className="input mt-1 font-normal" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={40} placeholder="Sunday Drivers" /></label>
        <label className="font-semibold">Your team name<input className="input mt-1 font-normal" value={teamName} onChange={(e) => setTeamName(e.target.value)} maxLength={40} placeholder={`${userName} Racing`} /></label>
        <label className="font-semibold">Series
          <select className="input mt-1 font-normal" value={seasonIndex} onChange={(e) => setSeasonIndex(Number(e.target.value))}>{seasons.map((s, i) => <option key={s.label} value={i}>{s.label}</option>)}</select>
          <span className="mt-1 block text-sm font-normal text-muted">{chosen.note}</span>
        </label>
      </fieldset>

      <RulesFields key={format} format={format} value={rules[format]} onChange={change} />

      <div className="flex flex-wrap items-center gap-4">
        <button className="btn btn-primary" disabled={pending}>{pending ? "Creating…" : "Create league"}</button>
        <p role={error ? "alert" : undefined} className={error ? "font-semibold text-stop" : "text-muted"}>{error ?? "You can change the rules until the first race or draft starts."}</p>
      </div>
    </form>
  );
}
