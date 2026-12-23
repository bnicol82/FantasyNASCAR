import type { Metadata } from "next";
import { Armchair, ArrowUpRight, Crown, Flag, Scissors, Swords, ThumbsDown, TrendingUp, Trophy, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { DriverRow } from "@/components/driver";
import { AVERAGE } from "@/components/matchup";
import { RaceBanner } from "@/components/race-banner";
import { ShareRecap } from "@/components/share-recap";
import { TeamBadge } from "@/components/team-badge";
import { WeekPicker } from "@/components/week-picker";
import { ordinal, plural, points } from "@/lib/format";
import type { Scored } from "@/lib/game/recap";
import { requireMember } from "@/lib/services/leagues";
import { getRecap, recapNames } from "@/lib/services/recap";
import { countedRaces, getLeagueScores } from "@/lib/services/scores";
import { toBanner } from "@/lib/services/view";

export const metadata: Metadata = { title: "Recap" };

const amount = (n: number) => `${points(n)} ${n === 1 ? "point" : "points"}`;

function Tile({ icon: Icon, title, big, unit, tone = "text-muted", children }: { icon: LucideIcon; title: string; big?: string; unit?: string; tone?: string; children: ReactNode }) {
  return (
    <section className="panel flex flex-col gap-3 p-4 sm:p-5">
      <h3 className={`flex items-center gap-2 font-bold ${tone}`}><Icon className="size-5" aria-hidden />{title}</h3>
      {big && <p className="flex items-baseline gap-2"><span className="display text-6xl">{big}</span>{unit && <span className="text-muted">{unit}</span>}</p>}
      {children}
    </section>
  );
}

export default async function RecapPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ week?: string }> }) {
  const { league, team: mine } = await requireMember((await params).id);
  const scores = await getLeagueScores(league.id);
  const races = countedRaces(scores);
  const base = `/leagues/${league.id}/scoreboard`;
  const { week: wanted } = await searchParams;
  const race = races.find((r) => r.week === Number(wanted)) ?? races.at(-1);
  if (!race) return <p className="mx-auto max-w-6xl px-4 py-10 text-muted">Recaps start after this league&apos;s first race. Each one has the top score, the worst bench decision and the closest finish.</p>;

  const recap = await getRecap(league, scores, race);
  const { top, bench, dud, close, blowout, star, climber, chopped, knockedOut, champions } = recap;
  const names = await recapNames(league, race);
  const row = (id: string | null, end?: ReactNode) => {
    const t = id ? names.team(id) : null;
    return (
      <p key={id ?? "average"} className="flex items-center gap-3">
        {t && <TeamBadge team={t} />}
        <span className="min-w-0 flex-1"><strong className="block truncate">{t?.name ?? AVERAGE}</strong>{t && <span className="block truncate text-sm text-muted">{t.managerName}</span>}</span>
        {end != null && <span className="display text-3xl">{end}</span>}
      </p>
    );
  };
  const driver = ({ driverId, points: scored }: Scored, detail: string) => {
    const d = names.driver(driverId);
    return <DriverRow size="sm" driver={{ first: d?.driver.firstName ?? "", last: d?.driver.lastName ?? "", name: names.driverName(driverId), photo: d?.driver.photoUrl ?? null, car: d?.entry.carNumber ?? "", team: d?.entry.team ?? null }} detail={detail}><span className="display text-3xl">{points(scored)}</span></DriverRow>;
  };

  return (
    <>
      <RaceBanner race={toBanner(race)} started>
        <WeekPicker base={`${base}/recap`} week={race.week!} weeks={races.map((r) => ({ week: r.week!, name: r.name }))} />
      </RaceBanner>
      <div className="mx-auto max-w-6xl px-4 py-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="display text-3xl uppercase">Recap</h2>
          <div className="flex gap-2">
            <Link href={`${base}?week=${race.week}`} className="btn btn-quiet">All lineups</Link>
            <ShareRecap key={race.id} src={`/api/leagues/${league.id}/recap?week=${race.week}`} title={`${race.name} recap`} />
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {champions.length > 0 && <Tile icon={Trophy} title={champions.length > 1 ? "League champions" : "League champion"} tone="text-caution">{champions.map((id) => row(id))}<Link href={`/leagues/${league.id}/standings/trophies`} className="font-semibold text-action underline underline-offset-4">Open the trophy room</Link></Tile>}
          {top && <Tile icon={Crown} title="Top score" big={points(top.points)} unit={top.points === 1 ? "point" : "points"} tone="text-caution">{top.teamIds.map((id) => row(id))}</Tile>}
          {bench ? (
            <Tile icon={Armchair} title="Worst bench decision" big={points(bench.lost)} unit={bench.lost === 1 ? "point wasted" : "points wasted"} tone="text-stop">
              {row(bench.teamId)}
              {driver(bench.sat, bench.from === "garage" ? "Sat in the garage" : "Left on the bench")}
              {driver(bench.started, "Started instead")}
              {bench.cost && <p className="font-semibold">It cost them the win.</p>}
            </Tile>
          ) : dud ? <Tile icon={ThumbsDown} title="Worst pick" tone="text-stop">{row(dud.teamId)}{driver(dud, "The lowest score anyone started")}</Tile> : (
            <Tile icon={Armchair} title="Worst bench decision"><p>There wasn&apos;t one. Nobody would have scored more by starting someone else they had.</p></Tile>
          )}
          {close && (
            <Tile icon={Flag} title="Closest finish" big={close.margin ? points(close.margin) : "Tied"} unit={close.margin ? (close.margin === 1 ? "point apart" : "points apart") : undefined} tone="text-go">
              {close.teamIds.map((id, i) => row(id, points(close.points[i]!)))}
            </Tile>
          )}
          {star && <Tile icon={ArrowUpRight} title="Best driver anyone started">{driver(star, `Started by ${star.teamIds.length > 2 ? plural(star.teamIds.length, "team") : star.teamIds.map(names.teamName).join(" and ")}`)}</Tile>}
          {blowout && <Tile icon={Swords} title="Biggest win" big={points(blowout.margin)} unit={blowout.margin === 1 ? "point" : "points"}>{blowout.teamIds.map((id, i) => row(id, points(blowout.points[i]!)))}</Tile>}
          {climber && <Tile icon={TrendingUp} title="Biggest climb">{row(climber.teamId)}<p>Up from {ordinal(climber.from)} to {ordinal(climber.to)} in the standings.</p></Tile>}
          {chopped.length > 0 && <Tile icon={Scissors} title="Chopped" tone="text-stop">{chopped.map((id) => row(id))}</Tile>}
          {knockedOut.length > 0 && <Tile icon={Scissors} title="Out of the playoffs" tone="text-stop">{knockedOut.map((id) => row(id))}</Tile>}
        </div>

        <h3 className="display mt-8 mb-3 text-3xl uppercase">Every score</h3>
        <ol className="panel divide-y divide-line">
          {recap.scores.map((s) => (
            <li key={s.teamId} className={`flex items-center gap-3 px-4 py-2.5 ${s.teamId === mine.id ? "bg-you" : ""}`}>
              <span className="display w-7 text-2xl text-muted">{s.rank}</span>
              <div className="min-w-0 flex-1">{row(s.teamId, points(s.points))}</div>
            </li>
          ))}
        </ol>
        <p className="mt-2 text-sm text-muted">{top && recap.scores.length > 1 ? `The average was ${amount(Math.round((recap.scores.reduce((sum, s) => sum + s.points, 0) / recap.scores.length) * 100) / 100)}. ` : ""}If NASCAR or the commissioner changes a result later, this page changes with it. The picture in the chat stays as it was.</p>
      </div>
    </>
  );
}
