import type { Metadata } from "next";
import { ArrowLeftRight, History } from "lucide-react";
import Link from "next/link";
import { DriverTable } from "@/components/driver-table";
import { LocalTime } from "@/components/time";
import { rosterSize, tradeRules } from "@/lib/game/settings";
import { getChopped } from "@/lib/services/chops";
import { getCurrentDraft } from "@/lib/services/drafts";
import { requireMember } from "@/lib/services/leagues";
import { settleLeague } from "@/lib/services/lineups";
import { getBidding } from "@/lib/services/moves";
import { getRosters } from "@/lib/services/rosters";
import { getDriverPool } from "@/lib/services/races";

export const metadata: Metadata = { title: "Drivers" };

export default async function LeagueDriversPage({ params }: { params: Promise<{ id: string }> }) {
  const { league, team, teams } = await requireMember((await params).id);
  // The layout does this too, but the two render side by side. It only runs once.
  await settleLeague(league);
  const pool = await getDriverPool(league.seriesId, league.season);
  const drafted = league.format === "season_draft" && (await getCurrentDraft(league))?.status === "complete";
  const owners = new Map(drafted ? (await getRosters(league.id)).map((r) => [r.driverId, r.teamId]) : []);
  const names = new Map(teams.map((t) => [t.id, t.name]));
  const out = drafted && (await getChopped(league))?.teams.some((t) => t.teamId === team.id && t.state === "out");
  const canMove = drafted && league.settings.freeAgents && !out;
  const bidding = canMove ? await getBidding(league, team.id) : null;
  const held = bidding?.clock.state === "bids" ? bidding.clock : null;
  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="display text-3xl uppercase">Drivers</h2>
        <div className="flex flex-wrap gap-2">
          {drafted && (tradeRules(league.format, league.settings) || bidding) && <Link href={`/leagues/${league.id}/drivers/moves`} className="btn btn-quiet"><ArrowLeftRight className="size-4" aria-hidden />{bidding ? "Trades and bids" : "Trades"}</Link>}
          <Link href={`/leagues/${league.id}/drivers/starts`} className="btn btn-quiet"><History className="size-4" aria-hidden />Starts by team</Link>
        </div>
      </div>
      <p className="mt-2 mb-4 text-muted">
        {pool.statsSeason} season stats, ranked by NASCAR points. Pick a driver for news and race results.
        {held ? <> Drivers nobody owns go to the highest bidder. {held.opensAt ? <>Bids are opened <LocalTime at={held.opensAt.toISOString()} />.</> : "Bids are opened after the next race."}</>
          : bidding ? " Drivers nobody owns are free to add until the next race starts. After that they go to the highest bidder."
          : canMove && " Add any driver nobody owns. Moves take effect from the next race."}
      </p>
      <DriverTable
        base={`/leagues/${league.id}/drivers`}
        drivers={pool.drivers.map((d) => {
          const owner = owners.get(d.id);
          return { ...d, owner: drafted ? (owner ? { id: owner, name: names.get(owner) ?? "" } : null) : undefined };
        })}
        roster={drafted ? { leagueId: league.id, myTeamId: team.id, size: rosterSize(league.format, league.settings), canMove, bids: held && bidding ? { left: bidding.left, mine: bidding.mine.map(({ id, driverId, dropId, amount }) => ({ id, driverId, dropId, amount })) } : null } : undefined}
      />
    </div>
  );
}
