"use client";

import { Search, Star, Volume2 } from "lucide-react";
import { useEffect, useState } from "react";
import useSWRInfinite from "swr/infinite";
import { Sheet } from "@/components/sheet";
import { getJson } from "@/lib/get-json";
import type { Media, MediaKind, MediaPage } from "@/lib/klipy";

const TABS = [["gif", "GIFs"], ["meme", "Memes"], ["clip", "Clips"], ["sticker", "Stickers"], ["saved", "Saved"], ["recent", "Recent"]] as const;
type Tab = (typeof TABS)[number][0];

/** What people in a racing league tend to need in a hurry. */
const IDEAS = [["Racing", "nascar"], ["Trash talk", "trash talk"], ["Big wreck", "car crash"], ["Burnout", "burnout"], ["Victory lap", "victory"], ["Pit stop", "pit stop"], ["Road rage", "road rage"], ["Bad luck", "bad luck"], ["Facepalm", "facepalm"], ["Checkered flag", "checkered flag"], ["Goodbye", "bye bye"]] as const;

/** Kept on this device only. */
const KEEP = { saved: 80, recent: 40 };
const read = (list: keyof typeof KEEP): Media[] => {
  try {
    const found = JSON.parse(localStorage.getItem(`chat.${list}`) ?? "[]");
    return Array.isArray(found) ? found.filter((m) => typeof m?.url === "string" && m.url.startsWith("https://")) : [];
  } catch {
    return [];
  }
};
const write = (list: keyof typeof KEEP, items: Media[]) => {
  try { localStorage.setItem(`chat.${list}`, JSON.stringify(items.slice(0, KEEP[list]))); } catch { /* Private browsing can refuse. It's only a convenience. */ }
};
export const rememberSent = (media: Media) => write("recent", [media, ...read("recent").filter((m) => m.url !== media.url)]);

export function GifPicker({ onPick, onClose }: { onPick: (media: Media, search: string) => void; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("gif");
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [saved, setSaved] = useState(() => read("saved"));
  useEffect(() => {
    const t = setTimeout(() => setQ(typed.trim()), 350);
    return () => clearTimeout(t);
  }, [typed]);

  const here = tab === "saved" || tab === "recent";
  const { data, error, size, setSize, isValidating } = useSWRInfinite<MediaPage>(
    (i, before) => (here || (before && !before.more) ? null : `/api/gifs?${new URLSearchParams({ kind: tab as MediaKind, q, page: String(i + 1) })}`),
    getJson,
    { revalidateOnFocus: false, revalidateFirstPage: false, keepPreviousData: false, shouldRetryOnError: false },
  );
  const matches = (m: Media) => !q || m.title.toLowerCase().includes(q.toLowerCase());
  // Results can shift between pages, so the same one may come back twice.
  const items = here ? (tab === "saved" ? saved : read("recent")).filter(matches) : [...new Map((data ?? []).flatMap((p) => p.items).map((m) => [m.id, m])).values()];
  const isSaved = (m: Media) => saved.some((s) => s.url === m.url);
  const save = (m: Media) => { const next = isSaved(m) ? saved.filter((s) => s.url !== m.url) : [m, ...saved]; setSaved(next); write("saved", next); };
  const idea = (search: string) => { setTyped(search); setQ(search); if (here) setTab("gif"); };

  return (
    <Sheet title="GIFs and more" onClose={onClose} className="h-[85dvh] sm:h-[40rem]">
      <div className="shrink-0 space-y-3 px-4 pt-3">
        <label className="relative block"><span className="sr-only">Search KLIPY</span>
          <Search className="pointer-events-none absolute top-3 left-3 size-4 text-muted" aria-hidden />
          <input className="input pl-9" type="search" enterKeyHint="search" placeholder={here ? `Search your ${tab} ones` : "Search KLIPY"} maxLength={60} value={typed} onChange={(e) => setTyped(e.target.value)} />
        </label>
        <div className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]" role="group" aria-label="Quick searches">
          {IDEAS.map(([label, search]) => <button key={search} type="button" aria-pressed={typed === search} className={`shrink-0 rounded-full border px-3 py-1 text-sm font-semibold ${typed === search ? "border-action bg-you" : "border-line hover:bg-inset"}`} onClick={() => idea(typed === search ? "" : search)}>{label}</button>)}
        </div>
        <div className="flex justify-between border-b border-line" role="group" aria-label="What to look for">
          {TABS.map(([id, label]) => <button key={id} type="button" aria-pressed={tab === id} className={`-mb-px border-b-2 px-1 py-2 text-sm font-semibold ${tab === id ? "border-action" : "border-transparent text-muted hover:text-ink"}`} onClick={() => setTab(id)}>{label}</button>)}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4" aria-live="polite" aria-busy={isValidating}>
        {error && !here && <p role="alert" className="font-semibold text-stop">{(error as Error).message}</p>}
        {!error && !items.length && (here || !isValidating) && (
          <p className="text-muted">{tab === "saved" ? (saved.length ? "None of your saved ones match." : "Tap the star on anything to keep it here, on this device.") : tab === "recent" ? "What you send shows up here, on this device." : "Nothing found. Try another word."}</p>
        )}
        {!items.length && !here && isValidating && <p className="text-muted">Looking…</p>}
        <ul className="columns-2 gap-2 sm:columns-3">
          {items.map((m) => (
            <li key={`${m.kind} ${m.id}`} className="relative mb-2 break-inside-avoid">
              <button type="button" className={`block w-full overflow-hidden rounded-md hover:opacity-85 ${m.kind === "sticker" ? "" : "bg-inset"}`} style={{ aspectRatio: `${m.width} / ${m.height}` }} aria-label={`Add ${m.title || m.kind}`} onClick={() => onPick(m, here ? "" : q)}>
                <img src={m.preview} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover" />
                {m.kind === "clip" && <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-sm bg-black/65 px-1.5 py-0.5 text-xs font-semibold text-white"><Volume2 className="size-3" aria-hidden />Clip</span>}
              </button>
              <button type="button" className="absolute top-1 right-1 grid size-8 place-items-center rounded-full bg-black/55 text-white" aria-pressed={isSaved(m)} aria-label={`Save ${m.title || m.kind}`} onClick={() => save(m)}><Star className={`size-4 ${isSaved(m) ? "fill-flag-yellow text-flag-yellow" : ""}`} aria-hidden /></button>
            </li>
          ))}
        </ul>
        {!here && data?.at(-1)?.more && <button type="button" className="btn btn-quiet mt-2 w-full" disabled={isValidating} onClick={() => void setSize(size + 1)}>{isValidating ? "Loading…" : "Show more"}</button>}
      </div>
      <p className="shrink-0 border-t border-line px-4 py-2 text-center text-xs text-muted">Powered by KLIPY</p>
    </Sheet>
  );
}
