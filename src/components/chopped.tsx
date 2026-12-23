import { Trophy } from "lucide-react";
import Link from "next/link";
import { points } from "@/lib/format";
import { chopOutlook } from "@/lib/standing";
import type { Chopped } from "@/lib/game/chopped";
import type { ChopRules } from "@/lib/game/settings";
import { TeamBadge, type BadgeTeam } from "./team-badge";
import { LocalTime } from "./time";

/** Who's left, who's on the block, and who has already gone home. */
export function ChoppedTable({ chopped: c, rules, races, teams, myTeamId, base }: {
  chopped: Chopped; rules: ChopRules; races: { id: number; week: number | null; name: string }[]; teams: (BadgeTeam & { managerName: string })[]; myTeamId: string; base: string;
}) {
  const byId = new Map(teams.map((t) => [t.id, t]));
  return (
    <section aria-labelledby="chopped">
      <h2 id="chopped" className="display text-3xl uppercase">Standings</h2>
      <p className="mt-1 mb-3 flex items-start gap-2 text-muted">{c.champion && <Trophy className="mt-0.5 size-5 shrink-0 text-caution" aria-hidden />}<span>{chopOutlook(c, rules, races, (id) => byId.get(id)!.name)}</span></p>
      {c.pendingUntil && (
        <p className="mb-3 rounded-md bg-you px-3 py-2">The latest chop becomes official <LocalTime at={c.pendingUntil.toISOString()} />. Until then, it changes if NASCAR changes the race results.</p>
      )}
      <div className="panel overflow-x-auto">
        <table className="w-full">
          <thead className="border-b border-line">
            <tr>
              <th className="th">Rank</th><th className="th">Team</th>
              {c.scoring && <th className="th text-right">{rules.every === 1 ? "This race" : "This round"}</th>}
              <th className="th text-right">Season</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {c.teams.map((t, i) => {
              const team = byId.get(t.teamId)!;
              const out = t.state === "out";
              const status = t.state === "champion" ? "Champion" : out ? `${t.official ? "Chopped" : "Lowest score"} after race ${t.outAfter}, with ${points(t.round)}` : t.atRisk ? "On the chopping block" : null;
              const line = (t.atRisk && !c.teams[i - 1]?.atRisk) || (out && c.teams[i - 1] && c.teams[i - 1]!.state !== "out");
              return (
                <tr key={t.teamId} className={`${t.teamId === myTeamId ? "bg-you" : ""} ${out ? "text-muted" : ""} ${line ? `border-t-2! ${t.atRisk ? "border-t-stop!" : "border-t-ink!"}` : ""}`}>
                  <td className="td display text-3xl">{out ? "–" : t.rank}</td>
                  <td className="td">
                    <span className="flex items-center gap-3">
                      <span className={out ? "opacity-50 grayscale" : ""}><TeamBadge team={team} /></span>
                      <span className="min-w-0">
                        <Link href={`${base}/drivers/starts?team=${t.teamId}`} className="block font-bold underline-offset-4 hover:text-action hover:underline">{team.name}</Link>
                        <span className="block text-sm text-muted">{team.managerName}{status && <>, <strong className={t.state === "champion" ? "text-go" : out ? "font-normal" : "text-stop"}>{status.toLowerCase()}</strong></>}</span>
                      </span>
                    </span>
                  </td>
                  {c.scoring && <td className="td display text-right text-3xl">{out ? <span className="text-muted">–</span> : points(t.round)}</td>}
                  <td className={`td text-right ${c.scoring ? "" : "display text-3xl"}`}>{points(t.total)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-sm text-muted">{rules.every > 1 && "Scores add up between chops, then start again from zero. "}If teams tie, the one with fewer points this season goes home.</p>
    </section>
  );
}
