"use client";

import { useState } from "react";
import { saveOddsAction } from "@/app/actions";
import { parseOdds } from "@/lib/game/odds";
import { plural } from "@/lib/format";
import { LocalTime } from "./time";
import { useAction } from "./use-action";

/** Says where the odds came from, and lets the commissioner paste in new ones. */
export function OddsPanel({ leagueId, raceId, updatedAt, canEdit, drivers, onSaved }: {
  leagueId: string;
  raceId: number;
  /** When this race's odds were added, or null without any. */
  updatedAt: string | null;
  canEdit: boolean;
  drivers: { id: number; name: string; entered: boolean }[];
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const { pending, error, run } = useAction();

  if (!open) {
    return (
      <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted">
        {updatedAt ? <span>Odds to win this race, added by the commissioner <LocalTime at={updatedAt} format="date" />.</span>
          : canEdit ? "No odds for this race yet. Copy them from any sportsbook and paste them in."
          : "No odds for this race yet. Your commissioner can add them."}
        {canEdit && <button type="button" className="btn btn-quiet btn-sm" onClick={() => setOpen(true)}>{updatedAt ? "Update odds" : "Add odds"}</button>}
      </p>
    );
  }

  const found = parseOdds(text, drivers);
  const missing = drivers.filter((d) => d.entered && !found.has(d.id));
  return (
    <form
      className="panel mt-3 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => saveOddsAction(leagueId, raceId, text), () => { setOpen(false); setText(""); onSaved(); });
      }}
    >
      <label className="block">
        <span className="font-semibold">Paste race winner odds</span>
        <span className="block text-sm text-muted">Copy the list from any sportsbook or article. Odds like +450, 9/2 and 9-2 all work.</span>
        <textarea className="input mt-2 min-h-36" rows={6} maxLength={20_000} value={text} onChange={(e) => setText(e.target.value)} placeholder={"Kyle Larson +450\nDenny Hamlin +500"} />
      </label>
      <p role="status" className="mt-2 text-sm text-muted">
        {text.trim() && (found.size ? `Found odds for ${plural(found.size, "driver")}.` : "No drivers with odds found yet.")}
        {found.size > 0 && missing.length > 0 && (missing.length <= 6 ? ` Not found: ${missing.map((d) => d.name).join(", ")}.` : ` ${missing.length} others don't have any.`)}
      </p>
      {error && <p role="alert" className="mt-2 font-semibold text-stop">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button className="btn btn-primary" disabled={pending || !found.size}>{pending ? "Saving…" : "Save odds"}</button>
        <button type="button" className="btn btn-quiet" disabled={pending} onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}
