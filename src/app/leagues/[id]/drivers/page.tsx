import type { Metadata } from "next";
import { History } from "lucide-react";
import Link from "next/link";
import { DriverTable } from "@/components/driver-table";
import { rosterSize } from "@/lib/game/settings";
import { getCurrentDraft } from "@/lib/services/drafts";
import { requireMember } from "@/lib/services/leagues";
import { getRosters } from "@/lib/services/lineups";
import { getDriverPool } from "@/lib/services/races";

export const metadata: Metadata = { title: "Drivers" };

export default async function LeagueDriversPage({ params }: { params: Promise<{ id: string }> }) {
  const { league, team, teams } = await requireMember((await params).id);
  const pool = await getDriverPool(league.seriesId, league.season);
  const drafted = league.format === "season_draft" && (await getCurrentDraft(league))?.status === "complete";
  const owners = new Map(drafted ? (await getRosters(league.id)).map((r) => [r.driverId, r.teamId]) : []);
  const names = new Map(teams.map((t) => [t.id, t.name]));
  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="display text-3xl uppercase">Drivers</h2>
        <Link href={`/leagues/${league.id}/drivers/starts`} className="btn"><History className="size-4" aria-hidden />Starts by team</Link>
      </div>
      <p className="mt-1 mb-4 text-muted">
        {pool.statsSeason} season stats, ranked by NASCAR points. Pick a driver for news and race results.
        {drafted && league.settings.freeAgents && " Add any driver nobody owns. Moves take effect from the next race."}
      </p>
      <DriverTable
        base={`/leagues/${league.id}/drivers`}
        drivers={pool.drivers.map((d) => {
          const owner = owners.get(d.id);
          return { ...d, owner: drafted ? (owner ? { id: owner, name: names.get(owner) ?? "" } : null) : undefined };
        })}
        roster={drafted ? { leagueId: league.id, myTeamId: team.id, size: rosterSize(league.format, league.settings), canMove: league.settings.freeAgents } : undefined}
      />
    </div>
  );
}
