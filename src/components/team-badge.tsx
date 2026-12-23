import {
  Anchor, Beer, Bird, Bomb, CarFront, Cat, Crown, Dog, Fish, Flag, Flame, Fuel, Gauge, Ghost, Guitar, Hammer, Mountain, Rabbit, Rocket, Shield,
  Skull, Snowflake, Star, Swords, Target, Timer, Trophy, Turtle, Wrench, Zap, type LucideIcon,
} from "lucide-react";
import { initials, parseLogo, TEAM_COLORS, teamColor, type TeamIcon } from "@/lib/team-logo";

export const ICONS: Record<TeamIcon, LucideIcon> = {
  flag: Flag, flame: Flame, zap: Zap, rocket: Rocket, trophy: Trophy, crown: Crown, star: Star, skull: Skull, ghost: Ghost, bomb: Bomb, swords: Swords,
  shield: Shield, target: Target, hammer: Hammer, wrench: Wrench, gauge: Gauge, fuel: Fuel, car: CarFront, timer: Timer, beer: Beer, guitar: Guitar,
  anchor: Anchor, mountain: Mountain, snowflake: Snowflake, dog: Dog, cat: Cat, bird: Bird, rabbit: Rabbit, fish: Fish, turtle: Turtle,
};

const SIZES = { xs: "size-4 rounded-[3px] text-[0.625rem]", sm: "size-7 rounded-[5px] text-base", md: "size-10 rounded-md text-xl", lg: "size-24 rounded-lg text-5xl" };

export type BadgeTeam = { id: string; name: string; logo: string | null };

/** A team's logo. It always sits next to the team's name, so it's hidden from screen readers. */
export function TeamBadge({ team, size = "md", src }: { team: BadgeTeam; size?: keyof typeof SIZES; /** A picture that isn't saved yet. */ src?: string }) {
  const logo = parseLogo(team.logo);
  const picture = src ?? (logo.kind === "picture" ? `/api/teams/${team.id}/logo?v=${logo.version}` : null);
  const box = `grid shrink-0 place-items-center overflow-hidden ${SIZES[size]}`;
  if (picture) return <span aria-hidden className={`${box} bg-inset`}><img src={picture} alt="" className="size-full object-contain" /></span>;
  const Icon = logo.kind === "icon" ? ICONS[logo.icon] : null;
  return (
    <span aria-hidden className={`${box} text-white`} style={{ background: TEAM_COLORS[logo.kind === "icon" ? logo.color : teamColor(team.id)] }}>
      {Icon ? <Icon className="size-3/5" /> : <span className="display -translate-x-px">{initials(team.name)}</span>}
    </span>
  );
}
