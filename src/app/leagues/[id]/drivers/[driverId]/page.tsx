import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DriverProfile } from "@/components/driver-profile";
import { StartsMeter } from "@/components/starts";
import { TeamBadge } from "@/components/team-badge";
import { getDriver, getDriverView } from "@/lib/services/drivers";
import { requireMember } from "@/lib/services/leagues";
import { getRosters } from "@/lib/services/rosters";
import { getDriverNews } from "@/lib/services/news";
import { getLeagueStarts } from "@/lib/services/starts";

type Props = { params: Promise<{ id: string; driverId: string }>; searchParams: Promise<{ series?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: (await getDriver(Number((await params).driverId)))?.fullName ?? "Driver" };
}

export default async function LeagueDriverPage({ params, searchParams }: Props) {
  const { id, driverId } = await params;
  const { league, team, teams } = await requireMember(id);
  const view = await getDriverView(Number(driverId), Number((await searchParams).series) || league.seriesId);
  if (!view) notFound();
  const [news, starts, rosters] = await Promise.all([
    getDriverNews(view.driver.fullName),
    getLeagueStarts(league, teams.map((t) => t.id), team.id),
    league.format === "season_draft" ? getRosters(league.id) : [],
  ]);
  const owner = rosters.find((r) => r.driverId === view.driver.id)?.teamId;
  const rows = teams
    .map((t) => ({ team: t, row: starts.teams.get(t.id)?.find((r) => r.driverId === view.driver.id) }))
    .sort((a, b) => Number(b.team.id === team.id) - Number(a.team.id === team.id) || (b.row?.count ?? 0) - (a.row?.count ?? 0));
  return (
    <DriverProfile view={view} news={news} base={`/leagues/${league.id}/drivers/${view.driver.id}`} back={{ href: `/leagues/${league.id}/drivers`, label: "All drivers" }}>
      <section aria-labelledby="league-starts">
        <h2 id="league-starts" className="display mb-3 text-3xl uppercase">Starts in this league</h2>
        <ul className="panel divide-y divide-line">
          {rows.map(({ team: t, row }) => (
            <li key={t.id} className={`flex items-center justify-between gap-4 px-4 py-2.5 ${t.id === team.id ? "bg-you" : ""}`}>
              <Link href={`/leagues/${league.id}/drivers/starts?team=${t.id}`} className="flex min-w-0 items-center gap-2.5 font-semibold underline-offset-4 hover:text-action hover:underline"><TeamBadge team={t} size="sm" /><span className="truncate">{t.name}{t.id === owner && <span className="font-normal text-muted">, owner</span>}</span></Link>
              <StartsMeter row={row} cap={starts.cap} bar={false} />
            </li>
          ))}
        </ul>
        <p className="mt-2 text-sm text-muted">Counts races whose lineups have locked{starts.period === "postseason" ? " this postseason" : ""}.</p>
      </section>
    </DriverProfile>
  );
}
