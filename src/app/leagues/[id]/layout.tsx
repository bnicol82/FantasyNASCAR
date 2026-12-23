import type { Metadata } from "next";
import type { ReactNode } from "react";
import { LeagueTabs } from "@/components/league-tabs";
import { FORMAT_INFO, isHeadToHead } from "@/lib/game/settings";
import { ordinal, plural, points, record } from "@/lib/format";
import { seriesShort } from "@/lib/nascar/series";
import { getLeague, requireMember } from "@/lib/services/leagues";
import { settleLeague } from "@/lib/services/lineups";
import { getLeagueScores } from "@/lib/services/scores";

type Props = { children: ReactNode; params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const league = await getLeague((await params).id);
  return { title: { default: league?.name ?? "League", template: `%s | ${league?.name ?? "League"}` } };
}

export default async function LeagueLayout({ children, params }: Props) {
  const { league, team, teams } = await requireMember((await params).id);
  await settleLeague(league);
  const { standings } = await getLeagueScores(league.id);
  const mine = standings.find((s) => s.teamId === team.id)!;
  return (
    <>
      <div className="border-b border-line bg-panel">
        <div className="mx-auto flex max-w-6xl flex-wrap items-end justify-between gap-x-6 gap-y-1 px-4 pt-4">
          <div className="min-w-0">
            <h1 className="display truncate text-3xl uppercase">{league.name}</h1>
            <p className="text-muted">{FORMAT_INFO[league.format].name}{isHeadToHead(league.settings) && ", head to head"}, {seriesShort(league.seriesId)} {league.season}, {plural(teams.length, "team")}</p>
          </div>
          <p className="text-muted">
            <strong className="text-ink">{team.name}</strong>
            {mine.points > 0 && <>, {ordinal(mine.rank)} {mine.record ? `at ${record(mine.record)}, ` : "with "}{points(mine.points)} points</>}
          </p>
        </div>
        <LeagueTabs leagueId={league.id} drafts={league.format !== "weekly_starts"} />
      </div>
      {children}
    </>
  );
}
