"use client";

import { ImageUp, Lock, Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { addFullTimeAction, dropFullTimeAction, updateTeamAction, type TeamInput } from "@/app/actions";
import { DriverRow, type RowDriver } from "@/components/driver";
import { ICONS, TeamBadge } from "@/components/team-badge";
import { useAction } from "@/components/use-action";
import { plural } from "@/lib/format";
import { iconLogo, parseLogo, TEAM_COLORS, TEAM_ICONS, teamColor } from "@/lib/team-logo";

type Team = { id: string; name: string; logo: string | null; catchphrase: string | null };
const COLOR_NAMES = ["Red", "Orange", "Gold", "Green", "Teal", "Blue", "Purple", "Black"];
const SIZE = 256;

const load = (file: File) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("unreadable"));
    img.src = URL.createObjectURL(file);
  });

/** Shrinks a picture to a small square here, so a big phone photo never has to be sent. */
function square(img: HTMLImageElement, crop: boolean): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const [w, h] = [img.naturalWidth || SIZE, img.naturalHeight || SIZE];
  const scale = (crop ? Math.max : Math.min)(SIZE / w, SIZE / h);
  const c = canvas.getContext("2d")!;
  c.imageSmoothingQuality = "high";
  c.drawImage(img, (SIZE - w * scale) / 2, (SIZE - h * scale) / 2, w * scale, h * scale);
  return canvas.toDataURL("image/png");
}

export function TeamForm({ leagueId, team }: { leagueId: string; team: Team }) {
  const [name, setName] = useState(team.name);
  const [catchphrase, setCatchphrase] = useState(team.catchphrase ?? "");
  /** Undefined until it's changed. */
  const [logo, setLogo] = useState<TeamInput["logo"]>();
  const [upload, setUpload] = useState<{ img: HTMLImageElement; crop: boolean; src: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const { pending, error, setError, run } = useAction();

  const stored = parseLogo(team.logo);
  const now = logo ?? (stored.kind === "picture" ? null : stored);
  const color = now?.kind === "icon" ? now.color : stored.kind === "icon" ? stored.color : teamColor(team.id);
  const shown = logo ? (logo.kind === "icon" ? iconLogo(logo.icon, logo.color) : null) : team.logo;
  const dirty = name !== team.name || catchphrase !== (team.catchphrase ?? "") || logo !== undefined;

  const change = (next: TeamInput["logo"]) => { setLogo(next); if (next?.kind !== "picture") setUpload(null); setSaved(false); setError(null); };
  const picture = (img: HTMLImageElement, crop: boolean) => {
    const src = square(img, crop);
    setUpload({ img, crop, src });
    change({ kind: "picture", upload: src.slice(src.indexOf(",") + 1) });
  };
  const choose = async (f: File | undefined) => {
    if (!f) return;
    try {
      picture(await load(f), false);
    } catch {
      setError("We couldn't read that picture. Try a PNG or JPEG.");
    }
  };
  const save = () =>
    run(() => updateTeamAction(leagueId, { name, catchphrase, logo }), () => { setLogo(undefined); setUpload(null); setSaved(true); });

  const option = "rounded-md border-2 p-1.5";
  return (
    <section aria-labelledby="profile">
      <h2 id="profile" className="display mb-3 text-3xl uppercase">Team profile</h2>
      <form className="panel grid gap-x-10 gap-y-6 p-4 sm:p-5 lg:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="space-y-4">
          <div className="flex items-center gap-4">
            <TeamBadge team={{ id: team.id, name: name || team.name, logo: shown }} size="lg" src={upload?.src} />
            <div className="min-w-0">
              <p className="display text-3xl wrap-anywhere">{name || team.name}</p>
              {catchphrase && <p className="mt-1 wrap-anywhere text-muted italic">&ldquo;{catchphrase}&rdquo;</p>}
            </div>
          </div>
          <label className="block font-semibold">Team name<input className="input mt-1 font-normal" value={name} onChange={(e) => { setName(e.target.value); setSaved(false); }} required minLength={2} maxLength={40} /></label>
          <label className="block font-semibold">Catchphrase
            <input className="input mt-1 font-normal" value={catchphrase} onChange={(e) => { setCatchphrase(e.target.value); setSaved(false); }} maxLength={80} placeholder="Rubbin' is racin'" />
            <span className="mt-1 block text-sm font-normal text-muted">Everyone in the league sees it. Up to 80 characters.</span>
          </label>
        </div>

        <fieldset className="min-w-0">
          <legend className="font-semibold">Team logo</legend>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input ref={file} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-label="Logo picture" onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ""; }} />
            <button type="button" className="btn btn-quiet" onClick={() => file.current?.click()}><ImageUp className="size-4" aria-hidden />Upload a picture</button>
            <button type="button" className="btn btn-quiet" aria-pressed={now?.kind === "initials"} onClick={() => change({ kind: "initials" })}>Use initials</button>
          </div>
          {upload && upload.img.naturalWidth !== upload.img.naturalHeight && (
            <label className="mt-3 flex items-center gap-2"><input type="checkbox" className="size-5 accent-(--action)" checked={upload.crop} onChange={(e) => picture(upload.img, e.target.checked)} />Crop it to fill the square</label>
          )}
          <p className="mt-4 text-muted">Or pick an icon and a color.</p>
          <div className="mt-2 grid grid-cols-8 gap-1.5 sm:grid-cols-10">
            {TEAM_ICONS.map((icon) => {
              const Icon = ICONS[icon];
              const on = now?.kind === "icon" && now.icon === icon;
              return <button key={icon} type="button" aria-label={`${icon} icon`} aria-pressed={on} onClick={() => change({ kind: "icon", icon, color })} className={`${option} grid aspect-square place-items-center ${on ? "border-action bg-you" : "border-line hover:bg-inset"}`}><Icon className="size-5" aria-hidden /></button>;
            })}
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {TEAM_COLORS.map((c, i) => {
              const on = now?.kind === "icon" && now.color === i;
              return <button key={c} type="button" aria-label={COLOR_NAMES[i]} aria-pressed={on} onClick={() => change({ kind: "icon", icon: now?.kind === "icon" ? now.icon : "flag", color: i })} className={`${option} size-10 ${on ? "border-action" : "border-transparent"}`}><span className="block size-full rounded-[3px] ring-1 ring-line" style={{ background: c }} /></button>;
            })}
          </div>
        </fieldset>

        <div className="flex flex-wrap items-center gap-3 lg:col-span-2">
          <button className="btn btn-primary" disabled={pending || !dirty}>{pending ? "Saving…" : "Save team"}</button>
          <p role={error ? "alert" : "status"} className={error ? "font-semibold text-stop" : "text-muted"}>{error ?? (saved && !dirty ? "Saved." : "")}</p>
        </div>
      </form>
    </section>
  );
}

type Driver = RowDriver & { id: number };

/** A manager's own full-time drivers. */
export function FullTimePicker({ leagueId, slots, picks, drivers }: { leagueId: string; slots: number; picks: { driverId: number; locked: boolean }[]; drivers: Driver[] }) {
  const [choice, setChoice] = useState("");
  const { pending, error, run } = useAction();
  const byId = new Map(drivers.map((d) => [d.id, d]));
  const open = slots - picks.length;
  return (
    <section aria-labelledby="full-time">
      <h2 id="full-time" className="display text-3xl uppercase">Full-time drivers</h2>
      <p className="mt-1 mb-3 max-w-2xl text-muted">
        They can start every race without using up any starts. You can change a pick until the next race begins. After that it&apos;s locked, and only your commissioner can replace the driver, for an injury or a disqualification.
      </p>
      <ul className="panel divide-y divide-line">
        {picks.map(({ driverId, locked }) => {
          const d = byId.get(driverId) ?? { id: driverId, first: "", last: `Driver ${driverId}`, name: `Driver ${driverId}`, photo: null, car: "", team: null };
          return (
            <li key={driverId} className="px-3 py-2.5 sm:px-4">
              <DriverRow driver={d} detail={d.team}>
                {locked ? <span className="flex items-center gap-1.5 text-sm text-muted"><Lock className="size-4" aria-hidden />Locked</span>
                  : <button type="button" className="btn btn-quiet btn-sm" disabled={pending} onClick={() => run(() => dropFullTimeAction(leagueId, driverId))}><X className="size-4" aria-hidden />Remove<span className="sr-only"> {d.name}</span></button>}
              </DriverRow>
            </li>
          );
        })}
        {open > 0 && (
          <li className="p-3 sm:px-4">
            <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); run(() => addFullTimeAction(leagueId, Number(choice)), () => setChoice("")); }}>
              <label className="min-w-0 flex-1 basis-52">{plural(open, "spot")} open
                <select className="input mt-1" value={choice} onChange={(e) => setChoice(e.target.value)} required>
                  <option value="">Choose a driver</option>
                  {drivers.filter((d) => !picks.some((p) => p.driverId === d.id)).map((d) => <option key={d.id} value={d.id}>{d.name}{d.car && ` (${d.car})`}</option>)}
                </select>
              </label>
              <button className="btn btn-primary" disabled={pending || !choice}><Plus className="size-4" aria-hidden />Add driver</button>
            </form>
          </li>
        )}
      </ul>
      {error && <p role="alert" className="mt-2 font-semibold text-stop">{error}</p>}
    </section>
  );
}
