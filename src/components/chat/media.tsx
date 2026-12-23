"use client";

import { ChevronLeft, ChevronRight, Download, Volume2, VolumeX, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Media } from "@/lib/klipy";

export type Picture = { id: string; width: number; height: number };
export const pictureUrl = (leagueId: string, id: string) => `/api/leagues/${leagueId}/chat/pictures/${id}`;

/** Fits something into the chat while its shape is still known, so nothing jumps when it loads. */
const fit = (width: number, height: number, most: number) => {
  const scale = Math.min(1, most / width, most / height);
  return { width: Math.round(width * scale), aspectRatio: `${width} / ${height}` };
};

/** Clips play silently on a loop. Tapping one turns its sound on. */
function Clip({ clip }: { clip: Media }) {
  const video = useRef<HTMLVideoElement>(null);
  const [quiet, setQuiet] = useState(true);
  const Icon = quiet ? VolumeX : Volume2;
  const toggle = () => {
    const v = video.current!;
    if (quiet) v.currentTime = 0;
    v.muted = !quiet;
    void v.play().catch(() => {});
    setQuiet(!quiet);
  };
  return (
    <button type="button" className="relative block max-w-full overflow-hidden rounded-lg" style={fit(clip.width, clip.height, 280)} aria-label={`${clip.title || "Clip"}. ${quiet ? "Turn on sound" : "Mute"}`} onClick={toggle}>
      <video ref={video} src={clip.url} poster={clip.preview} className="size-full object-cover" muted autoPlay loop playsInline preload="metadata" />
      <span className="absolute right-2 bottom-2 grid size-7 place-items-center rounded-full bg-black/65 text-white"><Icon className="size-4" aria-hidden /></span>
    </button>
  );
}

export function MediaView({ media }: { media: Media }) {
  if (media.kind === "clip") return <Clip clip={media} />;
  return <img src={media.url} alt={media.title || media.kind.toUpperCase()} loading="lazy" referrerPolicy="no-referrer" className={`max-w-full ${media.kind === "sticker" ? "" : "rounded-lg"}`} style={fit(media.width, media.height, media.kind === "sticker" ? 160 : 260)} />;
}

export function Pictures({ leagueId, pictures, from }: { leagueId: string; pictures: Picture[]; from: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const label = (i: number) => (pictures.length === 1 ? `Picture from ${from}` : `Picture ${i + 1} of ${pictures.length} from ${from}`);
  const only = pictures.length === 1 ? pictures[0]! : null;
  return (
    <>
      {only ? (
        <button type="button" className="block max-w-full overflow-hidden rounded-lg" style={fit(only.width, only.height, 300)} aria-label={`Open ${label(0)}`} onClick={() => setOpen(0)}><img src={pictureUrl(leagueId, only.id)} alt="" loading="lazy" className="size-full object-cover" /></button>
      ) : (
        <div className="grid w-72 max-w-full grid-cols-2 gap-1 overflow-hidden rounded-lg">
          {pictures.map((p, i) => <button key={p.id} type="button" className={`overflow-hidden ${pictures.length === 3 && i === 0 ? "col-span-2 aspect-2/1" : "aspect-square"}`} aria-label={`Open ${label(i)}`} onClick={() => setOpen(i)}><img src={pictureUrl(leagueId, p.id)} alt="" loading="lazy" className="size-full object-cover" /></button>)}
        </div>
      )}
      {open !== null && <Viewer sources={pictures.map((p) => pictureUrl(leagueId, p.id))} start={open} label={label} onClose={() => setOpen(null)} />}
    </>
  );
}

const round = "grid size-11 place-items-center rounded-full bg-black/60 text-white hover:bg-black/85";

/** One picture at a time, as big as the screen allows. */
function Viewer({ sources, start, label, onClose }: { sources: string[]; start: number; label: (i: number) => string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [at, setAt] = useState(start);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close();
  }, []);
  const go = (by: number) => setAt((now) => Math.min(sources.length - 1, Math.max(0, now + by)));
  return (
    <dialog
      ref={ref} aria-label={label(at)} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (!(e.target as Element).closest("a, button")) onClose(); }}
      onKeyDown={(e) => { if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); }}
      className="on-pit m-0 h-dvh max-h-none w-screen max-w-none place-items-center bg-black/90 backdrop:bg-black/60 open:grid"
    >
      <img src={sources[at]} alt={label(at)} className="max-h-dvh max-w-full object-contain" />
      <div className="fixed inset-x-0 top-0 flex flex-row-reverse items-center justify-between p-3">
        <button type="button" className={round} aria-label="Close" onClick={onClose}><X className="size-5" aria-hidden /></button>
        {sources.length > 1 && <span className="rounded-full bg-black/60 px-3 py-1 text-sm font-semibold text-white tabular-nums">{at + 1} of {sources.length}</span>}
        <a className={round} href={sources[at]} download={`picture-${at + 1}.webp`} aria-label="Save this picture"><Download className="size-5" aria-hidden /></a>
      </div>
      {at > 0 && <button type="button" className={`${round} fixed top-1/2 left-3 -translate-y-1/2`} aria-label="Previous picture" onClick={() => go(-1)}><ChevronLeft className="size-6" aria-hidden /></button>}
      {at < sources.length - 1 && <button type="button" className={`${round} fixed top-1/2 right-3 -translate-y-1/2`} aria-label="Next picture" onClick={() => go(1)}><ChevronRight className="size-6" aria-hidden /></button>}
    </dialog>
  );
}
