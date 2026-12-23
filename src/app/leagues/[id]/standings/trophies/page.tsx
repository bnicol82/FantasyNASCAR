import type { Metadata } from "next";
import { ChevronLeft, Crown, Flame, Gauge, Medal, Scale, Sparkles, Swords, ThumbsDown, Trophy, Zap, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { BringBack } from "@/components/bring-back";
import { TeamBadge } from "@/components/team-badge";
import { ordinal, plural, points, record } from "@/lib/format";
import { rivalsOf, type LeagueRecord, type RaceRef, type RecordKey, type Rivalry } from "@/lib/game/trophies";
import { requireMember } from "@/lib/services/leagues";
import { whatsNext } from "@/lib/services/seasons";
import { getTrophies } from "@/lib/services/trophies";
import { RivalPicker } from "./rival-picker";

export const metadata: Metadata = { title: "Trophy room" };

const RECORDS: Record<RecordKey, { label: string; icon: LucideIcon }> = {
  titles: { label: "Most championships", icon: Trophy },
  high: { label: "Highest score in a race", icon: Crown },
  driver: { label: "Best driver pick", icon: Sparkles },
  season: { label: "Most points in a season", icon: Gauge },
  wins: { label: "Most race wins", icon: Medal },
  biggest: { label: "Biggest win", icon: Swords },
  closest: { label: "Closest win", icon: Scale },
  streak: { label: "Longest winning streak", icon: Flame },
  best: { label: "Best season record", icon: Zap },
  low: { label: "Lowest score in a race", icon: ThumbsDown },
};
const UNIT: Partial<Record<RecordKey, string>> = { titles: "title", wins: "win", streak: "win" };

export default async function TrophiesPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ manager?: string }> }) {
  const { league, team: mine, teams, user, isCommissioner } = await requireMember((await params).id);
  const [room, next, { manager }] = await Promise.all([getTrophies(league.id), whatsNext(league, user.id), searchParams]);
  const { seasons, records, fiercest, team, teamOf, driverName } = room;
  /** Seasons this person was in. The others' pages aren't theirs to open. */
  const open = new Set(seasons.filter((s) => s.teams.some((t) => t.userId === user.id)).map((s) => s.league.id));

  const chosen = teams.find((t) => t.id === manager) ?? mine;
  const rivals = rivalsOf(room.rivalries, chosen.userId);
  const versus = seasons.filter((s) => s.season.headToHead).length;

  const place = (r: RaceRef) => {
    const text = `${r.name}, ${r.season}`;
    return open.has(r.leagueId) ? <Link href={`/leagues/${r.leagueId}/scoreboard/recap?week=${r.week}`} className="underline underline-offset-4 hover:text-action">{text}</Link> : text;
  };
  const value = (r: LeagueRecord) => (r.record ? record(r.record) : UNIT[r.key] ? plural(r.value, UNIT[r.key]!) : points(r.value));
  const note = (r: LeagueRecord): ReactNode => (
    <>
      {r.driverId && <>Started {driverName(r.driverId)}, </>}
      {r.against && <>Beat {team(r.against).name}, </>}
      {r.race ? <>{r.key === "streak" && "Through "}{place(r.race)}</> : r.season}
    </>
  );
  const against = (r: Rivalry) => (
    <>
      <strong className="display text-3xl whitespace-nowrap">{record(r)}</strong>
      <span className="block text-sm text-muted tabular-nums">{points(r.points)} to {points(r.against)}</span>
    </>
  );

  return (
    <>
      <section className="on-pit bg-pit text-white" aria-labelledby="champions">
        <div className="checkered h-2" aria-hidden />
        <div className="mx-auto max-w-6xl px-4 py-6">
          <Link href={`/leagues/${league.id}/standings`} className="mb-3 inline-flex items-center gap-1 text-pit-muted hover:text-white"><ChevronLeft className="size-4" aria-hidden />Standings</Link>
          <h2 id="champions" className="display text-5xl uppercase sm:text-6xl">Trophy room</h2>
          <ol className="mt-5 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {seasons.map(({ league: l, season: s, standings, total }) => {
              const [podium, won] = [standings.filter((x) => !s.champions.includes(x.teamId)).slice(0, 2), s.champions.map(team)];
              const leader = standings[0];
              const all = <span className="font-semibold text-white underline underline-offset-4">Final standings</span>;
              return (
                <li key={l.id} className={`flex flex-col gap-4 rounded-lg border bg-pit-2 p-4 sm:p-5 ${won.length ? "border-flag-yellow" : "border-pit-line"}`}>
                  <p className="flex items-center justify-between gap-3">
                    <span className="display text-4xl">{s.season}</span>
                    {won.length > 0 ? <span className="flex items-center gap-2 font-bold text-flag-yellow"><Trophy className="size-5" aria-hidden />{won.length > 1 ? "Co-champions" : "Champion"}</span>
                      : <span className="text-pit-muted">{s.over ? "No champion" : s.races.length ? `${s.races.length} of ${total} races` : "Not started"}</span>}
                  </p>
                  {won.map((t) => (
                    <div key={t.id} className="flex items-center gap-4">
                      <TeamBadge team={t} size="lg" />
                      <p className="min-w-0"><strong className="display block text-3xl leading-none wrap-anywhere">{t.name}</strong><span className="mt-1 block text-pit-muted">{t.managerName}</span></p>
                    </div>
                  ))}
                  {!won.length && !s.over && (
                    s.races.length && leader ? (
                      <div className="flex items-center gap-3">
                        <TeamBadge team={team(leader.teamId)} />
                        <p className="min-w-0"><strong className="block truncate">{team(leader.teamId).name}</strong><span className="block text-pit-muted">Leads for now</span></p>
                      </div>
                    ) : <p className="text-pit-muted">The trophy goes to whoever wins it this year.</p>
                  )}
                  {won.length > 0 && podium.length > 0 && (
                    <ul className="mt-auto space-y-2 border-t border-pit-line pt-3">
                      {podium.map((x) => <li key={x.teamId} className="flex items-center gap-2.5"><span className="display w-8 text-xl text-pit-muted">{ordinal(x.rank)}</span><TeamBadge team={team(x.teamId)} size="sm" /><span className="min-w-0 truncate">{team(x.teamId).name}</span></li>)}
                    </ul>
                  )}
                  {s.over && l.id !== league.id && open.has(l.id) && <Link href={`/leagues/${l.id}/standings`}>{all}</Link>}
                </li>
              );
            })}
          </ol>
        </div>
      </section>

      <div className="mx-auto max-w-6xl space-y-8 px-4 py-6">
        <BringBack leagueId={league.id} next={next} isCommissioner={isCommissioner} season={league.season} />

        <section aria-labelledby="records">
          <h2 id="records" className="display mb-3 text-3xl uppercase">Records</h2>
          {records.length === 0 ? <p className="text-muted">Records start with this league&apos;s first race.</p> : (
            <ul className="grid gap-3 md:grid-cols-2">
              {records.map((r) => {
                const { label, icon: Icon } = RECORDS[r.key];
                return (
                  <li key={r.key} className="panel flex flex-col gap-3 p-4">
                    <p className="flex items-start justify-between gap-3">
                      <span className="flex items-center gap-2 pt-1 font-bold"><Icon className="size-5 shrink-0 text-muted" aria-hidden />{label}</span>
                      <strong className="display shrink-0 text-4xl leading-none">{value(r)}</strong>
                    </p>
                    {r.teamIds.map(team).map((t) => (
                      <p key={t.id} className="flex items-center gap-3">
                        <TeamBadge team={t} />
                        <span className="min-w-0"><strong className="block truncate">{t.name}</strong><span className="block text-sm text-muted">{t.managerName}</span>{(r.race || r.season) && <span className="block text-sm text-muted">{note(r)}</span>}</span>
                      </p>
                    ))}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {room.rivalries.length > 0 && (
          <section aria-labelledby="rivalries">
            <h2 id="rivalries" className="display text-3xl uppercase">Rivalries</h2>
            <p className="mt-1 mb-3 text-muted">{versus === seasons.length ? "Every head-to-head matchup these managers have had." : versus ? "Head-to-head seasons count matchups. In the others, whoever scores more in a race gets the win." : "In every race both managers entered, whoever scored more gets the win."}</p>
            {fiercest && (
              <div className="panel mb-3 border-l-4 border-l-stop p-4 sm:p-5">
                <h3 className="mb-3 flex items-center gap-2 font-bold text-stop"><Flame className="size-5" aria-hidden />Fiercest rivalry</h3>
                <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 sm:gap-6">
                  {fiercest.userIds.map(teamOf).map((t, i) => (
                    <div key={t.id} className={`flex min-w-0 flex-col items-center gap-2 text-center ${i ? "order-last" : ""}`}>
                      <TeamBadge team={t} />
                      <p className="max-w-full"><strong className="block leading-tight wrap-anywhere">{t.name}</strong><span className="block truncate text-sm text-muted">{t.managerName}</span></p>
                    </div>
                  ))}
                  <p className="text-center">{against(fiercest)}</p>
                </div>
              </div>
            )}
            <div className="panel">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
                <h3 className="font-bold">{chosen.id === mine.id ? "Your record against everyone" : `${chosen.name} against everyone`}</h3>
                <RivalPicker value={chosen.id} teams={teams.map((t) => ({ id: t.id, label: t.id === mine.id ? `${t.name} (you)` : t.name }))} />
              </div>
              {rivals.length === 0 ? <p className="px-4 py-3 text-muted">Nobody yet.</p> : (
                <ul className="divide-y divide-line">
                  {rivals.map((r) => {
                    const t = teamOf(r.userIds[1]);
                    return (
                      <li key={t.id} className="flex items-center gap-3 px-4 py-3">
                        <TeamBadge team={t} />
                        <span className="min-w-0 flex-1">
                          <strong className="block truncate">{t.name}</strong>
                          <span className="block text-sm text-muted">{t.managerName}. Last time: {r.last.points > r.last.against ? "won" : r.last.points < r.last.against ? "lost" : "tied"} {points(r.last.points)} to {points(r.last.against)}, {place(r.last)}</span>
                        </span>
                        <span className={`shrink-0 text-right ${r.won > r.lost ? "[&>strong]:text-go" : r.won < r.lost ? "[&>strong]:text-stop" : ""}`}>{against(r)}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
