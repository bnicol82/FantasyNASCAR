import { timingSafeEqual } from "node:crypto";
import { refreshAll } from "@/lib/nascar/sync";
import { sweepPictures } from "@/lib/services/chat";
import { settleAllLeagues } from "@/lib/services/lineups";
import { postAllRecaps } from "@/lib/services/recap";
import { sendReminders } from "@/lib/services/reminders";
import { claim } from "@/lib/sync-state";

export const maxDuration = 60;

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const wanted = Buffer.from(`Bearer ${secret}`);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

/**
 * Hourly job (see vercel.json). Sends lineup reminders, opens bids, posts race recaps and keeps leagues current when nobody is looking.
 * Once a day it reads everything from NASCAR again; otherwise only what's gone stale.
 */
export async function GET(request: Request) {
  if (!authorized(request)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const force = await claim("daily", 20 * 3600_000);
  // A reminder still has to go out when NASCAR's feed is down.
  const sync = await refreshAll({ budgetMs: 30_000, force }).catch((e) => void console.error("[sync]", e));
  const settled = await settleAllLeagues();
  const reminders = await sendReminders();
  const recaps = await postAllRecaps();
  await sweepPictures();
  return Response.json({ ...sync, ...settled, ...reminders, ...recaps });
}
