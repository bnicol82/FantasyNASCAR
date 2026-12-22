import type { ReactNode } from "react";
import { FLAG_LABEL } from "@/lib/nascar/flags";
import { StageBar, type StageRace } from "./stage-bar";
import { Countdown, RaceTime } from "./time";

export type BannerRace = StageRace & { name: string; track: string; scheduledAt: string; startTbd: boolean; tv: string | null; week: number | null };

const FLAG_BG: Record<number, string> = { 1: "bg-flag-green text-pit", 2: "bg-flag-yellow text-pit", 3: "bg-flag-red text-white" };

function Status({ race, started }: { race: BannerRace; started: boolean }) {
  if (race.status === "final") {
    return <span className="inline-flex items-center gap-2 font-bold"><span className="checkered size-4 rounded-[2px]" aria-hidden />Final</span>;
  }
  if (race.status === "live") {
    return (
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className={`rounded-[3px] px-2 py-0.5 font-bold ${FLAG_BG[race.flag ?? 1] ?? "bg-white text-pit"}`}>{FLAG_LABEL[race.flag ?? 1] ?? "Live"}</span>
        <span className="font-semibold tabular-nums">Lap {race.currentLap} of {race.laps}</span>
      </span>
    );
  }
  if (started) return <span className="font-semibold">Waiting for the green flag</span>;
  if (race.startTbd) return <span className="font-semibold">Lineups lock when the race starts</span>;
  return <span className="font-semibold">Lineups lock in <Countdown to={race.scheduledAt} done="moments" /></span>;
}

/** Dark band at the top of race pages: what's racing, where it stands, and when the garage closes. */
export function RaceBanner({ race, garage = false, started, children }: { race: BannerRace; garage?: boolean; started: boolean; children?: ReactNode }) {
  return (
    <section className="on-pit bg-pit text-white" aria-label={`${race.name} status`}>
      <div className="mx-auto grid max-w-6xl gap-x-10 gap-y-4 px-4 py-5 md:grid-cols-[1fr_minmax(18rem,26rem)] md:items-end">
        <div className="min-w-0">
          {children}
          <h2 className="display text-4xl uppercase sm:text-6xl">{race.name}</h2>
          <p className="mt-1.5 text-pit-muted">
            {race.week != null && <>Race {race.week}, </>}{race.track}
            <br />
            <RaceTime at={race.scheduledAt} tbd={race.startTbd} />{race.tv && `, ${race.tv}`}
          </p>
        </div>
        <div className="space-y-3">
          <Status race={race} started={started} />
          <StageBar race={race} garage={garage} />
        </div>
      </div>
    </section>
  );
}
