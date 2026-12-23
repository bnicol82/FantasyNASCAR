export const TEAM_ICONS = [
  "flag", "flame", "zap", "rocket", "trophy", "crown", "star", "skull", "ghost", "bomb", "swords", "shield", "target", "hammer", "wrench", "gauge",
  "fuel", "car", "timer", "beer", "guitar", "anchor", "mountain", "snowflake", "dog", "cat", "bird", "rabbit", "fish", "turtle",
] as const;
export type TeamIcon = (typeof TEAM_ICONS)[number];

/** Every color is dark enough to carry white. */
export const TEAM_COLORS = ["#b3123a", "#c2410c", "#8a5a00", "#1c7a45", "#0f6e84", "#14408c", "#6d3fb0", "#2b2f36"] as const;

export type Logo = { kind: "icon"; icon: TeamIcon; color: number } | { kind: "picture"; version: string } | { kind: "initials" };

export const iconLogo = (icon: TeamIcon, color: number) => `icon:${icon}:${color}`;

export function parseLogo(logo: string | null): Logo {
  if (!logo) return { kind: "initials" };
  const [, icon, color] = /^icon:([a-z]+):(\d+)$/.exec(logo) ?? [];
  if (icon) return (TEAM_ICONS as readonly string[]).includes(icon) ? { kind: "icon", icon: icon as TeamIcon, color: Number(color) % TEAM_COLORS.length } : { kind: "initials" };
  return { kind: "picture", version: logo };
}

/** Up to two letters, for teams without a logo. */
export const initials = (name: string) =>
  name.split(/[^\p{L}\p{N}']+/u).filter(Boolean).slice(0, 2).map((word) => [...word][0]!.toUpperCase()).join("") || "?";

/** The same team always gets the same color until it picks one. */
export const teamColor = (teamId: string) => [...teamId].reduce((sum, c) => sum + c.charCodeAt(0), 0) % TEAM_COLORS.length;
