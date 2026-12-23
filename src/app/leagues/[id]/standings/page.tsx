import type { Metadata } from "next";
import { ChevronRight, Trophy } from "lucide-react";
import Link from "next/link";
import { LiveRefresh } from "@/components/live-refresh";
import { AVERAGE } from "@/components/matchup";
import { BringBack } from "@/components/bring-back";
import { ChoppedTable } from "@/components/chopped";
import { PlayoffTable } from "@/components/playoffs";
import { TeamBadge } from "@/components/team-badge";
import { points, record } from "@/lib/format";
import { outcome, sideOf } from "@/lib/game/matchups";
import { lineupLocked } from "@/lib/game/race-window";
import { chopRules, isHeadToHead, playoffRules } from "@/lib/game/settings";
import { requireMember } from "@/lib/services/leagues";
import { getPairings } from "@/lib/services/matchups";
import { getPointsRaces } from "@/lib/services/races";
import { getLeagueScores } from "@/lib/services/scores";
import { whatsNext } from "@/lib/services/seasons";

export const metadata: Metadata = { title: "Standings" };

const LETTER = { won: "W", lost: "L", tied: "T" } as const;
const COLOR = { won: "text-go", lost: "text-stop", tied: "text-muted" } as const;

export default async function StandingsPage({ params }: { params: Promise<{ id: string }> }) {
  const { league, team, teams, user, isCommissioner } = await requireMember((await params).id);
  const versus = isHeadToHead(league.settings);
  const { standings, races, byRace, matchups, playoffs, postseason, regularStandings, chopped } = await getLeagueScores(league.id);
  const rules = playoffRules(league.settings);
  const chopping = chopRules(league.settings);
  const base = `/leagues/${league.id}`;
  const byId = new Map(teams.map((t) => [t.id, t]));
  const recent = [...races].reverse();
  const high = new Map(races.map((r) => [r.id, Math.max(0, ...[...(byRace.get(r.id)?.values() ?? [])].map((s) => s.points))]));
  /** How a team did in a finished race's matchup. */
  const result = (raceId: number, teamId: string) => {
    const side = races.find((r) => r.id === raceId)?.status === "final" && high.get(raceId) ? matchups.get(raceId)?.map((m) => sideOf(m, teamId)).find(Boolean) : null;
    return side ? { ...side, outcome: outcome(side) } : null;
  };

  const [pairings, season, next] = await Promise.all([getPairings(league.id), getPointsRaces(league.seriesId, league.season), whatsNext(league, user.id)]);
  const now = new Date();
  // From the scheduled start until the results are in. Anything still open half a day later was rained out.
  const running = season.find((r) => r.week! >= league.startWeek && r.status !== "final" && lineupLocked(r, now) && now.getTime() - r.scheduledAt.getTime() < 12 * 3600_000 && r.scheduledAt <= now);
  /** Your opponent in every race. */
  const schedule = season.flatMap((race) => {
    const pair = pairings.get(race.id)?.find((p) => p.includes(team.id));
    if (!pair) return [];
    const opponent = pair[0] === team.id ? pair[1] : pair[0];
    const live = race.status === "live" ? matchups.get(race.id)?.map((m) => sideOf(m, team.id)).find(Boolean) : null;
    return [{ race, name: opponent ? byId.get(opponent)!.name : AVERAGE, done: result(race.id, team.id), live, locked: lineupLocked(race, now) }];
  });

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-6">
      <BringBack leagueId={league.id} next={next} isCommissioner={isCommissioner} season={league.season} />
      <Link href={`${base}/standings/trophies`} className="panel flex items-center gap-3 px-4 py-3 hover:border-action">
        <Trophy className="size-6 shrink-0 text-caution" aria-hidden />
        <span className="min-w-0 flex-1"><strong className="block">Trophy room</strong><span className="block text-sm text-muted">Champions, records and rivalries</span></span>
        <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden />
      </Link>
      {running && <LiveRefresh url={`/api/leagues/${league.id}/live?race=${running.id}`} />}
      {running?.status === "live" && (
        <p className="rounded-md bg-you px-3 py-2">
          <strong className="text-go">Live.</strong> {running.name}{running.laps > 0 && `, lap ${running.currentLap} of ${running.laps}`}. Points on this page update during the race. <Link href={`${base}/scoreboard?week=${running.week}`} className="font-semibold text-action underline underline-offset-2">See scores</Link>
        </p>
      )}
      {playoffs && rules && (
        <PlayoffTable playoffs={playoffs} rules={rules} races={postseason} teams={teams} myTeamId={team.id} base={base} scoreOf={(raceId, id) => byRace.get(raceId)?.get(id)?.points ?? 0} />
      )}

      {chopped && chopping && <ChoppedTable chopped={chopped} rules={chopping} races={season} teams={teams} myTeamId={team.id} base={base} />}

      {!chopped && <section aria-labelledby="season">
        <h2 id="season" className="display mb-3 text-3xl uppercase">{playoffs ? "Regular season" : "Standings"}</h2>
        <div className="panel overflow-x-auto">
          <table className="w-full">
            <thead className="border-b border-line">
              <tr>
                <th className="th">Rank</th><th className="th">Team</th>
                {versus && <th className="th text-right">Record</th>}
                <th className="th text-right">Points</th>
                <th className={`th text-right ${versus ? "hidden sm:table-cell" : ""}`}>{versus ? "Against" : "Behind"}</th>
                {!versus && <th className="th hidden text-right sm:table-cell">Race wins</th>}
                <th className="th hidden text-right sm:table-cell">Best race</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {regularStandings.map((s, i) => (
                <tr key={s.teamId} className={`${s.teamId === team.id ? "bg-you" : ""} ${postseason.length > 0 && rules && i === rules.teams ? "border-t-2! border-t-stop!" : ""}`}>
                  <td className="td display text-3xl">{s.rank}</td>
                  <td className="td">
                    <span className="flex items-center gap-3">
                      <TeamBadge team={byId.get(s.teamId)!} />
                      <span className="min-w-0">
                        <Link href={`${base}/drivers/starts?team=${s.teamId}`} className="block font-bold underline-offset-4 hover:text-action hover:underline">{byId.get(s.teamId)!.name}</Link>
                        <span className="block text-sm text-muted">{byId.get(s.teamId)!.managerName}{byId.get(s.teamId)!.catchphrase && <span className="hidden italic lg:inline">, &ldquo;{byId.get(s.teamId)!.catchphrase}&rdquo;</span>}</span>
                      </span>
                    </span>
                  </td>
                  {s.record && <td className="td display text-right text-3xl whitespace-nowrap">{record(s.record)}</td>}
                  <td className={`td text-right ${versus ? "" : "display text-3xl"}`}>{points(s.points)}</td>
                  {s.record ? <td className="td hidden text-right text-muted sm:table-cell">{points(s.record.against)}</td> : <td className="td text-right text-muted">{s.behind ? `-${points(s.behind)}` : "Leader"}</td>}
                  {!versus && <td className="td hidden text-right sm:table-cell">{s.wins}</td>}
                  <td className="td hidden text-right sm:table-cell">{points(s.best)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {versus && <p className="mt-2 text-sm text-muted">Ranked by record, then total points. A race counts once it&apos;s final.</p>}
        {rules && !playoffs && (
          <p className="mt-2 text-sm text-muted">
            {!postseason.length ? "There are no league playoffs this season, because the league started after NASCAR's playoffs did."
              : `The top ${rules.teams} make the playoffs, which start with race ${postseason[0]!.week}, ${postseason[0]!.name}. ${regularStandings.length > rules.teams ? "The red line is the cutoff." : "Every team is in for now."}`}
          </p>
        )}
      </section>}

      {schedule.length > 0 && (
        <section aria-labelledby="schedule">
          <h2 id="schedule" className="display mb-3 text-3xl uppercase">Your matchups</h2>
          <ol className="panel grid grid-cols-1 gap-x-8 px-4 sm:grid-cols-2 lg:grid-cols-3">
            {schedule.map(({ race, name, done, live, locked }) => (
              <li key={race.id} className="border-b border-line py-2">
                <Link href={`/leagues/${league.id}/scoreboard?week=${race.week}`} className="flex items-center justify-between gap-3 hover:text-action">
                  <span className="min-w-0"><span className="block truncate font-semibold">{name}</span><span className="block truncate text-sm text-muted">{race.week}. {race.name}</span></span>
                  {done ? (
                    <span className="shrink-0 text-right"><strong className={COLOR[done.outcome]}>{LETTER[done.outcome]}</strong><span className="block text-sm text-muted tabular-nums">{points(done.points)} to {points(done.against)}</span></span>
                  ) : live ? (
                    <span className="shrink-0 text-right"><strong className="text-go">Live</strong><span className="block text-sm text-muted tabular-nums">{points(live.points)} to {points(live.against)}</span></span>
                  ) : <span className="shrink-0 text-sm text-muted">{race.status === "live" ? "Live" : locked ? "Locked" : "Upcoming"}</span>}
                </Link>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section aria-labelledby="by-race">
        <h2 id="by-race" className="display mb-3 text-3xl uppercase">Race by race</h2>
        {recent.length === 0 ? (
          <p className="text-muted">No races have counted yet. This league starts with race {league.startWeek}.</p>
        ) : (
          <div className="panel overflow-x-auto">
            <table className="w-full">
              <thead className="border-b border-line">
                <tr><th className="th sticky left-0 bg-panel">Team</th>{recent.map((r) => <th key={r.id} className="th text-right"><Link className="hover:text-action hover:underline" href={`/leagues/${league.id}/scoreboard?week=${r.week}`}>{r.name}</Link></th>)}</tr>
              </thead>
              <tbody className="divide-y divide-line">
                {standings.map((s) => (
                  <tr key={s.teamId}>
                    <th scope="row" className="td sticky left-0 max-w-40 truncate bg-panel text-left font-semibold">{byId.get(s.teamId)?.name}</th>
                    {recent.map((r) => {
                      const entry = byRace.get(r.id)?.get(s.teamId);
                      const p = entry?.points;
                      const top = p && p === high.get(r.id);
                      const versusResult = versus ? result(r.id, s.teamId) : null;
                      return (
                        <td key={r.id} className={`td text-right whitespace-nowrap ${p == null ? "text-muted" : top ? `font-bold ${versus ? "" : "text-go"}` : ""}`}>
                          {versusResult && <span className={`mr-1.5 font-bold ${COLOR[versusResult.outcome]}`}>{LETTER[versusResult.outcome]}</span>}
                          {p == null ? "–" : points(p)}{entry?.adjustments.length ? <span title="Changed by the commissioner">*</span> : null}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {recent.length > 0 && <p className="mt-2 text-sm text-muted">The best score in each race is in {versus ? "bold" : "green"}. A dash means no lineup.{recent.some((r) => standings.some((s) => byRace.get(r.id)?.get(s.teamId)?.adjustments.length)) && " An asterisk means the commissioner changed that score."}</p>}
      </section>
    </div>
  );
}
