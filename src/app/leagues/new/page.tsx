import type { Metadata } from "next";
import { requireUser } from "@/lib/auth";
import { plural } from "@/lib/format";
import { SERIES } from "@/lib/nascar/series";
import { currentSeason, getPointsRaces } from "@/lib/services/races";
import { NewLeagueForm } from "./form";

export const metadata: Metadata = { title: "New league" };

export default async function NewLeaguePage() {
  const user = await requireUser("/leagues/new");
  const now = new Date();
  const seasons = (
    await Promise.all(
      Object.entries(SERIES).map(async ([id, s]) => {
        const seriesId = Number(id);
        const season = await currentSeason(seriesId);
        const left = (await getPointsRaces(seriesId, season)).filter((r) => r.status === "scheduled" && r.scheduledAt > now);
        return left.length ? [{ seriesId, season, label: `${s.name} ${season}`, note: `${plural(left.length, "race")} to go, starting with ${left[0]!.name}.` }] : [];
      }),
    )
  ).flat();
  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <h1 className="display text-5xl uppercase">Start a league</h1>
      {seasons.length ? <div className="mt-6"><NewLeagueForm seasons={seasons} userName={user.name.split(" ")[0]!} /></div> : (
        <p className="panel mt-6 p-5">NASCAR hasn&apos;t published the next season&apos;s schedule yet. We check every few hours, so come back soon and you&apos;ll be able to start a league.</p>
      )}
    </div>
  );
}
