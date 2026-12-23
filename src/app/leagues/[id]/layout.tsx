import type { Metadata } from "next";
import { Pencil } from "lucide-react";
import Link from "next/link";
import { after } from "next/server";
import type { ReactNode } from "react";
import { ChatLink } from "@/components/chat/chat-link";
import { LeagueTabs } from "@/components/league-tabs";
import { TeamBadge } from "@/components/team-badge";
import { describeLeague, isOpenPool } from "@/lib/game/settings";
import { plural } from "@/lib/format";
import { seriesShort } from "@/lib/nascar/series";
import { countUnread } from "@/lib/services/chat";
import { getLeague, requireMember } from "@/lib/services/leagues";
import { settleLeague } from "@/lib/services/lineups";
import { postRecaps } from "@/lib/services/recap";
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
  // The hourly job does this too. Here it covers a site without one.
  after(() => postRecaps(league).catch((e) => console.error("[recap]", e)));
  const [{ standings }, unread] = await Promise.all([getLeagueScores(league.id), countUnread(team)]);
  const line = standingLine(standings.find((s) => s.teamId === team.id)!);
  return (
    <>
      <div className="border-b border-line bg-panel">
        <div className="mx-auto flex max-w-6xl flex-wrap items-end justify-between gap-x-6 gap-y-1 px-4 pt-4">
          <div className="min-w-0 flex-1 sm:flex-none">
            <h1 className="display truncate text-3xl uppercase">{league.name}</h1>
            <p className="text-muted">{describeLeague(league.format, league.settings)}, {seriesShort(league.seriesId)} {league.season}, {plural(teams.length, "team")}</p>
          </div>
          {/* Beside the league's name on phones, where the team needs the full width below. */}
          <div className="contents sm:flex sm:min-w-0 sm:items-center sm:gap-4">
            <div className="shrink-0 self-start sm:order-last sm:self-auto"><ChatLink leagueId={league.id} initial={unread} /></div>
            <Link href={`/leagues/${league.id}/team`} className="group flex min-w-0 basis-full items-center gap-2 text-muted sm:basis-auto">
              <TeamBadge team={team} size="sm" />
              <span className="min-w-0"><strong className="text-ink underline-offset-4 group-hover:text-action group-hover:underline">{team.name}</strong>{line && `, ${line}`}</span>
              <Pencil className="size-4 shrink-0 group-hover:text-action" aria-label="Edit team" />
            </Link>
          </div>
        </div>
        <LeagueTabs leagueId={league.id} drafts={!isOpenPool(league.format)} />
      </div>
      {children}
    </>
  );
}
