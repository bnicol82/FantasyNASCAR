import { Trophy } from "lucide-react";
import Link from "next/link";
import { points, plural } from "@/lib/format";
import type { Playoffs } from "@/lib/game/playoffs";
import type { PlayoffRules } from "@/lib/game/settings";
import { TeamBadge, type BadgeTeam } from "./team-badge";

type Race = { id: number; week: number | null; name: string; status: "scheduled" | "live" | "final" };

/** What happens next, in one or two sentences. */
function outlook(p: Playoffs, rules: PlayoffRules, races: Race[], nameOf: (id: string) => string): string {
  const last = races.at(-1)!;
  if (p.champion) return `${nameOf(p.champion)} won the championship ${rules.championship === "race" ? `with the best score of the finalists in ${last.name}` : "with the most playoff points"}.`;
  if (p.next) {
    const race = races[p.next.after - 1]!;
    return `${p.next.out === 1 ? "The team with the fewest points goes" : `The ${p.next.out} teams with the fewest points go`} home after ${race.name}.`;
  }
  const left = plural(p.teams.filter((t) => t.state === "alive").length, "team");
  return rules.championship === "race" ? `${left} left. Whoever scores the most in ${last.name} wins the championship.` : `${left} left. Whoever has the most playoff points after ${last.name} wins the championship.`;
}

/** The playoff table: who's in, what they've scored, and who's in trouble. */
export function PlayoffTable({ playoffs: p, rules, races, teams, myTeamId, base, scoreOf }: {
  playoffs: Playoffs; rules: PlayoffRules; races: Race[]; teams: (BadgeTeam & { managerName: string })[]; myTeamId: string; base: string; scoreOf: (raceId: number, teamId: string) => number;
}) {
  const byId = new Map(teams.map((t) => [t.id, t]));
  const run = races.map((r, i) => ({ ...r, i })).filter((r) => r.status !== "scheduled");
  // With one race to go for the title, that race is what matters.
  const oneRace = rules.championship === "race" && p.teams.some((t) => t.final != null);
  return (
    <section aria-labelledby="playoffs">
      <h2 id="playoffs" className="display text-3xl uppercase">Playoffs</h2>
      <p className="mt-1 mb-3 flex items-start gap-2 text-muted">{p.champion && <Trophy className="mt-0.5 size-5 shrink-0 text-caution" aria-hidden />}<span>{outlook(p, rules, races, (id) => byId.get(id)!.name)}</span></p>
      <div className="panel overflow-x-auto">
        <table className="w-full">
          <thead className="border-b border-line">
            <tr>
              <th className="th">Rank</th><th className="th">Team</th>
              {oneRace && <th className="th text-right">Final race</th>}
              <th className="th text-right">Points</th>
              <th className="th text-right">Bonus</th>
              {[...run].reverse().map((r) => <th key={r.id} className="th hidden text-right md:table-cell"><Link className="hover:text-action hover:underline" href={`${base}/scoreboard?week=${r.week}`} title={r.name}>Race {r.week}</Link></th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {p.teams.map((t) => {
              const team = byId.get(t.teamId)!;
              const status = t.state === "champion" ? "Champion" : t.state === "out" ? `Out after race ${races[t.outAfter! - 1]!.week}` : p.atRisk.has(t.teamId) ? "Would go home" : null;
              return (
                <tr key={t.teamId} className={`${t.teamId === myTeamId ? "bg-you" : ""} ${t.state === "out" ? "text-muted" : ""}`}>
                  <td className="td display text-3xl">{t.rank}</td>
                  <td className="td">
                    <span className="flex items-center gap-3">
                      <span className={t.state === "out" ? "opacity-50 grayscale" : ""}><TeamBadge team={team} /></span>
                      <span className="min-w-0">
                        <Link href={`${base}/drivers/starts?team=${t.teamId}`} className="block font-bold underline-offset-4 hover:text-action hover:underline">{team.name}</Link>
                        <span className="block text-sm text-muted">Seed {t.seed}{status && <>, <strong className={t.state === "champion" ? "text-go" : t.state === "out" ? "font-normal" : "text-stop"}>{status.toLowerCase()}</strong></>}</span>
                      </span>
                    </span>
                  </td>
                  {oneRace && <td className="td display text-right text-3xl">{t.final == null ? <span className="text-muted">–</span> : points(t.final)}</td>}
                  <td className={`td text-right ${oneRace ? "" : "display text-3xl"}`}>{points(t.points)}</td>
                  <td className="td text-right text-muted">{t.bonus ? `+${points(t.bonus)}` : 0}</td>
                  {[...run].reverse().map((r) => <td key={r.id} className="td hidden text-right md:table-cell">{t.outAfter != null && r.i >= t.outAfter ? <span className="text-muted">–</span> : points(scoreOf(r.id, t.teamId))}</td>)}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-sm text-muted">Points are the bonus for making the playoffs plus every playoff race. Ties go to the higher seed.</p>
    </section>
  );
}
