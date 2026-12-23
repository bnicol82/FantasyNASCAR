/** Starts used, with a bar toward the cap when the league has one. `row` is missing when a team hasn't started the driver. */
export function StartsMeter({ row, cap, bar = true }: { row: { count: number; left: number | null; fullTime: boolean } | undefined; cap: number | null; bar?: boolean }) {
  const count = row?.count ?? 0;
  if (row?.fullTime) return <span className="flex shrink-0 items-baseline gap-3"><strong className="display text-2xl">{count}</strong><span className="text-sm font-semibold text-go">Full-time</span></span>;
  if (cap == null) return <span className="shrink-0"><strong className="display text-2xl">{count}</strong></span>;
  // With one start each there's nothing to count.
  if (cap === 1) return <span className={`shrink-0 text-sm ${row ? "font-bold" : "text-muted"}`}>{row ? "Used" : "Not used"}</span>;
  // Starts made while full-time don't count, so this can be less than the number of races below it.
  const left = row?.left ?? cap;
  const out = left === 0;
  return (
    <span className="flex shrink-0 items-center gap-3">
      {bar && <span className="hidden h-2 w-20 overflow-hidden rounded-full bg-inset ring-1 ring-line sm:block" aria-hidden>
        <span className={`block h-full ${out ? "bg-stop" : "bg-action"}`} style={{ width: `${((cap - left) / cap) * 100}%` }} />
      </span>}
      <span className="text-right whitespace-nowrap"><strong className="display text-2xl">{cap - left}</strong> <span className="text-sm text-muted">of {cap}</span></span>
      <span className={`w-14 text-right text-sm whitespace-nowrap ${out ? "font-bold text-stop" : "text-muted"}`}>{out ? "None left" : `${left} left`}</span>
    </span>
  );
}
