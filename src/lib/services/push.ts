import { and, eq, inArray } from "drizzle-orm";
import { generateVAPIDKeys, sendNotification } from "web-push";
import { appKeys, db, pushSubscriptions } from "@/lib/db";
import { seal, unseal } from "@/lib/seal";
import { GameError } from "./leagues";

/** What public/sw.js shows. A later message with the same tag replaces the earlier one. */
export type Push = { title: string; body: string; url: string; tag: string };
export type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } };

const SEAL = "notification key";
let known: { publicKey: string; privateKey: string } | undefined;

/** Identifies this site to Apple, Google and Mozilla. Made the first time it's needed, so nobody has to set it up. */
async function vapidKeys() {
  if (known) return known;
  const read = async () => {
    const row = await db.query.appKeys.findFirst({ where: eq(appKeys.name, "push") });
    const privateKey = row && unseal(SEAL, row.privateKey);
    return row && { publicKey: row.publicKey, privateKey };
  };
  let keys = await read();
  if (keys && !keys.privateKey) {
    // Sealed with an old BETTER_AUTH_SECRET. Devices signed up under that key can't be reached, so they start again.
    console.error("[push] The notification key was sealed with a different BETTER_AUTH_SECRET. Making a new one.");
    await db.transaction(async (tx) => {
      await tx.delete(appKeys).where(and(eq(appKeys.name, "push"), eq(appKeys.publicKey, keys!.publicKey)));
      await tx.delete(pushSubscriptions);
    });
    keys = undefined;
  }
  if (!keys) {
    const made = generateVAPIDKeys();
    const sealed = seal(SEAL, made.privateKey);
    if (!sealed) throw new Error("BETTER_AUTH_SECRET is not set.");
    await db.insert(appKeys).values({ name: "push", publicKey: made.publicKey, privateKey: sealed }).onConflictDoNothing();
    // Someone else may have made theirs first.
    keys = await read();
  }
  return (known = { publicKey: keys!.publicKey, privateKey: keys!.privateKey! });
}
export const pushKey = async () => (await vapidKeys()).publicKey;

/** The browser gives us the address to send to, so only accept the services browsers really use. */
const SERVICES = [/^fcm\.googleapis\.com$/, /^([\w-]+\.)*push\.apple\.com$/, /^([\w-]+\.)*push\.services\.mozilla\.com$/, /^([\w-]+\.)*notify\.windows\.com$/];
export function isPushService(endpoint: string): boolean {
  const url = URL.parse(endpoint);
  return url !== null && url.protocol === "https:" && !url.port && !url.username && SERVICES.some((s) => s.test(url.hostname));
}

const MAX_DEVICES = 10;

export async function subscribe(userId: string, { endpoint, keys }: Subscription) {
  if (!isPushService(endpoint)) throw new GameError("This browser's notifications aren't supported.");
  const mine = await db.select({ id: pushSubscriptions.id, endpoint: pushSubscriptions.endpoint }).from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId)).orderBy(pushSubscriptions.createdAt);
  if (!mine.some((s) => s.endpoint === endpoint) && mine.length >= MAX_DEVICES) await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, mine[0]!.id));
  // Someone else may have been signed in on this device before.
  await db.insert(pushSubscriptions).values({ userId, endpoint, ...keys }).onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId, ...keys } });
}

export const unsubscribe = (userId: string, endpoint: string) => db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));

/** Push services want a way to reach whoever is sending. The site's own address will do, but it has to be a secure one. */
const contact = () => {
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const url = process.env.BETTER_AUTH_URL ?? (host && `https://${host}`);
  return url?.startsWith("https://") ? url : "https://example.com";
};

/**
 * Sends to every device these people have turned on. Never throws, because a message that doesn't arrive shouldn't undo
 * what it's about. Returns how many got through and how many might if tried again.
 */
export async function notify(userIds: string[], push: Push): Promise<{ sent: number; failed: number }> {
  const tally = { sent: 0, failed: 0 };
  try {
    const devices = userIds.length ? await db.select().from(pushSubscriptions).where(inArray(pushSubscriptions.userId, userIds)) : [];
    if (!devices.length) return tally;
    const { publicKey, privateKey } = await vapidKeys();
    await Promise.all(devices.map(async (d) => {
      try {
        await sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, JSON.stringify(push), {
          vapidDetails: { subject: contact(), publicKey, privateKey }, TTL: 3 * 3600, urgency: "high", timeout: 8000,
        });
        tally.sent++;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        // The device turned notifications off or removed the app.
        if (status === 404 || status === 410) return void (await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, d.id)));
        tally.failed++;
        console.error(`[push] ${new URL(d.endpoint).hostname} answered ${status ?? (e as Error).message}`);
      }
    }));
  } catch (e) {
    console.error("[push]", e);
  }
  return tally;
}
