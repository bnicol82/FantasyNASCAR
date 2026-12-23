import { Plus } from "lucide-react";
import Link from "next/link";
import { RaceBanner } from "@/components/race-banner";
import { Reminders } from "@/components/reminders";
import { LocalTime } from "@/components/time";
import { getUser } from "@/lib/auth";
import { TeamBadge } from "@/components/team-badge";
import { ordinal, plural, points, record } from "@/lib/format";
import { lineupLocked, lineupPhase } from "@/lib/game/race-window";
import { describeLeague, FORMAT_INFO, FORMATS, lateRules } from "@/lib/game/settings";
import { seriesShort } from "@/lib/nascar/series";
import { getCurrentDraft } from "@/lib/services/drafts";
import { getMyLeagues } from "@/lib/services/leagues";
import { countWaiting } from "@/lib/services/moves";
import { pushKey } from "@/lib/services/push";
import { currentSeason, focusRace, getPointsRaces } from "@/lib/services/races";
import { getLeagueScores } from "@/lib/services/scores";
import { continuedLeagues } from "@/lib/services/seasons";
import { lineupProblem, stillPlaying } from "@/lib/services/todo";
import { toBanner } from "@/lib/services/view";
import { standingNote } from "@/lib/standing";
import { JoinByCode } from "./join-by-code";

export default async function HomePage() {
  const user = await getUser();
  const race = focusRace(await getPointsRaces(1, await currentSeason(1)));
  const banner = race && <RaceBanner race={toBanner(race)} started={lineupLocked(race, new Date())} />;
  if (!user) return <Landing banner={banner} />;

  const [all, continued] = await Promise.all([getMyLeagues(user.id), continuedLeagues(user.id)]);
  // A league that has been brought back is played in its new season. The old one stays within reach below.
  const mine = all.filter((m) => !continued.has(m.league.id));
  const past = all.filter((m) => continued.has(m.league.id));
  const [cards, key] = await Promise.all([Promise.all(mine.map(async (m) => ({ ...m, ...(await leagueStatus(m)) }))), mine.length ? pushKey().catch((e) => void console.error("[push]", e)) : null]);
  // Leagues still being played come first.
  cards.sort((a, b) => Number(a.over) - Number(b.over));
  return (
    <>
      {banner}
      <div className="mx-auto max-w-6xl px-4 py-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="display text-5xl uppercase">My leagues</h1>
          <Link href="/leagues/new" className="btn btn-primary"><Plus className="size-4" aria-hidden />New league</Link>
        </div>
        {cards.length === 0 ? (
          <p className="panel mt-5 p-5">You&apos;re not in a league yet. Start one and invite friends, or enter a code someone gave you.</p>
        ) : (
          <ul className="mt-5 grid gap-3 md:grid-cols-2">
            {cards.map((c) => (
              <li key={c.league.id}>
                <Link href={c.href} className="panel grid h-full grid-cols-[1fr_auto] gap-x-4 gap-y-3 p-5 hover:border-action">
                  <div className="min-w-0">
                    <p className="mb-2 flex items-center gap-2 font-semibold"><TeamBadge team={c.team} size="sm" /><span className="truncate">{c.team.name}</span></p>
                    <h2 className="display truncate text-3xl uppercase">{c.league.name}</h2>
                    <p className="text-muted">{describeLeague(c.league.format, c.league.settings)}, {seriesShort(c.league.seriesId)} {c.league.season}</p>
                  </div>
                  <div className="text-right">
                    <p className="display text-4xl">{c.scored ? ordinal(c.rank) : "–"}</p>
                    <p className="text-sm text-muted">of {plural(c.teamCount, "team")}</p>
                    {c.scored && c.record && <p className="font-bold">{record(c.record)}</p>}
                  </div>
                  <p className={`col-span-2 border-t border-line pt-3 ${c.urgent ? "font-bold text-caution" : "text-muted"}`}>{c.status}{c.scored && !c.urgent && `. ${c.note ?? `${points(c.points)} points so far`}`}</p>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {past.length > 0 && (
          <details className="mt-4">
            <summary className="cursor-pointer font-semibold text-muted hover:text-ink">Past seasons</summary>
            <ul className="panel mt-2 divide-y divide-line">
              {past.map((m) => (
                <li key={m.league.id}><Link href={`/leagues/${m.league.id}/standings`} className="flex items-center gap-3 px-4 py-3 hover:text-action"><TeamBadge team={m.team} size="sm" /><span className="min-w-0 flex-1 truncate font-semibold">{m.league.name}</span><span className="text-muted">{m.league.season}</span></Link></li>
              ))}
            </ul>
          </details>
        )}
        {key && <Reminders publicKey={key} />}
        <JoinByCode />
      </div>
    </>
  );
}

/** What this manager should do next in a league. */
async function leagueStatus({ league, team }: Awaited<ReturnType<typeof getMyLeagues>>[number]) {
  const isCommissioner = league.commissionerId === team.userId;
  const base = `/leagues/${league.id}`;
  const { standings } = await getLeagueScores(league.id);
  const me = standings.find((s) => s.teamId === team.id);
  const common = { rank: me?.rank ?? 1, points: me?.points ?? 0, record: me?.record ?? null, note: me?.playoff || me?.chop ? standingNote(me) : null, scored: (me?.points ?? 0) > 0 || (standings[0]?.points ?? 0) > 0, urgent: false, over: false, href: base };
  const race = focusRace((await getPointsRaces(league.seriesId, league.season)).filter((r) => r.week! >= league.startWeek));
  if (!race) return { ...common, over: true, note: common.note ?? `${points(common.points)} points`, href: `${base}/standings/trophies`, status: "Season complete" };

  if (standings.some((s) => s.chop?.state === "champion")) return { ...common, href: `${base}/standings/trophies`, status: "This league has a winner" };

  const draft = await getCurrentDraft(league);
  if (draft?.status === "live" || draft?.status === "paused") return { ...common, href: `${base}/draft`, urgent: true, status: "Your draft is live now" };
  if (league.format === "season_draft" && draft?.status === "scheduled") {
    return { ...common, href: `${base}/draft`, status: draft.scheduledAt ? <>Drafts <LocalTime at={draft.scheduledAt.toISOString()} /></> : "Waiting to draft" };
  }
  // Nothing left for these teams to do, so don't nag them about a lineup.
  if (!stillPlaying(me, race)) return { ...common, href: me?.chop ? `${base}/standings` : base, status: `Next race: ${race.name}` };
  if (lineupLocked(race, new Date())) return { ...common, urgent: race.status === "live", status: race.status === "live" ? `Live now: ${race.name}` : `${race.name} is about to start` };
  if (league.format === "weekly_draft" && draft?.status === "scheduled" && draft.raceId === race.id) {
    return { ...common, href: `${base}/draft`, status: draft.scheduledAt ? <>Next draft <LocalTime at={draft.scheduledAt.toISOString()} /></> : "Waiting to draft" };
  }
  const late = lateRules(league.settings);
  if (late && lineupPhase(race, true, new Date()) === "late") {
    return { ...common, status: late.changes || late.garageOpen ? `Qualifying has started for ${race.name}. You can still make some changes` : `Lineups are locked for ${race.name}` };
  }
  const problem = await lineupProblem(league, team.id, race);
  if (problem) return { ...common, urgent: true, status: problem };
  const waiting = await countWaiting(league, team.id, isCommissioner);
  if (waiting.offers) return { ...common, urgent: true, href: `${base}/drivers/moves`, status: waiting.offers === 1 ? "You have a trade offer" : `You have ${waiting.offers} trade offers` };
  if (waiting.approvals) return { ...common, urgent: true, href: `${base}/drivers/moves`, status: `${plural(waiting.approvals, "trade")} waiting for your approval` };
  return { ...common, status: `Lineup set for ${race.name}` };
}

function Landing({ banner }: { banner: React.ReactNode }) {
  return (
    <>
      <section className="on-pit bg-pit text-white">
        <div className="mx-auto max-w-6xl px-4 pt-14 pb-12 sm:pt-20">
          <h1 className="display max-w-3xl text-6xl uppercase sm:text-8xl">Your league. Your garage. Every race.</h1>
          <p className="mt-5 max-w-xl text-lg text-pit-muted">Draft for the season, manage starts week to week, or redraft before every race. Scores update live, and you can swap in a garage driver until stage 3.</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link href="/login?new=1" className="btn bg-flag-yellow text-pit hover:brightness-105">Create an account</Link>
            <Link href="/login" className="btn border-pit-line hover:bg-pit-2">Sign in</Link>
          </div>
        </div>
      </section>
      {banner && <div className="border-t border-pit-line">{banner}</div>}
      <section className="mx-auto max-w-6xl px-4 py-12" aria-labelledby="formats">
        <h2 id="formats" className="display text-5xl uppercase">Four ways to play</h2>
        <p className="mt-3 max-w-xl text-lg text-muted">Play the first three for total points, head to head against a new opponent each race, or chopped, where the lowest score goes home until one team is left.</p>
        <div className="mt-6 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          {FORMATS.map((f) => (
            <div key={f} className="border-t-4 border-ink pt-4">
              <h3 className="display text-3xl uppercase">{FORMAT_INFO[f].name}</h3>
              <p className="mt-2">{FORMAT_INFO[f].summary}</p>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
