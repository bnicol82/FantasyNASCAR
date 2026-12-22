import { Lock, LockOpen } from "lucide-react";
import { FLAG } from "@/lib/nascar/flags";

export type StageRace = { stageLaps: number[]; laps: number; currentLap: number; flag: number | null; status: "scheduled" | "live" | "final" };

const flagFill = (race: StageRace) =>
  race.status === "final" || race.flag === FLAG.checkered ? "checkered"
  : race.flag === FLAG.caution ? "bg-flag-yellow"
  : race.flag === FLAG.red ? "bg-flag-red"
  : "bg-flag-green";

/** The race as a strip of stages, with a marker where the garage door comes down. */
export function StageBar({ race, garage }: { race: StageRace; garage: boolean }) {
  const { stageLaps } = race;
  if (stageLaps.length < 2) return null;
  const starts = stageLaps.map((_, i) => stageLaps.slice(0, i).reduce((a, b) => a + b, 0));
  const total = stageLaps.reduce((a, b) => a + b, 0);
  const cutoff = starts[2];
  const closed = race.status === "final" || (cutoff != null && race.status === "live" && race.currentLap >= cutoff);
  const lap = race.status === "final" ? total : race.currentLap;
  return (
    <div>
      <div className="flex gap-1">
        {stageLaps.map((laps, i) => {
          const filled = Math.max(0, Math.min(1, (lap - starts[i]!) / laps));
          const locked = garage && i >= 2;
          return (
            <div key={i} style={{ flexGrow: laps }} className="min-w-0 basis-0">
              <div className={`relative h-3 -skew-x-20 overflow-hidden rounded-[2px] bg-pit-line ${locked ? "hatch" : ""}`}>
                <div className={`h-full ${flagFill(race)}`} style={{ width: `${filled * 100}%` }} />
              </div>
              <p className="mt-1.5 truncate text-xs text-pit-muted">Stage {i + 1}<span className="hidden sm:inline">, {laps} laps</span></p>
            </div>
          );
        })}
      </div>
      {garage && cutoff != null && (
        <p className="mt-2 flex items-center gap-1.5 text-sm text-pit-muted">
          {closed ? <Lock className="size-4 text-flag-red" aria-hidden /> : <LockOpen className="size-4 text-flag-green" aria-hidden />}
          {closed ? `Garage closed when stage 3 started, after lap ${cutoff}.`
            : race.status === "live" ? `Garage open. It closes in ${cutoff - race.currentLap} laps, when stage 3 starts.`
            : `Garage swaps stay open until stage 3 starts, after lap ${cutoff}.`}
        </p>
      )}
    </div>
  );
}
