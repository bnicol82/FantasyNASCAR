import { lt, sql } from "drizzle-orm";
import { db, newsStories } from "@/lib/db";
import { FeedError } from "@/lib/nascar/feed";
import { claim, track } from "@/lib/sync-state";
import { parseFeed } from "./parse";

const DAY = 86_400_000;
/** Stories older than this are dropped. */
export const KEEP_MS = 365 * DAY;

/** Feeds these sites publish for anyone to read. They hold recent stories only, so ours build up over time. */
const SOURCES = [
  { id: "yahoo", name: "Yahoo Sports", host: "sports.yahoo.com", url: "https://sports.yahoo.com/nascar/rss/" },
  { id: "espn", name: "ESPN", host: "www.espn.com", url: "https://www.espn.com/espn/rss/rpm/news" },
  { id: "motorsport-cup", name: "Motorsport.com", host: "www.motorsport.com", url: "https://www.motorsport.com/rss/nascar-cup/news/" },
  { id: "motorsport", name: "Motorsport.com", host: "www.motorsport.com", url: "https://www.motorsport.com/rss/nascar/news/" },
  { id: "frontstretch", name: "Frontstretch", host: "frontstretch.com", url: "https://frontstretch.com/feed/" },
];
type Source = (typeof SOURCES)[number];

/** The race simulator serves its own headlines, so demos and tests never touch the real sites. */
const feedUrl = (s: Source) => (process.env.NASCAR_FEED_BASE ? `${process.env.NASCAR_FEED_BASE.replace(/\/$/, "")}/news/${s.id}.xml` : s.url);

async function syncSource(source: Source) {
  const res = await fetch(feedUrl(source), {
    cache: "no-store",
    // Without a language ESPN picks an edition by itself, and it can be the Spanish one.
    headers: { accept: "application/rss+xml, application/xml, text/xml", "accept-language": "en-US,en;q=0.9", "user-agent": "Mozilla/5.0 (compatible; RSS reader)" },
    signal: AbortSignal.timeout(10_000),
  }).catch((e: Error) => { throw new FeedError(`${source.name} unreachable (${e.message})`); });
  if (!res.ok) throw new FeedError(`${source.name} returned ${res.status}`, res.status);
  const oldest = Date.now() - KEEP_MS;
  const stories = parseFeed(await res.text(), source.name, source.host).filter((s) => s.publishedAt.getTime() > oldest);
  // Two feeds can carry one story and sync together. A fixed order keeps them from deadlocking.
  const rows = [...new Map(stories.map((s) => [s.id, s])).values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  if (!rows.length) return 0;
  await db.insert(newsStories).values(rows).onConflictDoUpdate({
    target: newsStories.id,
    set: { title: sql`excluded.title`, words: sql`excluded.words` },
  });
  return rows.length;
}

export async function refreshNews(force = false) {
  await Promise.all(
    SOURCES.map(async (source) => {
      const key = `news:${source.id}`;
      if (await claim(key, force ? 0 : 30 * 60_000)) await track(key, () => syncSource(source));
    }),
  );
  if (await claim("news-cleanup", DAY)) await track("news-cleanup", () => db.delete(newsStories).where(lt(newsStories.publishedAt, new Date(Date.now() - KEEP_MS))));
}
