import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { db, teamLogos, teams } from "@/lib/db";
import { iconLogo, type TeamIcon } from "@/lib/team-logo";
import { GameError } from "./leagues";

export const LOGO_SIZE = 256;

/** Redraws an upload as a small square WebP, which also drops anything hidden in the file. */
export async function processLogo(upload: Buffer): Promise<Buffer> {
  try {
    const image = sharp(upload, { limitInputPixels: 25_000_000 });
    const { format } = await image.metadata();
    // The browser sends one of these. SVG in particular can carry scripts, so it's never read here.
    if (!["png", "jpeg", "webp"].includes(format ?? "")) throw new Error(`Unexpected format ${format}`);
    return await image.rotate().resize(LOGO_SIZE, LOGO_SIZE, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ quality: 88 }).toBuffer();
  } catch {
    throw new GameError("We couldn't read that picture. Try a PNG or JPEG.");
  }
}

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

/** Only for people in the same league. */
export async function getLogo(teamId: string, userId: string) {
  const [row] = await db
    .select({ image: teamLogos.image, version: teams.logo, leagueId: teams.leagueId })
    .from(teamLogos)
    .innerJoin(teams, eq(teams.id, teamLogos.teamId))
    .where(eq(teamLogos.teamId, teamId));
  if (!row) return null;
  const [member] = await db.select({ id: teams.id }).from(teams).where(and(eq(teams.leagueId, row.leagueId), eq(teams.userId, userId)));
  return member ? row : null;
}
