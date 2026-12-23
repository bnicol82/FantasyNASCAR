/** Starts used, with a bar toward the cap when the league has one. */
export function StartsMeter({ count, cap, bar = true }: { count: number; cap: number | null; bar?: boolean }) {
  if (cap == null) return <span className="shrink-0"><strong className="display text-2xl">{count}</strong></span>;
  const out = count >= cap;
  return (
    <span className="flex shrink-0 items-center gap-3">
      {bar && <span className="hidden h-2 w-20 overflow-hidden rounded-full bg-inset ring-1 ring-line sm:block" aria-hidden>
        <span className={`block h-full ${out ? "bg-stop" : "bg-action"}`} style={{ width: `${Math.min(100, (count / cap) * 100)}%` }} />
      </span>}
      <span className="text-right whitespace-nowrap"><strong className="display text-2xl">{count}</strong> <span className="text-sm text-muted">of {cap}</span></span>
      <span className={`w-14 text-right text-sm whitespace-nowrap ${out ? "font-bold text-stop" : "text-muted"}`}>{out ? "None left" : `${cap - count} left`}</span>
    </span>
  );
}
