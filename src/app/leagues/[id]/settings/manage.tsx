"use client";

import { Check, Copy, MessageCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { deleteLeagueAction, removeTeamAction, replaceFullTimeAction, updateRulesAction } from "@/app/actions";
import { DriverRow, type RowDriver } from "@/components/driver";
import { RulesFields, type Rules } from "@/components/rules-fields";
import { TeamBadge, type BadgeTeam } from "@/components/team-badge";
import { LocalTime } from "@/components/time";
import { useAction } from "@/components/use-action";
import { plural } from "@/lib/format";
import { REPLACE_REASONS, type ReplaceReason } from "@/lib/game/full-time";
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

export function TeamList({ leagueId, teams, myTeamId, isCommissioner, headToHead }: {
  leagueId: string; teams: (BadgeTeam & { catchphrase: string | null; manager: string; commissioner: boolean })[]; myTeamId: string; isCommissioner: boolean; headToHead: boolean;
}) {
  const router = useRouter();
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
              <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
                <TeamBadge team={t} />
                <div className="min-w-0">
                  <p className="truncate font-bold">{t.name}</p>
                  <p className="text-sm text-muted">{t.manager}{t.commissioner && ", commissioner"}</p>
                  {t.catchphrase && <p className="text-sm wrap-anywhere italic">&ldquo;{t.catchphrase}&rdquo;</p>}
                </div>
              </div>
              <div className="flex gap-2">
                {mine ? <Link href={`/leagues/${leagueId}/team`} className="btn btn-quiet btn-sm">Edit team</Link> : <Link href={`/leagues/${leagueId}/chat/private/${t.id}`} className="btn btn-quiet btn-sm"><MessageCircle className="size-4" aria-hidden />Message</Link>}
                {canRemove && (confirm === t.id ? (
                  <>
                    <button type="button" className="btn btn-danger btn-sm" disabled={pending} onClick={() => run(() => removeTeamAction(leagueId, t.id), () => { setConfirm(null); if (mine) router.push("/"); })}>{mine ? "Yes, leave" : "Yes, remove"}</button>
                    <button type="button" className="btn btn-quiet btn-sm" onClick={() => setConfirm(null)}>Keep</button>
                  </>
                ) : <button type="button" className="btn btn-quiet btn-sm" onClick={() => setConfirm(t.id)}>{mine ? "Leave league" : "Remove"}</button>)}
              </div>
            </li>
          );
        })}
      </ul>
      {confirm && <p className="mt-2 text-sm text-muted">Leaving deletes the team&apos;s lineups, scores and private messages for good.{headToHead && " Matchups against it will count against the league average instead, which can change past results."}</p>}
      {error && <p role="alert" className="mt-2 font-semibold text-stop">{error}</p>}
    </section>
  );
}

const REASON: Record<ReplaceReason, string> = { injured: "Injured", disqualified: "Disqualified from racing" };

/** Every team's full-time drivers. The commissioner can replace one who can't race. */
export function FullTimeList({ leagueId, slots, isCommissioner, teams, replaced, drivers }: {
  leagueId: string; slots: number; isCommissioner: boolean; teams: (BadgeTeam & { picks: { driverId: number; locked: boolean }[] })[];
  replaced: { id: string; teamId: string; driverId: number; reason: ReplaceReason; at: string }[]; drivers: (RowDriver & { id: number })[];
}) {
  const [editing, setEditing] = useState<{ teamId: string; driverId: number } | null>(null);
  const [reason, setReason] = useState<ReplaceReason>("injured");
  const [incoming, setIncoming] = useState("");
  const { pending, error, setError, run } = useAction();
  const byId = new Map(drivers.map((d) => [d.id, d]));
  const nameOf = (id: number) => byId.get(id)?.name ?? `Driver ${id}`;
  const close = () => { setEditing(null); setIncoming(""); setReason("injured"); };
  return (
    <section aria-labelledby="full-time">
      <h2 id="full-time" className="display text-3xl uppercase">Full-time drivers</h2>
      <p className="mt-1 mb-3 max-w-2xl text-muted">
        Each team can name {plural(slots, "driver")} who can start every race. Picks show up here once they lock at the start of a race. {isCommissioner ? "You can replace a locked driver who is injured or disqualified from racing." : "After that only the commissioner can replace one, for an injury or a disqualification."}
      </p>
      <ul className="grid gap-3 md:grid-cols-2">
        {teams.map((t) => {
          const locked = t.picks.filter((p) => p.locked);
          return (
            <li key={t.id} className="panel min-w-0 divide-y divide-line">
              <p className="flex items-center gap-2.5 px-4 py-2.5 font-bold"><TeamBadge team={t} size="sm" /><span className="truncate">{t.name}</span></p>
              {locked.length === 0 && <p className="px-4 py-3 text-muted">None locked yet.</p>}
              {locked.map(({ driverId }) => {
                const d = byId.get(driverId) ?? { id: driverId, first: "", last: nameOf(driverId), name: nameOf(driverId), photo: null, car: "", team: null };
                const open = editing?.teamId === t.id && editing.driverId === driverId;
                return (
                  <div key={driverId} className="px-4 py-2.5">
                    <DriverRow driver={d} size="sm" detail={d.team}>
                      {isCommissioner && !open && <button type="button" className="btn btn-quiet btn-sm" onClick={() => { close(); setError(null); setEditing({ teamId: t.id, driverId }); }}>Replace<span className="sr-only"> {d.name}</span></button>}
                    </DriverRow>
                    {open && (
                      <form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => replaceFullTimeAction(leagueId, t.id, driverId, incoming ? Number(incoming) : null, reason), close); }}>
                        <label className="block text-sm font-semibold">Why
                          <select className="input mt-1 font-normal" value={reason} onChange={(e) => setReason(e.target.value as ReplaceReason)}>{REPLACE_REASONS.map((r) => <option key={r} value={r}>{REASON[r]}</option>)}</select>
                        </label>
                        <label className="block text-sm font-semibold">New full-time driver
                          <select className="input mt-1 font-normal" value={incoming} onChange={(e) => setIncoming(e.target.value)}>
                            <option value="">Let the team choose</option>
                            {drivers.filter((x) => !locked.some((p) => p.driverId === x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}{x.car && ` (${x.car})`}</option>)}
                          </select>
                        </label>
                        <div className="flex flex-wrap items-center gap-2">
                          <button className="btn btn-primary btn-sm" disabled={pending}>Replace {d.last}</button>
                          <button type="button" className="btn btn-quiet btn-sm" onClick={close}>Cancel</button>
                          {error && <p role="alert" className="text-sm font-semibold text-stop">{error}</p>}
                        </div>
                      </form>
                    )}
                  </div>
                );
              })}
            </li>
          );
        })}
      </ul>
      {replaced.length > 0 && (
        <ul className="mt-3 space-y-1 text-sm text-muted">
          {replaced.map((r) => <li key={r.id}><LocalTime at={r.at} />: {teams.find((t) => t.id === r.teamId)?.name} replaced {nameOf(r.driverId)} ({REASON[r.reason].toLowerCase()}).</li>)}
        </ul>
      )}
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
      <p className="mt-1 text-muted">This removes every team, draft and score, and takes this season out of the trophy room. It can&apos;t be undone.</p>
      <form className="mt-3 flex max-w-xl flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); run(() => deleteLeagueAction(leagueId, typed), () => router.push("/")); }}>
        <label className="min-w-0 flex-1">Type <strong>{name}</strong> to confirm<input className="input mt-1" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></label>
        <button className="btn btn-danger" disabled={pending || typed.trim() !== name}>Delete league</button>
      </form>
      {error && <p role="alert" className="mt-2 font-semibold text-stop">{error}</p>}
    </section>
  );
}
