import type { Metadata } from "next";
import { Pencil } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { LeagueTabs } from "@/components/league-tabs";
import { TeamBadge } from "@/components/team-badge";
import { FORMAT_INFO, isHeadToHead } from "@/lib/game/settings";
import { plural } from "@/lib/format";
import { seriesShort } from "@/lib/nascar/series";
import { getLeague, requireMember } from "@/lib/services/leagues";
import { settleLeague } from "@/lib/services/lineups";
import { getLeagueScores } from "@/lib/services/scores";
import { standingLine } from "@/lib/standing";

type Props = { children: ReactNode; params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const league = await getLeague((await params).id);
  return { title: { default: league?.name ?? "League", template: `%s | ${league?.name ?? "League"}` } };
}

export default async function LeagueLayout({ children, params }: Props) {
  const { league, team, teams } = await requireMember((await params).id);
  await settleLeague(league);
  const { standings } = await getLeagueScores(league.id);
  const line = standingLine(standings.find((s) => s.teamId === team.id)!);
  return (
    <>
      <div className="border-b border-line bg-panel">
        <div className="mx-auto flex max-w-6xl flex-wrap items-end justify-between gap-x-6 gap-y-1 px-4 pt-4">
          <div className="min-w-0">
            <h1 className="display truncate text-3xl uppercase">{league.name}</h1>
            <p className="text-muted">{FORMAT_INFO[league.format].name}{isHeadToHead(league.settings) && ", head to head"}, {seriesShort(league.seriesId)} {league.season}, {plural(teams.length, "team")}</p>
          </div>
          <Link href={`/leagues/${league.id}/team`} className="group flex min-w-0 items-center gap-2 text-muted">
            <TeamBadge team={team} size="sm" />
            <span className="min-w-0"><strong className="text-ink underline-offset-4 group-hover:text-action group-hover:underline">{team.name}</strong>{line && `, ${line}`}</span>
            <Pencil className="size-4 shrink-0 group-hover:text-action" aria-label="Edit team" />
          </Link>
        </div>
        <LeagueTabs leagueId={league.id} drafts={league.format !== "weekly_starts"} />
      </div>
      {children}
    </>
  );
}
