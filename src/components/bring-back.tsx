"use client";

import { ArrowRight, Flag } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { bringBackAction } from "@/app/actions";
import { useAction } from "@/components/use-action";
import type { WhatsNext } from "@/lib/services/seasons";

/** What happens once a season is over: the commissioner can start the next one, and everyone else can find it. */
export function BringBack({ leagueId, next, isCommissioner, season }: { leagueId: string; next: WhatsNext; isCommissioner: boolean; season: number }) {
  const router = useRouter();
  const { pending, error, run } = useAction();
  if (!next.over) return null;
  const box = "panel flex flex-wrap items-center justify-between gap-4 border-action p-4 sm:p-5";
  if (next.after) {
    return next.after.mine ? (
      <section className={box} aria-labelledby="next-season">
        <div><h2 id="next-season" className="display text-3xl uppercase">The {next.after.season} season is here</h2><p className="text-muted">You&apos;re looking at {season}.</p></div>
        <Link href={`/leagues/${next.after.id}`} className="btn btn-primary">Go to {next.after.season}<ArrowRight className="size-4" aria-hidden /></Link>
      </section>
    ) : null;
  }
  return (
    <section className={box} aria-labelledby="next-season">
      <div className="max-w-2xl min-w-0 flex-1 basis-72">
        <h2 id="next-season" className="display text-3xl uppercase">{next.ready ? `Run it back in ${next.ready}` : "Run it back"}</h2>
        <p className="text-muted">
          {!next.ready ? `The ${season} season is over. The league can come back once NASCAR publishes its next schedule.`
            : isCommissioner ? "Every team comes along with its name and logo, and the rules stay the same. You can change the rules until the first race, and anyone can leave."
            : `The ${season} season is over. Your commissioner can bring this league back with everyone in it.`}
        </p>
        {error && <p role="alert" className="mt-2 font-semibold text-stop">{error}</p>}
      </div>
      {next.ready && isCommissioner && (
        <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run(() => bringBackAction(leagueId), (id) => router.push(`/leagues/${id}/settings`))}>
          <Flag className="size-4" aria-hidden />{pending ? "Bringing it back…" : "Bring the league back"}
        </button>
      )}
    </section>
  );
}
