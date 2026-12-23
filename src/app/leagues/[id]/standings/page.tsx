import type { Metadata } from "next";
import Link from "next/link";
import { points } from "@/lib/format";
import { requireMember } from "@/lib/services/leagues";
import { getLeagueScores } from "@/lib/services/scores";

export const metadata: Metadata = { title: "Standings" };

export default async function StandingsPage({ params }: { params: Promise<{ id: string }> }) {
  const { league, team, teams } = await requireMember((await params).id);
  const { standings, races, byRace } = await getLeagueScores(league.id);
  const byId = new Map(teams.map((t) => [t.id, t]));
  const recent = [...races].reverse();
  const high = new Map(races.map((r) => [r.id, Math.max(0, ...[...(byRace.get(r.id)?.values() ?? [])].map((s) => s.points))]));

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-6">
      <section aria-labelledby="season">
        <h2 id="season" className="display mb-3 text-3xl uppercase">Standings</h2>
        <div className="panel overflow-x-auto">
          <table className="w-full">
            <thead className="border-b border-line">
              <tr><th className="th">Rank</th><th className="th">Team</th><th className="th text-right">Points</th><th className="th text-right">Behind</th><th className="th hidden text-right sm:table-cell">Race wins</th><th className="th hidden text-right sm:table-cell">Best race</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {standings.map((s) => (
                <tr key={s.teamId} className={s.teamId === team.id ? "bg-you" : ""}>
                  <td className="td display text-3xl">{s.rank}</td>
                  <td className="td"><Link href={`/leagues/${league.id}/starts?team=${s.teamId}`} className="block font-bold underline-offset-4 hover:text-action hover:underline">{byId.get(s.teamId)?.name}</Link><span className="block text-sm text-muted">{byId.get(s.teamId)?.managerName}</span></td>
                  <td className="td display text-right text-3xl">{points(s.points)}</td>
                  <td className="td text-right text-muted">{s.behind ? `-${points(s.behind)}` : "Leader"}</td>
                  <td className="td hidden text-right sm:table-cell">{s.wins}</td>
                  <td className="td hidden text-right sm:table-cell">{points(s.best)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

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
                      const p = byRace.get(r.id)?.get(s.teamId)?.points;
                      return <td key={r.id} className={`td text-right ${p && p === high.get(r.id) ? "font-bold text-go" : p == null ? "text-muted" : ""}`}>{p == null ? "–" : points(p)}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {recent.length > 0 && <p className="mt-2 text-sm text-muted">The best score in each race is in green. A dash means no lineup.</p>}
      </section>
    </div>
  );
}
