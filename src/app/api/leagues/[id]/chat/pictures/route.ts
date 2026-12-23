import { getUser } from "@/lib/auth";
import { savePicture } from "@/lib/services/chat";
import { GameError, requireMember } from "@/lib/services/leagues";

/** The browser shrinks pictures first, so this is generous. Vercel's own limit is 4.5 MB. */
const MOST_BYTES = 4_000_000;

/** Takes one picture, to be sent with a message afterward. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getUser())) return Response.json({ error: "Sign in again to add pictures." }, { status: 401 });
  const { league, team } = await requireMember((await params).id);
  // Other sites can't send this type without asking the browser's permission first.
  if (!/^image\//.test(request.headers.get("content-type") ?? "")) return Response.json({ error: "That isn't a picture." }, { status: 415 });
  if (Number(request.headers.get("content-length")) > MOST_BYTES) return Response.json({ error: "That picture is too big." }, { status: 413 });
  const upload = Buffer.from(await request.arrayBuffer());
  if (upload.length > MOST_BYTES) return Response.json({ error: "That picture is too big." }, { status: 413 });
  try {
    return Response.json(await savePicture(league, team.id, upload));
  } catch (e) {
    if (e instanceof GameError) return Response.json({ error: e.message }, { status: 422 });
    throw e;
  }
}
