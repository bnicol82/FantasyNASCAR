import { ArrowLeft, ExternalLink } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { ordinal, points } from "@/lib/format";
import { seriesShort } from "@/lib/nascar/series";
import type { DriverResult, DriverView } from "@/lib/services/drivers";
import type { Headline } from "@/lib/services/news";
import { DriverPhoto, NumberPlate } from "./driver";
import { LocalTime } from "./time";

const FIRST_STORIES = 5;

function Story({ story }: { story: Headline }) {
  return (
    <li>
      <a href={story.url} target="_blank" rel="noopener noreferrer" className="group block px-4 py-3 hover:bg-inset">
        <span className="block font-semibold text-pretty group-hover:text-action">{story.title}</span>
        <span className="mt-0.5 block text-sm text-muted">{story.source}, <LocalTime at={story.publishedAt.toISOString()} format="date" /><span className="sr-only"> (opens in a new tab)</span></span>
      </a>
    </li>
  );
}

function News({ view, news }: { view: DriverView; news: Headline[] }) {
  const { driver } = view;
  const more = news.slice(FIRST_STORIES);
  return (
    <section aria-labelledby="news">
      <h2 id="news" className="display mb-3 text-3xl uppercase">News</h2>
      <div className="panel overflow-hidden">
        {news.length === 0 && <p className="p-4 text-muted">No recent stories mention {driver.fullName}. New ones appear here as they&apos;re published.</p>}
        <ul className="divide-y divide-line">{news.slice(0, FIRST_STORIES).map((s) => <Story key={s.id} story={s} />)}</ul>
        {more.length > 0 && (
          <details className="group/more border-t border-line">
            <summary className="px-4 py-3 font-semibold text-action hover:bg-inset group-open/more:hidden">Show {more.length} more</summary>
            <ul className="divide-y divide-line">{more.map((s) => <Story key={s.id} story={s} />)}</ul>
          </details>
        )}
        {driver.pageUrl && (
          <a href={driver.pageUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 border-t border-line px-4 py-3 font-semibold text-action hover:bg-inset">
            {driver.fullName} on NASCAR.com <ExternalLink className="size-4" aria-hidden /><span className="sr-only">(opens in a new tab)</span>
          </a>
        )}
      </div>
    </section>
  );
}

function Results({ view }: { view: DriverView }) {
  const seasons = [...Map.groupBy(view.results, (r) => r.race.season)];
  const row = ({ race, entry, points: earned }: DriverResult) => (
    <tr key={race.id}>
      <td className={`td display text-3xl ${entry.finish === 1 ? "text-go" : ""}`}>{entry.finish}</td>
      <td className="td">
        <Link href={`/races/${race.id}`} className="block font-bold underline-offset-4 hover:text-action hover:underline">{race.name}</Link>
        <span className="block text-sm text-muted"><LocalTime at={race.scheduledAt.toISOString()} format="date" />, {race.trackName}{race.week == null && ", exhibition"}</span>
      </td>
      <td className="td text-right">{entry.start ?? "–"}</td>
      <td className="td hidden text-right sm:table-cell">{entry.lapsLed || "–"}</td>
      <td className="td text-right font-bold">{earned == null ? "–" : points(earned)}</td>
      <td className="td hidden whitespace-nowrap text-muted sm:table-cell">{entry.disqualified ? "Disqualified" : entry.status}</td>
    </tr>
  );
  return (
    <section aria-labelledby="results" className="min-w-0">
      <h2 id="results" className="display mb-3 text-3xl uppercase">Race results</h2>
      {!seasons.length && <p className="text-muted">No finished races yet.</p>}
      <div className="space-y-6">
        {seasons.map(([season, results]) => (
          <div key={season}>
            {seasons.length > 1 && <h3 className="display mb-2 text-2xl">{season}</h3>}
            <div className="panel overflow-x-auto">
              <table className="w-full">
                <caption className="sr-only">{season} {seriesShort(view.series)} results, newest first</caption>
                <thead className="border-b border-line"><tr><th className="th">Finish</th><th className="th">Race</th><th className="th text-right">Start</th><th className="th hidden text-right sm:table-cell">Laps led</th><th className="th text-right">Points</th><th className="th hidden sm:table-cell">Status</th></tr></thead>
                <tbody className="divide-y divide-line">{results.map(row)}</tbody>
              </table>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/** A driver's page: who they are, how their season is going, the latest headlines and every result. */
export function DriverProfile({ view, news, base, back, children }: {
  view: DriverView;
  news: Headline[];
  /** This page's own address, for switching series. */
  base: string;
  back: { href: string; label: string };
  /** Shown above the news, e.g. who has started this driver in a league. */
  children?: ReactNode;
}) {
  const { driver, summary, series, seriesIds, season, car, team, make } = view;
  const stats: [string, string][] = summary
    ? [
        ["Points", points(summary.points)], ["Avg finish", summary.avgFinish?.toFixed(1) ?? "–"], ["Wins", points(summary.wins)], ["Top 5s", points(summary.top5)],
        ["Top 10s", points(summary.top10)], ["Laps led", points(summary.lapsLed)], ["Starts", points(summary.starts)],
      ]
    : [];
  return (
    <>
      <section className="on-pit bg-pit text-white" aria-label={driver.fullName}>
        <div className="mx-auto max-w-6xl px-4 py-5">
          <Link href={back.href} className="inline-flex items-center gap-1.5 text-sm font-semibold text-pit-muted hover:text-white"><ArrowLeft className="size-4" aria-hidden />{back.label}</Link>
          <div className="mt-3 grid grid-cols-[7rem_minmax(0,1fr)] items-end gap-x-4 gap-y-5 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-x-6">
            <DriverPhoto photo={driver.photoUrl} car={car} team={team} className="h-36 rounded-lg sm:row-span-2 sm:h-56" />
            <div className="min-w-0">
              <h1 className="display uppercase"><span className="block text-2xl text-pit-muted sm:text-3xl">{driver.firstName}</span><span className="block text-5xl break-words sm:text-7xl">{driver.lastName}</span></h1>
              <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1"><NumberPlate car={car} team={team} size="sm" /><span className="text-pit-muted">{[team, make].filter(Boolean).join(", ")}</span></p>
            </div>
            <div className="col-span-2 sm:col-span-1 sm:col-start-2">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <p className="font-semibold">{summary ? `${ordinal(summary.rank)} in total ${season} ${seriesShort(series)} points` : `No ${seriesShort(series)} points races yet`}</p>
                {seriesIds.length > 1 && (
                  <nav aria-label="Series" className="flex gap-1">
                    {seriesIds.map((id) => <Link key={id} href={`${base}?series=${id}`} scroll={false} aria-current={id === series ? "page" : undefined} className="btn btn-sm text-pit-muted hover:text-white aria-[current=page]:bg-white aria-[current=page]:text-pit">{seriesShort(id)}</Link>)}
                  </nav>
                )}
              </div>
              {stats.length > 0 && (
                <dl className="grid grid-cols-4 gap-x-4 gap-y-3 sm:grid-cols-7">
                  {stats.map(([label, value]) => <div key={label}><dt className="text-sm text-pit-muted">{label}</dt><dd className="display text-3xl">{value}</dd></div>)}
                </dl>
              )}
            </div>
          </div>
        </div>
      </section>
      <div className="mx-auto grid max-w-6xl gap-x-6 gap-y-8 px-4 py-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-8 lg:order-last">{children}<News view={view} news={news} /></div>
        <Results view={view} />
      </div>
    </>
  );
}
