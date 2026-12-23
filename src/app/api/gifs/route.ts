import { getUser } from "@/lib/auth";
import { MEDIA_KINDS } from "@/lib/klipy";
import { searchKlipy } from "@/lib/services/klipy";
import { GameError } from "@/lib/services/leagues";

/** ?kind=gif|meme|clip|sticker&q=…&page=… */
export async function GET(request: Request) {
  const user = await getUser();
  if (!user) return Response.json({ error: "Sign in again to search." }, { status: 401 });
  const query = new URL(request.url).searchParams;
  const kind = MEDIA_KINDS.find((k) => k === query.get("kind")) ?? "gif";
  const page = Math.min(50, Math.max(1, Math.trunc(Number(query.get("page"))) || 1));
  try {
    return Response.json(await searchKlipy(user.id, kind, query.get("q") ?? "", page));
  } catch (e) {
    if (e instanceof GameError) return Response.json({ error: e.message }, { status: 503 });
    throw e;
  }
}
