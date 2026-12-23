import { createHmac } from "node:crypto";
import { isKlipyUrl, type Media, type MediaKind, type MediaPage } from "@/lib/klipy";
import { GameError } from "./leagues";

/** GIFs, memes, clips and stickers for the chat. Searches go through here so the key never reaches a browser. */
const base = () => {
  const key = process.env.KLIPY_API_KEY?.trim();
  return key ? `${process.env.KLIPY_API_BASE ?? "https://api.klipy.com"}/api/v1/${encodeURIComponent(key)}` : null;
};
export const hasKlipy = () => base() !== null;

const PATHS: Record<MediaKind, string> = { gif: "gifs", meme: "memes", clip: "clips", sticker: "stickers" };
const PER_PAGE = 24;

/** KLIPY tells people apart to keep its results varied. It gets a scrambled id, never who someone is. */
const anonymous = (userId: string) => createHmac("sha256", process.env.BETTER_AUTH_SECRET ?? "").update(`klipy:${userId}`).digest("hex").slice(0, 24);

type File = { url?: string; width?: number; height?: number };
type Item = {
  slug?: string; title?: string; type?: string;
  /** Sizes (hd, md, sm, xs), then formats. Clips have formats straight away, with their sizes in file_meta. */
  file?: Record<string, Record<string, File> | string>;
  file_meta?: Record<string, File>;
};

const pick = (files: Record<string, File> | undefined, formats: string[]) => formats.map((f) => files?.[f]).find((f) => f?.url);

/** Null when it's an advert, or something this app can't show. */
export function fromKlipy(kind: MediaKind, item: Item): Media | null {
  const { slug, file, file_meta } = item;
  if (!slug || !file || item.type === "ad") return null;
  const still = ["webp", "gif", "png", "jpg"];
  let full: File | undefined, preview: File | undefined;
  if (Object.values(file).some((f) => typeof f === "string")) {
    const flat = Object.fromEntries(Object.entries(file).flatMap(([format, url]) => (typeof url === "string" ? [[format, { ...file_meta?.[format], url }]] : [])));
    full = pick(flat, kind === "clip" ? ["mp4"] : still);
    preview = pick(flat, still);
  } else {
    const size = (name: string) => file[name] as Record<string, File> | undefined;
    const formats = kind === "clip" ? ["mp4"] : still;
    full = pick(size("md"), formats) ?? pick(size("hd"), formats) ?? pick(size("sm"), formats);
    preview = pick(size("sm"), still) ?? pick(size("xs"), still) ?? pick(size("md"), still);
  }
  if (!full?.url || !preview?.url || !isKlipyUrl(full.url) || !isKlipyUrl(preview.url)) return null;
  const side = (n: unknown) => Math.min(2000, Math.max(1, Math.round(Number(n) || 300)));
  const measured = full.width && full.height ? full : preview;
  return { kind, id: slug, url: full.url, preview: preview.url, width: side(measured.width), height: side(measured.height), title: (item.title ?? "").slice(0, 120) };
}

const recent = new Map<string, { at: number; page: MediaPage }>();
const KEEP_MS = 10 * 60_000;

/** What's popular right now, when there's nothing to search for. */
export async function searchKlipy(userId: string, kind: MediaKind, search: string, page: number): Promise<MediaPage> {
  const root = base();
  if (!root) throw new GameError("GIFs aren't set up for this site.");
  const q = search.trim().slice(0, 60).toLowerCase();
  const key = `${kind} ${page} ${q}`;
  const known = recent.get(key);
  if (known && Date.now() - known.at < KEEP_MS) return known.page;
  const query = new URLSearchParams({ page: String(page), per_page: String(PER_PAGE), customer_id: anonymous(userId), ...(q && { q }) });
  try {
    const res = await fetch(`${root}/${PATHS[kind]}/${q ? "search" : "trending"}?${query}`, { signal: AbortSignal.timeout(6000), cache: "no-store" });
    if (!res.ok) throw new Error(`answered ${res.status}`);
    const { data } = (await res.json()) as { data?: { data?: Item[]; has_next?: boolean } };
    const found = { items: (data?.data ?? []).flatMap((item) => fromKlipy(kind, item) ?? []), more: Boolean(data?.has_next) };
    if (recent.size > 300) recent.clear();
    recent.set(key, { at: Date.now(), page: found });
    return found;
  } catch (e) {
    // The address holds the key, so only say what went wrong.
    console.error(`[klipy] ${PATHS[kind]} ${(e as Error).name}: ${(e as Error).message.replaceAll(root, "")}`);
    throw new GameError("KLIPY isn't answering right now. Try again in a moment.");
  }
}

/** KLIPY asks to hear what gets sent. Nothing depends on it, so it never fails. */
export async function shareKlipy(userId: string, { kind, id }: Media, search?: string) {
  const root = base();
  if (!root) return;
  const query = new URLSearchParams({ customer_id: anonymous(userId), ...(search && { q: search.slice(0, 60) }) });
  await fetch(`${root}/${PATHS[kind]}/share/${encodeURIComponent(id)}?${query}`, { method: "POST", signal: AbortSignal.timeout(4000), cache: "no-store" }).catch(() => {});
}
