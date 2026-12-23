import { desc, sql } from "drizzle-orm";
import { cache } from "react";
import { db, newsStories } from "@/lib/db";
import { namePattern, toWords } from "@/lib/news/parse";
import { refreshNews } from "@/lib/news/sync";

export type Headline = { id: string; source: string; title: string; url: string; publishedAt: Date };

/** Recent stories that mention a driver, newest first. */
export const getDriverNews = cache(async (fullName: string, limit = 12): Promise<Headline[]> => {
  const pattern = namePattern(fullName);
  if (!pattern) return [];
  const find = async () => {
    const rows = await db
      .select({ id: newsStories.id, source: newsStories.source, title: newsStories.title, url: newsStories.url, publishedAt: newsStories.publishedAt })
      .from(newsStories)
      .where(sql`${newsStories.words} ~ ${pattern}`)
      .orderBy(desc(newsStories.publishedAt))
      .limit(limit * 2);
    // The same story often runs on its own site and on Yahoo.
    return [...new Map(rows.map((r) => [toWords(r.title), r])).values()].slice(0, limit);
  };
  const found = await find();
  if (found.length) return found;
  // Right after the first deploy there are no stories at all yet, so wait for them once.
  const [any] = await db.select({ id: newsStories.id }).from(newsStories).limit(1);
  if (any) return found;
  await refreshNews();
  return find();
});
