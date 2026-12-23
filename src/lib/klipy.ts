export const MEDIA_KINDS = ["gif", "meme", "clip", "sticker"] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

/** Something from KLIPY, as it's shown and stored. Clips are short videos with sound. */
export type Media = { kind: MediaKind; id: string; url: string; preview: string; width: number; height: number; title: string };
export type MediaPage = { items: Media[]; more: boolean };

/** Messages only ever point at KLIPY's own servers. */
export function isKlipyUrl(value: string): boolean {
  const url = URL.parse(value);
  return url !== null && url.protocol === "https:" && !url.port && !url.username && (url.hostname === "klipy.com" || url.hostname.endsWith(".klipy.com"));
}
