import type { Metadata } from "next";
import { Gavel } from "lucide-react";
import Link from "next/link";
import { duration, plural, points } from "@/lib/format";
import { BID_DAYS, bidRules, CHAMPIONSHIP_INFO, chopRules, describeLate, FORMAT_INFO, fullTimeSlots, garageSlots, isHeadToHead, isOpenPool, lateRules, playoffRules, STANDINGS_INFO, tradeRules } from "@/lib/game/settings";
import { BringBack } from "@/components/bring-back";
import { ScoringSummary } from "@/components/rules-fields";
import { db } from "@/lib/db";
import { getFullTime } from "@/lib/services/full-time";
import { requireMember, rulesLocked } from "@/lib/services/leagues";
import { getDriverPool } from "@/lib/services/races";
import { whatsNext } from "@/lib/services/seasons";
import { FullTimeList, InviteBox, LeagueDanger, RulesEditor, TeamList } from "./manage";

export const metadata: Metadata = { title: "League" };

export default async function SettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const { league, team, teams, user, isCommissioner } = await requireMember((await params).id);
  const s = league.settings;
  const playoffs = playoffRules(s);
  const late = lateRules(s);
  const chopping = chopRules(s);
  const bids = bidRules(league.format, s);
  const trading = tradeRules(league.format, s);
  const [fullTime, pool, locked, draft, next] = await Promise.all([
    getFullTime(league, team.id),
    getDriverPool(league.seriesId, league.season),
    rulesLocked(league),
    league.format === "season_draft" ? db.query.drafts.findFirst({ where: (d, { and, eq, isNull }) => and(eq(d.leagueId, league.id), isNull(d.raceId)) }) : undefined,
    whatsNext(league, user.id),
  ]);
  const slots = garageSlots(s);
  const rules: [string, string][] = [
    ["Format", FORMAT_INFO[league.format].name],
    ["Won by", isHeadToHead(s) ? "Head-to-head record, then total points" : chopping ? "Last team standing" : STANDINGS_INFO.points.name],
    ...(chopping ? ([["Chopped", `Lowest ${chopping.out === 1 ? "score" : `${chopping.out} scores`}, ${chopping.every === 1 ? "every race" : `every ${chopping.every} races`}`]] as [string, string][]) : []),
    ["Counts from", `Race ${league.startWeek}`],
    ...(playoffs ? ([
      ["Playoffs", `Top ${playoffs.teams} teams, total points`],
      ["Playoff bonus", Array.from({ length: playoffs.teams }, (_, i) => points(playoffs.bonus[i] ?? 0)).join(", ")],
      ["Champion", CHAMPIONSHIP_INFO[playoffs.championship].name],
    ] as [string, string][]) : chopping || league.format === "one_and_done" ? [] : [["Playoffs", "None"]] as [string, string][]),
    ["Starters", String(s.starters)],
    ["Garage", slots ? `${plural(slots, "driver")}, swaps close when stage 3 starts` : "Not used"],
    ["Lineups lock", late ? "When qualifying starts" : "When the race starts"],
    ...(late ? ([["After qualifying starts", describeLate(late)]] as [string, string][]) : []),
    ...(league.format === "season_draft" ? ([["Bench", String(s.bench)], ["Free agents", !s.freeAgents ? "Not allowed" : bids ? "Highest bid" : late ? "Open, except between qualifying and the race" : "Open all season"],
      ...(bids ? [["Bids", `$${points(bids.budget)} per team, opened ${BID_DAYS[bids.day as keyof typeof BID_DAYS]}s at noon Eastern`]] : []),
      ["Trades", !trading ? "Not allowed" : `${trading.review === "commissioner" ? "Need the commissioner's approval" : "Go through right away"}${trading.deadline === "playoffs" ? ", until the playoffs" : ""}`]] as [string, string][]) : []),
    ...(league.format === "one_and_done" ? ([["Starts per driver", "One all season"]] as [string, string][]) : []),
    ...(league.format === "weekly_starts" ? ([["Starts per driver", s.startCap.enabled ? `${s.startCap.max}${s.startCap.resetForPlayoffs ? ", reset for the postseason" : " for the season"}` : "Unlimited"], ...(s.startCap.enabled ? [["Full-time drivers", fullTimeSlots(s) ? `${fullTimeSlots(s)} per team` : "None"]] : [])] as [string, string][]) : []),
    ...(league.format === "weekly_draft" ? ([["Draft opens", `${plural(s.draft.hoursBeforeRace, "hour")} before ${late ? "qualifying" : "each race"}`], ["Draft order", { random: "Random", rotate: "Rotates each week", reverse_standings: "Last place picks first" }[s.draft.order]]] as [string, string][]) : []),
    ...(!isOpenPool(league.format) ? ([["Time per pick", duration(s.draft.pickSeconds)]] as [string, string][]) : []),
    ["Missed lineups", s.carryOver ? "Last week's lineup runs again" : isOpenPool(league.format) ? "Score zero" : "Filled from your drivers"],
  ];
  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-6">
      <BringBack leagueId={league.id} next={next} isCommissioner={isCommissioner} season={league.season} />
      <InviteBox code={league.inviteCode} open={!next.over && teams.length < league.maxTeams && !(league.format === "season_draft" && draft?.status !== "scheduled") && !(chopping && locked)} spots={league.maxTeams - teams.length} />
      <div className="grid gap-8 lg:grid-cols-2">
        <TeamList leagueId={league.id} myTeamId={team.id} isCommissioner={isCommissioner} headToHead={isHeadToHead(s)} teams={teams.map((t) => ({ id: t.id, name: t.name, logo: t.logo, catchphrase: t.catchphrase, manager: t.managerName, commissioner: t.userId === league.commissionerId }))} />
        <section aria-labelledby="rules">
          <h2 id="rules" className="display mb-3 text-3xl uppercase">Rules</h2>
          <dl className="panel divide-y divide-line px-4">
            {rules.map(([k, v]) => <div key={k} className="flex justify-between gap-4 py-2"><dt className="shrink-0 text-muted">{k}</dt><dd className="text-right font-semibold">{v}</dd></div>)}
          </dl>
          <h2 className="display mt-6 mb-3 text-3xl uppercase">Scoring</h2>
          <div className="panel px-4 py-2"><ScoringSummary scoring={league.scoring} /></div>
        </section>
      </div>
      {fullTime.slots > 0 && (
        <FullTimeList
          leagueId={league.id}
          slots={fullTime.slots}
          isCommissioner={isCommissioner}
          teams={teams.map((t) => ({ id: t.id, name: t.name, logo: t.logo, picks: fullTime.active.get(t.id) ?? [] }))}
          replaced={fullTime.replaced.map((r) => ({ id: r.id, teamId: r.teamId, driverId: r.driverId, reason: r.reason!, at: r.removedAt!.toISOString() }))}
          drivers={pool.drivers.map((d) => ({ id: d.id, first: d.first, last: d.last, name: d.name, photo: d.photo, car: d.car, team: d.team }))}
        />
      )}
      {isCommissioner && (
        <>
          <section aria-labelledby="fix">
            <h2 id="fix" className="display text-3xl uppercase">Fix a result</h2>
            <p className="mt-1 mb-3 max-w-2xl text-muted">Correct a team&apos;s lineup after a race has locked, or add and take away points. The whole league sees what you changed and why.</p>
            <Link href={`/leagues/${league.id}/settings/fix`} className="btn btn-quiet"><Gavel className="size-4" aria-hidden />Fix a lineup or score</Link>
          </section>
          <RulesEditor leagueId={league.id} format={league.format} locked={locked} name={league.name} rules={{ settings: league.settings, scoring: league.scoring, maxTeams: league.maxTeams, draftAt: draft?.scheduledAt?.toISOString() ?? null }} />
          <LeagueDanger leagueId={league.id} name={league.name} />
        </>
      )}
    </div>
  );
}
