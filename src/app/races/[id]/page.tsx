import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { NumberPlate } from "@/components/driver";
import { RaceBanner } from "@/components/race-banner";
import { points } from "@/lib/format";
import { lineupLocked } from "@/lib/game/race-window";
import { fieldAwards, scoreDriver, SCORING_PRESETS } from "@/lib/game/scoring";
import { getEntries, getRace, toStats } from "@/lib/services/races";
import { toBanner } from "@/lib/services/view";

type Props = { params: Promise<{ id: string }> };
const load = async ({ params }: Props) => getRace(Number((await params).id) || 0);

export async function generateMetadata(props: Props): Promise<Metadata> {
  return { title: (await load(props))?.name ?? "Race" };
}

export default async function RacePage(props: Props) {
  const race = await load(props);
  if (!race) notFound();
  const entries = await getEntries(race.id);
  const awards = fieldAwards(entries.map((e) => e.entry));
  const ran = race.status !== "scheduled" && entries.some((e) => e.entry.finish != null);
  const stages = [...new Set(entries.flatMap((e) => Object.keys(e.entry.stages)))].sort();
  return (
    <>
      <RaceBanner race={toBanner(race)} started={lineupLocked(race, new Date())} />
      <div className="mx-auto max-w-6xl px-4 py-8">
        <h1 className="display mb-3 text-3xl uppercase">{race.status === "final" ? "Results" : ran ? "Running order" : "Entry list"}</h1>
        {entries.length === 0 ? <p className="text-muted">{race.status === "final" ? "Results are on their way from NASCAR." : "NASCAR posts the entry list early in race week."}</p> : (
          <div className="panel overflow-x-auto">
            <table className="w-full">
              <thead className="border-b border-line"><tr>{ran && <th className="th">Pos</th>}<th className="th">Driver</th><th className={`th text-right ${ran ? "hidden sm:table-cell" : ""}`}>Start</th>{ran && <><th className="th hidden text-right sm:table-cell">Laps</th><th className="th text-right">Led</th>{stages.map((s) => <th key={s} className="th hidden text-right sm:table-cell">Stage {s}</th>)}<th className="th text-right whitespace-normal">NASCAR points</th><th className="th">Status</th></>}</tr></thead>
              <tbody className="divide-y divide-line">
                {entries.map(({ entry, driver }) => (
                  <tr key={driver.id}>
                    {ran && <td className="td display text-2xl">{entry.finish ?? "–"}</td>}
                    <td className="td"><span className="flex items-center gap-3"><NumberPlate car={entry.carNumber} team={entry.team} size="sm" /><span><Link href={`/drivers/${driver.id}?series=${race.seriesId}`} className="block font-bold whitespace-nowrap underline-offset-4 hover:text-action hover:underline">{driver.fullName}</Link><span className="block text-sm whitespace-nowrap text-muted">{entry.team}</span></span></span></td>
                    <td className={`td text-right ${ran ? "hidden sm:table-cell" : ""}`}>{entry.start ?? "–"}</td>
                    {ran && <><td className="td hidden text-right sm:table-cell">{entry.lapsCompleted}</td><td className="td text-right">{entry.lapsLed || "–"}</td>{stages.map((s) => <td key={s} className="td hidden text-right sm:table-cell">{entry.stages[s] ?? "–"}</td>)}<td className="td text-right font-bold">{points(scoreDriver(toStats(entry, awards), SCORING_PRESETS.nascar).total)}</td><td className="td whitespace-nowrap text-muted">{entry.disqualified ? "Disqualified" : entry.status}</td></>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
