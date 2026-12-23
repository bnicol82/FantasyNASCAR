import { XMLParser } from "fast-xml-parser";

export type Story = { id: string; source: string; title: string; url: string; words: string; publishedAt: Date };

/** Plain lowercase words with single spaces, so "Suárez's" and "A.J." compare the way people type them. */
export function toWords(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/'s\b/g, "")
    .replace(/[.']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Regular expression that finds a driver in toWords() text. Reporters drop "Jr." and spell out middle initials, so
 * "John H. Nemechek" also has to match "John Hunter Nemechek".
 */
export function namePattern(fullName: string): string | null {
  const parts = toWords(fullName).split(" ").filter((w) => !["jr", "sr", "ii", "iii", "iv"].includes(w));
  // A lone surname like "Bell" would match far too much.
  if (parts.length < 2) return null;
  const body = parts.map((w, i) => (i > 0 && i < parts.length - 1 && w.length === 1 ? `${w}[a-z]*` : w)).join(" ");
  return `(^| )${body}( |$)`;
}

const parser = new XMLParser({ htmlEntities: true, parseTagValue: false, trimValues: true, isArray: (name) => name === "item" || name === "category" });
const text = (v: unknown): string => (typeof v === "string" ? v : v && typeof v === "object" && "#text" in v ? String(v["#text"]) : "");
/** Tags removed, and any entities the publisher escaped twice turned back into characters. */
const plain = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (_, n: string) => String.fromCodePoint(Math.min(Number(/^x/i.test(n) ? `0${n}` : n), 0x10ffff)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Reads an RSS feed. Yahoo republishes other outlets, so the writer's outlet is named when the feed gives one. Stories without a headline, a date or a link to the publisher's own site are skipped.
 */
export function parseFeed(xml: string, source: string, host: string): Story[] {
  const items = parser.parse(xml)?.rss?.channel?.item;
  if (!Array.isArray(items)) throw new Error("Not an RSS feed");
  return items.flatMap((item): Story[] => {
    const title = plain(text(item.title));
    const publishedAt = new Date(text(item.pubDate));
    const link = URL.parse(text(item.link));
    if (!title || Number.isNaN(publishedAt.getTime()) || link?.protocol !== "https:" || link.hostname !== host) return [];
    const outlet = plain(text(item.source));
    const tags = (Array.isArray(item.category) ? item.category : []).map(text);
    return [{
      id: `${link.hostname}${link.pathname}`,
      source: outlet && outlet !== source ? `${outlet} on ${source}` : source,
      title,
      url: link.href,
      words: toWords([title, plain(text(item.description)), ...tags].join(" ")),
      publishedAt,
    }];
  });
}
