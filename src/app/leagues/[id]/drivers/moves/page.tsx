import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { bidRules, rosterSize, tradeRules } from "@/lib/game/settings";
import { tradingClosed } from "@/lib/game/trades";
import { getChopped } from "@/lib/services/chops";
import { getCurrentDraft } from "@/lib/services/drafts";
import { requireMember } from "@/lib/services/leagues";
import { settleLeague } from "@/lib/services/lineups";
import { getBidding, getTrades } from "@/lib/services/moves";
import { getDriverPool } from "@/lib/services/races";
import { getRosters, leagueRaces } from "@/lib/services/rosters";
import { getOpenedBids } from "@/lib/services/waivers";
import { Bids, ProposeTrade, TradeHistory, TradeInbox, type MoveDriver, type TradeView } from "./moves";

export const metadata: Metadata = { title: "Trades and bids" };

export default async function MovesPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ with?: string }> }) {
  const { league, team: me, teams, isCommissioner } = await requireMember((await params).id);
  // The layout does this too, but the two render side by side. It only runs once.
  await settleLeague(league);
  const wanted = (await searchParams).with;
  const trading = tradeRules(league.format, league.settings);
  const bidding = bidRules(league.format, league.settings);
  const back = <Link href={`/leagues/${league.id}/drivers`} className="mb-3 inline-flex items-center gap-1.5 font-semibold text-muted hover:text-action"><ArrowLeft className="size-4" aria-hidden />All drivers</Link>;
  const title = trading && bidding ? "Trades and bids" : bidding ? "Bids" : "Trades";
  const ready = (trading || bidding) && (await getCurrentDraft(league))?.status === "complete";
  if (!ready) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-6">
        {back}
        <h2 className="display text-3xl uppercase">{title}</h2>
        <p className="mt-2 text-muted">{trading || bidding ? "These open once your league has drafted." : "This league doesn't use trades or bids."}</p>
      </div>
    );
  }
  const [pool, rosters, trades, bids, opened, chopped, races] = await Promise.all([
    getDriverPool(league.seriesId, league.season), getRosters(league.id), getTrades(league, me.id), bidding && getBidding(league, me.id), bidding && getOpenedBids(league.id),
    getChopped(league), trading ? leagueRaces(league) : [],
  ]);
  const drivers: Record<number, MoveDriver> = Object.fromEntries(pool.drivers.map((d) => [d.id, { id: d.id, name: d.name, first: d.first, last: d.last, photo: d.photo, car: d.car, team: d.team, rank: d.rank }]));
  const out = new Set(chopped?.teams.filter((t) => t.state === "out").map((t) => t.teamId));
  const sides = teams.map((t) => ({ id: t.id, name: t.name, logo: t.logo, drivers: rosters.filter((r) => r.teamId === t.id).map((r) => r.driverId).sort((a, b) => (drivers[a]?.rank ?? 999) - (drivers[b]?.rank ?? 999)) }));
  const views: TradeView[] = trades.map((t) => ({ id: t.id, from: t.fromTeamId, to: t.toTeamId, gives: t.gives, gets: t.gets, note: t.note, status: t.status, at: t.updatedAt.toISOString() }));
  const closed = trading && tradingClosed(trading, races, new Date());
  const playing = !out.has(me.id);
  const shared = { leagueId: league.id, myTeamId: me.id, teams: sides, drivers };
  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      {back}
      <h2 className="display text-3xl uppercase">{title}</h2>
      <div className="mt-4 space-y-8">
        {trading && <TradeInbox {...shared} trades={views} isCommissioner={isCommissioner} />}
        {bids && <Bids {...shared} playing={playing} opensAt={bids.clock.state === "bids" ? (bids.clock.opensAt?.toISOString() ?? null) : null} open={bids.clock.state === "open"} left={bids.left} budget={bidding!.budget} mine={bids.mine} results={opened && { at: opened.at.toISOString(), bids: opened.bids }} />}
        {trading && (
          !playing ? <p className="text-muted">Your team has been chopped, so it can&apos;t trade anymore.</p>
          : closed ? <p className="text-muted">The trade deadline has passed.</p>
          : <ProposeTrade {...shared} teams={sides.filter((t) => !out.has(t.id))} size={rosterSize(league.format, league.settings)} review={trading.review === "commissioner"} initial={sides.some((t) => t.id === wanted && t.id !== me.id && !out.has(t.id)) ? wanted! : ""} />
        )}
        {trading && <TradeHistory {...shared} trades={views} />}
      </div>
    </div>
  );
}
