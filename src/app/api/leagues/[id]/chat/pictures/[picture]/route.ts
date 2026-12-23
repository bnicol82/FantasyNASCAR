import { getUser } from "@/lib/auth";
import { getPicture } from "@/lib/services/chat";
import { requireMember } from "@/lib/services/leagues";

/** A picture from the chat, for the league's own managers. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string; picture: string }> }) {
  const { id, picture } = await params;
  if (!(await getUser())) return new Response("Sign in to see this.", { status: 401 });
  const { league, team } = await requireMember(id);
  const image = /^[0-9a-f-]{36}$/i.test(picture) ? await getPicture(league, team.id, picture) : null;
  if (!image) return new Response("Not found", { status: 404 });
  // A picture never changes, so each device only needs to load it once.
  return new Response(new Uint8Array(image), { headers: { "content-type": "image/webp", "x-content-type-options": "nosniff", "cache-control": "private, max-age=31536000, immutable" } });
}
