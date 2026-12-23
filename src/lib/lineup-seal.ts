import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/**
 * Lineups for races that haven't locked are encrypted in the database, so someone looking through the tables can't
 * read an opponent's picks. The key comes from the server's own secret, which isn't in the database.
 */
const MARK = "sealed:";
/** Every sealed list is the same length, so not even the number of drivers shows. */
const SIZE = 256;

const key = () => {
  const secret = process.env.BETTER_AUTH_SECRET;
  return secret ? Buffer.from(hkdfSync("sha256", secret, "", "lineups before they lock", 32)) : null;
};

export function sealIds(ids: number[]): number[] | string {
  const k = key();
  // Only scripts and tests run without the secret. The site won't start without one.
  if (!k) return ids;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", k, iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(ids).padEnd(SIZE)), cipher.final()]);
  return MARK + Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

export const isSealed = (stored: unknown): stored is string => typeof stored === "string" && stored.startsWith(MARK);

/** Null when it was sealed with a different secret. */
export function openIds(stored: unknown): number[] | null {
  if (!isSealed(stored)) return stored as number[];
  const k = key();
  if (!k) return null;
  try {
    const raw = Buffer.from(stored.slice(MARK.length), "base64");
    const decipher = createDecipheriv("aes-256-gcm", k, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString());
  } catch {
    return null;
  }
}
