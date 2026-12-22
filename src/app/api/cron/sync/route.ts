import { timingSafeEqual } from "node:crypto";
import { refreshAll } from "@/lib/nascar/sync";
import { settleAllLeagues } from "@/lib/services/lineups";

export const maxDuration = 60;

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const wanted = Buffer.from(`Bearer ${secret}`);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

/** Daily job (see vercel.json). Page views also refresh data, so this mainly covers quiet days. */
export async function GET(request: Request) {
  if (!authorized(request)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const sync = await refreshAll({ budgetMs: 40_000, force: true });
  const settled = await settleAllLeagues();
  return Response.json({ ...sync, ...settled });
}
