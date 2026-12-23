import { getUser } from "@/lib/auth";
import { getLogo } from "@/lib/services/teams";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getUser();
  const logo = user && /^[0-9a-f-]{36}$/i.test(id) ? await getLogo(id, user.id) : null;
  if (!logo) return new Response("Not found", { status: 404 });
  // The address changes with the picture, so a match never goes stale.
  const current = new URL(request.url).searchParams.get("v") === logo.version;
  return new Response(new Uint8Array(logo.image), {
    headers: { "content-type": "image/webp", "x-content-type-options": "nosniff", "cache-control": current ? "private, max-age=31536000, immutable" : "private, no-cache" },
  });
}
