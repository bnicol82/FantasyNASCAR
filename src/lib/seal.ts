import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/**
 * Encrypts things other people shouldn't be able to read by looking through the database. The key comes from the
 * server's own secret, which isn't stored there. Each purpose gets a key of its own.
 */
const MARK = "sealed:";

const keyFor = (purpose: string) => {
  const secret = process.env.BETTER_AUTH_SECRET;
  return secret ? Buffer.from(hkdfSync("sha256", secret, "", purpose, 32)) : null;
};

/** Text is padded to `size`, so its length gives nothing away. Null without a secret, which only happens in scripts and tests. */
export function seal(purpose: string, text: string, size = 0): string | null {
  const key = keyFor(purpose);
  if (!key) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(text.padEnd(size)), cipher.final()]);
  return MARK + Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

export const isSealed = (stored: unknown): stored is string => typeof stored === "string" && stored.startsWith(MARK);

/** Null when it was sealed with a different secret. */
export function unseal(purpose: string, stored: string): string | null {
  const key = keyFor(purpose);
  if (!key) return null;
  try {
    const raw = Buffer.from(stored.slice(MARK.length), "base64");
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString();
  } catch {
    return null;
  }
}

/** Lineups are sealed until they lock. Every list is the same length, so not even the number of drivers shows. */
const LINEUPS = "lineups before they lock";
export const sealIds = (ids: number[]): number[] | string => seal(LINEUPS, JSON.stringify(ids), 256) ?? ids;
export function openIds(stored: unknown): number[] | null {
  if (!isSealed(stored)) return stored as number[];
  const text = unseal(LINEUPS, stored);
  return text == null ? null : JSON.parse(text);
}

/** Bids are sealed until everyone's are opened together. */
const BIDS = "bids before they are opened";
export const sealBid = <T>(bid: T): T | string => seal(BIDS, JSON.stringify(bid), 96) ?? bid;
export function openBid<T>(stored: unknown): T | null {
  if (!isSealed(stored)) return stored as T;
  const text = unseal(BIDS, stored);
  return text == null ? null : JSON.parse(text);
}
