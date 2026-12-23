import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import sharp, { type Sharp } from "sharp";
import { db, teamLogos, teams } from "@/lib/db";
import { iconLogo, type TeamIcon } from "@/lib/team-logo";
import { GameError } from "./leagues";

export const LOGO_SIZE = 256;

/** Draws an upload again as a new picture, which drops anything hidden in the file, like where a photo was taken. */
export async function redraw(upload: Buffer, draw: (picture: Sharp) => Sharp) {
  try {
    const picture = sharp(upload, { limitInputPixels: 25_000_000 });
    const { format } = await picture.metadata();
    // The browser sends one of these. SVG in particular can carry scripts, so it's never read here.
    if (!["png", "jpeg", "webp"].includes(format ?? "")) throw new Error(`Unexpected format ${format}`);
    return await draw(picture.rotate()).toBuffer({ resolveWithObject: true });
  } catch {
    throw new GameError("We couldn't read that picture. Try a PNG or JPEG.");
  }
}

/** A small square WebP. */
export const processLogo = async (upload: Buffer): Promise<Buffer> =>
  (await redraw(upload, (picture) => picture.resize(LOGO_SIZE, LOGO_SIZE, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ quality: 88 }))).data;

export type LogoChange = { kind: "icon"; icon: TeamIcon; color: number } | { kind: "picture"; upload: Buffer } | { kind: "initials" };

/** Leave `logo` out to keep the one the team has. */
export async function updateTeam(teamId: string, input: { name: string; catchphrase: string | null; logo?: LogoChange }) {
  const { logo } = input;
  const image = logo?.kind === "picture" ? await processLogo(logo.upload) : null;
  await db.transaction(async (tx) => {
    const value = image ? createHash("sha256").update(image).digest("hex").slice(0, 12) : logo?.kind === "icon" ? iconLogo(logo.icon, logo.color) : null;
    await tx.update(teams).set({ name: input.name, catchphrase: input.catchphrase, ...(logo && { logo: value }) }).where(eq(teams.id, teamId));
    if (image) await tx.insert(teamLogos).values({ teamId, image }).onConflictDoUpdate({ target: teamLogos.teamId, set: { image } });
    else if (logo) await tx.delete(teamLogos).where(eq(teamLogos.teamId, teamId));
  });
}

/** Only for people in the same league, or in a later season of it, where the trophy room shows who won. */
export async function getLogo(teamId: string, userId: string) {
  const [row] = await db
    .select({ image: teamLogos.image, version: teams.logo, leagueId: teams.leagueId })
    .from(teamLogos)
    .innerJoin(teams, eq(teams.id, teamLogos.teamId))
    .where(eq(teamLogos.teamId, teamId));
  if (!row) return null;
  const member = await db.execute(sql`
    with recursive seasons(id) as (
      select ${row.leagueId}::uuid
      union
      select leagues.id from leagues join seasons on leagues.previous_id = seasons.id
    )
    select 1 from teams join seasons on teams.league_id = seasons.id where teams.user_id = ${userId} limit 1`);
  return member.rows.length ? row : null;
}
