"use client";

import { Check, Copy } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { deleteLeagueAction, removeTeamAction, renameTeamAction, updateRulesAction } from "@/app/actions";
import { RulesFields, type Rules } from "@/components/rules-fields";
import { useAction } from "@/components/use-action";
import { plural } from "@/lib/format";
import type { LeagueFormat } from "@/lib/game/settings";

export function InviteBox({ code, open, spots }: { code: string; open: boolean; spots: number }) {
  const [copied, setCopied] = useState(false);
  if (!open) return null;
  const copy = async () => {
    await navigator.clipboard.writeText(`${window.location.origin}/join/${code}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <section className="panel flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5" aria-labelledby="invite">
      <div>
        <h2 id="invite" className="display text-3xl uppercase">Invite people</h2>
        <p className="text-muted">{plural(spots, "spot")} left. Share the link, or have them enter code <strong className="tracking-wider text-ink">{code}</strong>.</p>
      </div>
      <button type="button" className="btn btn-primary" onClick={copy}>{copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}{copied ? "Link copied" : "Copy invite link"}</button>
    </section>
  );
}

export function TeamList({ leagueId, teams, myTeamId, commissionerId, isCommissioner, headToHead }: {
  leagueId: string; teams: { id: string; name: string; manager: string; userId: string }[]; myTeamId: string; commissionerId: string; isCommissioner: boolean; headToHead: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const { pending, error, run } = useAction();
  return (
    <section aria-labelledby="teams">
      <h2 id="teams" className="display mb-3 text-3xl uppercase">Teams</h2>
      <ul className="panel divide-y divide-line">
        {teams.map((t) => {
          const mine = t.id === myTeamId;
          const canRemove = mine ? !isCommissioner : isCommissioner;
          return (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              {mine && editing ? (
                <form className="flex w-full gap-2" onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get("name")); run(() => renameTeamAction(leagueId, v), () => setEditing(false)); }}>
                  <input name="name" aria-label="Team name" className="input" defaultValue={t.name} maxLength={40} autoFocus />
                  <button className="btn btn-primary" disabled={pending}>Save</button>
                </form>
              ) : (
                <>
                  <div className="min-w-0"><p className="truncate font-bold">{t.name}</p><p className="text-sm text-muted">{t.manager}{t.userId === commissionerId && ", commissioner"}</p></div>
                  <div className="flex gap-2">
                    {mine && <button type="button" className="btn btn-quiet btn-sm" onClick={() => setEditing(true)}>Rename</button>}
                    {canRemove && (confirm === t.id ? (
                      <>
                        <button type="button" className="btn btn-danger btn-sm" disabled={pending} onClick={() => run(() => removeTeamAction(leagueId, t.id), () => { setConfirm(null); if (mine) router.push("/"); })}>{mine ? "Yes, leave" : "Yes, remove"}</button>
                        <button type="button" className="btn btn-quiet btn-sm" onClick={() => setConfirm(null)}>Keep</button>
                      </>
                    ) : <button type="button" className="btn btn-quiet btn-sm" onClick={() => setConfirm(t.id)}>{mine ? "Leave league" : "Remove"}</button>)}
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>
      {confirm && <p className="mt-2 text-sm text-muted">Leaving deletes the team&apos;s lineups and scores for good.{headToHead && " Matchups against it will count against the league average instead, which can change past results."}</p>}
      {error && <p role="alert" className="mt-2 font-semibold text-stop">{error}</p>}
    </section>
  );
}

export function RulesEditor({ leagueId, format, locked, name: initialName, rules: initial }: { leagueId: string; format: LeagueFormat; locked: string | null; name: string; rules: Rules }) {
  const [open, setOpen] = useState(false);
  const [rules, setRules] = useState(initial);
  const [name, setName] = useState(initialName);
  const { pending, error, run } = useAction();
  return (
    <section aria-labelledby="edit">
      <h2 id="edit" className="display text-3xl uppercase">Change the rules</h2>
      {locked ? <p className="mt-1 text-muted">{locked}</p> : !open ? (
        <><p className="mt-1 mb-3 text-muted">You can edit everything here until the first race or draft starts.</p><button type="button" className="btn btn-quiet" onClick={() => setOpen(true)}>Edit rules</button></>
      ) : (
        <form className="mt-3 space-y-4" onSubmit={(e) => { e.preventDefault(); run(() => updateRulesAction(leagueId, { name, ...rules }), () => setOpen(false)); }}>
          <label className="block max-w-md font-semibold">League name<input className="input mt-1 font-normal" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} /></label>
          <RulesFields format={format} value={rules} onChange={setRules} />
          <div className="flex flex-wrap items-center gap-3">
            <button className="btn btn-primary" disabled={pending}>{pending ? "Saving…" : "Save rules"}</button>
            <button type="button" className="btn btn-quiet" onClick={() => { setRules(initial); setName(initialName); setOpen(false); }}>Cancel</button>
            {error && <p role="alert" className="font-semibold text-stop">{error}</p>}
          </div>
        </form>
      )}
    </section>
  );
}

export function LeagueDanger({ leagueId, name }: { leagueId: string; name: string }) {
  const router = useRouter();
  const [typed, setTyped] = useState("");
  const { pending, error, run } = useAction();
  return (
    <section aria-labelledby="delete" className="border-t border-line pt-6">
      <h2 id="delete" className="display text-3xl uppercase">Delete league</h2>
      <p className="mt-1 text-muted">This removes every team, draft and score. It can&apos;t be undone.</p>
      <form className="mt-3 flex max-w-xl flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); run(() => deleteLeagueAction(leagueId, typed), () => router.push("/")); }}>
        <label className="min-w-0 flex-1">Type <strong>{name}</strong> to confirm<input className="input mt-1" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></label>
        <button className="btn btn-danger" disabled={pending || typed.trim() !== name}>Delete league</button>
      </form>
      {error && <p role="alert" className="mt-2 font-semibold text-stop">{error}</p>}
    </section>
  );
}
