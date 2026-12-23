import type { Metadata } from "next";
import { getFullTime } from "@/lib/services/full-time";
import { requireMember } from "@/lib/services/leagues";
import { getDriverPool } from "@/lib/services/races";
import { FullTimePicker, TeamForm } from "./edit";

export const metadata: Metadata = { title: "My team" };

export default async function TeamPage({ params }: { params: Promise<{ id: string }> }) {
  const { league, team } = await requireMember((await params).id);
  const [fullTime, pool] = await Promise.all([getFullTime(league, team.id), getDriverPool(league.seriesId, league.season)]);
  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-6">
      <TeamForm leagueId={league.id} team={{ id: team.id, name: team.name, logo: team.logo, catchphrase: team.catchphrase }} />
      {fullTime.slots > 0 && (
        <FullTimePicker
          leagueId={league.id}
          slots={fullTime.slots}
          picks={fullTime.active.get(team.id) ?? []}
          drivers={pool.drivers.map((d) => ({ id: d.id, first: d.first, last: d.last, name: d.name, photo: d.photo, car: d.car, team: d.team }))}
        />
      )}
    </div>
  );
}
