import { eq, lt } from "drizzle-orm";
import { db, syncState } from "@/lib/db";
import { FeedError } from "@/lib/nascar/feed";

/** Claim a refresh. Only one caller gets `true` per interval, however many requests arrive together. */
export async function claim(key: string, everyMs: number): Promise<boolean> {
  const rows = await db
    .insert(syncState)
    .values({ key, attemptedAt: new Date() })
    .onConflictDoUpdate({
      target: syncState.key,
      set: { attemptedAt: new Date() },
      setWhere: lt(syncState.attemptedAt, new Date(Date.now() - everyMs)),
    })
    .returning({ key: syncState.key });
  return rows.length > 0;
}

export async function track<T>(key: string, work: () => Promise<T>): Promise<T | null> {
  try {
    const result = await work();
    await db.update(syncState).set({ succeededAt: new Date(), error: null }).where(eq(syncState.key, key));
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!(error instanceof FeedError)) console.error(`[sync] ${key}`, error);
    await db.update(syncState).set({ error: message.slice(0, 500) }).where(eq(syncState.key, key));
    return null;
  }
}
