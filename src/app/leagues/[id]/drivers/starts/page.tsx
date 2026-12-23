import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { CarNumber } from "@/components/driver";
import { StartsMeter } from "@/components/starts";
import { TeamBadge } from "@/components/team-badge";
import { ordinal, plural, points } from "@/lib/format";
import { fullTimeSlots } from "@/lib/game/settings";
import { requireMember } from "@/lib/services/leagues";
import { getDriverPool } from "@/lib/services/races";
import { getLeagueScores } from "@/lib/services/scores";
import { getLeagueStarts, type LeagueStarts, type Period } from "@/lib/services/starts";

export const metadata: Metadata = { title: "Starts" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ team?: string; period?: string }> };
type Team = { id: string; name: string; managerName: string; logo: string | null; catchphrase: string | null };
type Info = { name: string; car: string; team: string | null };

export default async function StartsPage({ params, searchParams }: Props) {
  const { league, team: me, teams } = await requireMember((await params).id);
  const query = await searchParams;
  const wanted = (["regular", "postseason"] as const).find((p) => p === query.period);
  const [starts, pool, { standings }] = await Promise.all([
    getLeagueStarts(league, teams.map((t) => t.id), me.id, wanted), getDriverPool(league.seriesId, league.season), getLeagueScores(league.id),
  ]);
  const drivers = new Map(pool.drivers.map((d) => [d.id, d]));
  const info = (id: number): Info => drivers.get(id) ?? { name: `Driver ${id}`, car: "", team: null };
  // Yours first, then the way the standings run.
  const ranked = standings.map((s) => teams.find((t) => t.id === s.teamId)!);
  const order = [...ranked.filter((t) => t.id === me.id), ...ranked.filter((t) => t.id !== me.id)];
  const selected = order.find((t) => t.id === query.team) ?? null;

  const base = `/leagues/${league.id}/drivers/starts`;
  const link = (team: string | null, period: Period | null = wanted ?? null) => {
    const q = new URLSearchParams({ ...(team && { team }), ...(period && { period }) }).toString();
    return q ? `${base}?${q}` : base;
  };
  const chip = "btn btn-sm shrink-0 text-muted hover:text-ink aria-[current=page]:bg-ink aria-[current=page]:text-bg";
  const empty = [...starts.teams.values()].every((rows) => !rows.length);

  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <Link href={`/leagues/${league.id}/drivers`} className="mb-3 inline-flex items-center gap-1.5 font-semibold text-muted hover:text-action"><ArrowLeft className="size-4" aria-hidden />All drivers</Link>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="display text-3xl uppercase">Starts</h2>
        {starts.period && (
          <nav aria-label="Part of the season" className="flex gap-1">
            {(["regular", "postseason"] as const).map((p) => <Link key={p} href={link(selected?.id ?? null, p)} aria-current={p === starts.period ? "page" : undefined} className={chip}>{p === "regular" ? "Regular season" : "Postseason"}</Link>)}
          </nav>
        )}
      </div>
      <p className="mt-1 max-w-2xl text-muted">
        {starts.cap ? `Each team can start a driver ${starts.cap === 1 ? "once" : plural(starts.cap, "time")}${starts.period ? ", and the count starts over for the postseason" : ""}. ` : "How often each team has started each driver. "}
        {fullTimeSlots(league.settings) > 0 && "Full-time drivers can start every race. "}Upcoming lineups stay hidden until they lock.
      </p>
      <nav aria-label="Team" className="mt-4 flex gap-1 overflow-x-auto pb-1 sm:flex-wrap">
        <Link href={link(null)} aria-current={selected ? undefined : "page"} className={chip}>All teams</Link>
        {order.map((t) => <Link key={t.id} href={link(t.id)} aria-current={t.id === selected?.id ? "page" : undefined} className={chip}><TeamBadge team={t} size="sm" />{t.id === me.id ? "Your team" : t.name}</Link>)}
      </nav>
      <div className="mt-4">
        {empty ? <p className="panel p-4 text-muted">{starts.period && starts.period !== starts.current ? `No ${starts.period === "postseason" ? "postseason" : "regular season"} starts.` : "No starts yet. They show up here once a race's lineups lock."}</p>
          : selected ? <OneTeam leagueId={league.id} team={selected} starts={starts} info={info} />
          : <AllTeams leagueId={league.id} teams={order} myTeamId={me.id} starts={starts} info={info} rank={(id) => drivers.get(id)?.rank ?? 999} link={link} />}
      </div>
    </div>
  );
}

const DriverLink = ({ leagueId, id, info, className = "" }: { leagueId: string; id: number; info: Info; className?: string }) => (
  <span className="flex min-w-0 items-center gap-3">
    <CarNumber car={info.car} team={info.team} size="sm" />
    <Link href={`/leagues/${leagueId}/drivers/${id}`} className={`font-bold underline-offset-4 hover:text-action hover:underline ${className}`}>{info.name}</Link>
  </span>
);

/** Every driver against every team, to compare at a glance who has what left. */
function AllTeams({ leagueId, teams, myTeamId, starts, info, rank, link }: {
  leagueId: string; teams: Team[]; myTeamId: string; starts: LeagueStarts; info: (id: number) => Info; rank: (id: number) => number; link: (team: string) => string;
}) {
  const byTeam = new Map(teams.map((t) => [t.id, new Map(starts.teams.get(t.id)?.map((r) => [r.driverId, r]))]));
  const total = (id: number) => teams.reduce((sum, t) => sum + (byTeam.get(t.id)?.get(id)?.count ?? 0), 0);
  const ids = [...new Set([...byTeam.values()].flatMap((m) => [...m.keys()]))].sort((a, b) => total(b) - total(a) || rank(a) - rank(b));
  return (
    <>
      <div className="panel overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">Starts used by each team for each driver</caption>
          <thead className="border-b border-line">
            <tr>
              <th className="th sticky left-0 z-10 bg-panel">Driver</th>
              {teams.map((t) => <th key={t.id} className={`th min-w-20 text-center align-bottom whitespace-normal ${t.id === myTeamId ? "bg-you" : ""}`}><Link href={link(t.id)} className="flex flex-col items-center gap-1 underline-offset-4 hover:text-action hover:underline"><TeamBadge team={t} size="sm" />{t.id === myTeamId ? "Your team" : t.name}</Link></th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {ids.map((id) => (
              <tr key={id}>
                <th scope="row" className="td sticky left-0 z-10 bg-panel text-left"><DriverLink leagueId={leagueId} id={id} info={info(id)} className="max-w-28 sm:max-w-none sm:whitespace-nowrap" /></th>
                {teams.map((t) => {
                  const row = byTeam.get(t.id)?.get(id);
                  const out = row?.left === 0;
                  return (
                    <td key={t.id} className={`td text-center ${t.id === myTeamId ? "bg-you" : ""}`}>
                      {row && starts.cap === 1 && !row.fullTime ? <span className="font-bold">Used</span> : row ? <><span className={`display block text-2xl ${out ? "text-stop" : ""}`}>{row.count}</span>{row.fullTime ? <span className="block text-xs font-semibold whitespace-nowrap text-go">Full-time</span> : row.left != null && <span className={`block text-xs whitespace-nowrap ${out ? "font-bold text-stop" : "text-muted"}`}>{out ? "None left" : `${row.left} left`}</span>}</> : <span className="text-muted" aria-label="No starts">–</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-sm text-muted">A dash means that team hasn&apos;t started the driver{starts.cap === 1 ? ", so they can still use them" : starts.cap ? `, so all ${starts.cap} starts are left` : ""}.</p>
    </>
  );
}

/** One team's drivers, with the races each was started in. */
function OneTeam({ leagueId, team, starts, info }: { leagueId: string; team: Team; starts: LeagueStarts; info: (id: number) => Info }) {
  const rows = starts.teams.get(team.id) ?? [];
  return (
    <section aria-labelledby="team">
      <div className="mb-4 flex items-center gap-4">
        <TeamBadge team={team} size="lg" />
        <div className="min-w-0">
          <h3 id="team" className="display text-3xl wrap-anywhere">{team.name}</h3>
          <p className="text-muted">{team.managerName}</p>
          {team.catchphrase && <p className="mt-1 wrap-anywhere italic">&ldquo;{team.catchphrase}&rdquo;</p>}
        </div>
      </div>
      {rows.length === 0 ? <p className="panel p-4 text-muted">No starts yet.</p> : (
        <ul className="panel divide-y divide-line">
          {rows.map((r) => (
            <li key={r.driverId} className="px-4 py-3">
              <div className="flex items-center justify-between gap-4"><DriverLink leagueId={leagueId} id={r.driverId} info={info(r.driverId)} /><StartsMeter row={r} cap={starts.cap} /></div>
              {r.count > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
                  <span className="text-muted">{points(r.points)} points{r.avgFinish != null && <>, {r.avgFinish.toFixed(1)} average finish</>}</span>
                  <ul className="flex flex-wrap gap-1.5">
                    {r.races.map((race) => (
                      <li key={race.id}><Link href={`/leagues/${leagueId}/scoreboard?week=${race.week}`} title={race.name} className="block rounded-[3px] bg-inset px-2 py-0.5 hover:text-action"><span className="sr-only">{race.name}, </span>Race {race.week}{race.finish != null && <strong className={race.finish === 1 ? "text-go" : ""}> {ordinal(race.finish)}</strong>}</Link></li>
                    ))}
                  </ul>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
