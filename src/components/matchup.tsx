import { ordinal, points, record } from "@/lib/format";
import { outcome } from "@/lib/game/matchups";
import type { StandingRow } from "@/lib/services/scores";

export const AVERAGE = "League average";
export const AVERAGE_NOTE = "The other teams' average score";

/** "4-3, 2nd", or just the place before anyone has a result. */
export const standingNote = (s: Pick<StandingRow, "record" | "rank">) =>
  s.record && s.record.won + s.record.lost + s.record.tied > 0 ? `${record(s.record)}, ${ordinal(s.rank)}` : "No results yet";

/** "You lead by 12" and so on, from your side when it's yours. */
export function verdict(side: { points: number; against: number }, status: "scheduled" | "live" | "final", you: boolean, name: string, opponent: string): string {
  if (status === "scheduled") return "Waiting for the green flag";
  const result = outcome(side);
  if (result === "tied") return status === "final" ? "Tied" : "All square";
  const by = points(Math.round(Math.abs(side.points - side.against) * 1000) / 1000);
  if (you) return status === "final" ? `You ${result} by ${by}` : `You ${result === "won" ? "lead" : "trail"} by ${by}`;
  const ahead = result === "won" ? name : opponent;
  return `${ahead} ${status === "final" ? "won" : "leads"} by ${by}`;
}

type Side = { name: string; note: string; points: number | null };

/** Your matchup for the race on screen, under the race banner. */
export function MatchupStrip({ you, opponent, result }: { you: Side; opponent: Side; result: string }) {
  const side = (s: Side, right: boolean) => (
    <div className={`min-w-0 ${right ? "text-right" : ""}`}>
      <p className="font-bold wrap-anywhere">{s.name}</p>
      <p className="text-sm text-muted">{s.note}</p>
      {s.points != null && <p className="display mt-1 text-4xl">{points(s.points)}</p>}
    </div>
  );
  return (
    <section aria-label="Your matchup" className="border-b border-line bg-panel">
      <div className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-x-4 px-4 py-3">
        {side(you, false)}
        <div className="max-w-36 self-center text-center">
          <p className="display text-2xl text-muted uppercase">vs</p>
          <p className="mt-1 text-sm font-semibold text-balance">{result}</p>
        </div>
        {side(opponent, true)}
      </div>
    </section>
  );
}
